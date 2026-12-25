from __future__ import annotations

import json
import os
import re
from collections import Counter
from pathlib import Path
from urllib.parse import urlencode, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

import yaml
from django.conf import settings as _dj_settings
from django.db.models import Case, Count, IntegerField, Q, When
from django.http import HttpRequest, HttpResponse
from ninja import Form, NinjaAPI, Router, Schema
from ninja.errors import HttpError
from ninja.files import UploadedFile
from ninja.security import django_auth
from PIL import Image

from .context import audit_actor
from .document_extract import SUPPORTED_SUFFIXES, DocumentExtractError, extract_markdown
from .image_library import build_index, store_from_library
from .importing import (
    CATEGORIES,
    ParsedDoc,
    match_images,
    parse_document,
    resolve_category,
    rewrite_image_refs,
    slug_for_title,
)
from .media import store_image_bytes
from .models import Article, ArticleImage, AuditLog, SiteSetting, Tag
from .services import (
    ContentStateError,
    archive_article,
    bulk_set_archive_category,
    create_article,
    publish_article,
    restore_article,
    review_article,
    soft_delete_article,
    update_article,
)


class _NoRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # 禁重定向，防令牌跨主机外泄
        return None


urlopen = build_opener(_NoRedirectHandler).open

api = NinjaAPI(
    title="Fristflow API",
    version="1.0",
    # 生产关闭 OpenAPI 文档，避免未授权枚举 admin/me 端点
    docs_url="/docs" if _dj_settings.DEBUG else None,
    openapi_url="/openapi.json" if _dj_settings.DEBUG else None,
)
public = Router()
admin = Router()
me = Router()

MARKDOWN_EXTENSIONS = {".md", ".markdown"}
# 上传即转 Markdown 的文档格式（与 document_extract.SUPPORTED_SUFFIXES 同源）
DOCUMENT_EXTENSIONS = SUPPORTED_SUFFIXES
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
MAX_UPLOAD_SIZE = 10 * 1024 * 1024
MAX_BULK_FILES = 20
MAX_BULK_TOTAL_FILES = 40
_UNSUPPORTED_DOC_MESSAGE = "仅支持 Markdown / txt / docx / pdf 或图片文件。"
_H1_PATTERN = re.compile(r"^#\s+(.*?)\s*#*\s*$")


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        self.status = status
        self.code = code
        self.message = message
        super().__init__(message)


@api.exception_handler(ApiError)
def api_error_handler(request: HttpRequest, exc: ApiError) -> HttpResponse:
    return _json_response(exc.status, {"code": exc.code, "message": exc.message})


@api.exception_handler(HttpError)
def http_error_handler(request: HttpRequest, exc: HttpError) -> HttpResponse:
    return _json_response(exc.status_code, {"code": "error", "message": str(exc)})


@api.exception_handler(ContentStateError)
def state_error_handler(request: HttpRequest, exc: ContentStateError) -> HttpResponse:
    return _json_response(409, {"code": "state_conflict", "message": str(exc)})


def _json_response(status: int, payload: dict) -> HttpResponse:
    return HttpResponse(json.dumps(payload), status=status, content_type="application/json")


def require_staff(request: HttpRequest, perm: str | None = None) -> None:
    """staff + 模型权限双查；superuser 直通。perm 形如 content.change_article。"""
    if not request.user.is_authenticated:
        raise ApiError(401, "unauthorized", "请先登录。")
    if not request.user.is_staff:
        raise ApiError(403, "forbidden", "仅管理员可用。")
    if perm and not request.user.is_superuser and not request.user.has_perm(perm):
        raise ApiError(403, "forbidden", "权限不足。")


def require_finance(request: HttpRequest) -> None:
    """财务数据只给 superuser，普通 staff 不可见。"""
    require_staff(request)
    if not request.user.is_superuser:
        raise ApiError(403, "forbidden", "仅超级管理员可用。")


def paginate(rows: list[dict], page: int, page_size: int) -> dict:
    page = max(1, page)
    page_size = max(1, min(page_size, 50))
    start = (page - 1) * page_size
    return {
        "items": rows[start : start + page_size],
        "total": len(rows),
        "page": page,
        "page_size": page_size,
    }


def article_dict(article: Article) -> dict:
    payload = {
        "id": str(article.pk),
        "title": article.title,
        "slug": article.slug,
        "category": article.category,
        "archive_category": article.archive_category,
        "source": article.source,
        "summary": article.summary,
        "content_md": article.content_md,
        "cover_image": article.cover_image,
        "status": article.status,
        "reviewed": article.reviewed,
        "sensitive_scan_passed": article.sensitive_scan_passed,
        "is_public": article.is_public,
        "desensitized": article.desensitized,
        "deleted": article.deleted,
        "published_at": article.published_at.isoformat() if article.published_at else None,
        "updated_at": article.updated_at.isoformat(),
        "reading_minutes": article.reading_minutes,
        "is_featured": article.is_featured,
        "tags": [{"name": tag.name, "slug": tag.slug} for tag in article.tags.all()],
        "kind": article.kind,
    }
    # 按 kind 白名单暴露 meta：避免把后台任意字段带到公开接口。
    public_meta_keys = {
        # artifact：作品形态。entry_url 是站内入口（档案馆等），前端只放行以 / 开头的站内路径。
        Article.Kind.ARTIFACT: (
            "gallery",
            "tool_url",
            "demo_url",
            "demo_path",
            "cover",
            "entry_url",
            "tech",
            "description",
        ),
        Article.Kind.FEATURE: ("entry_url", "status", "tech", "description"),
        # 课程笔记：课次定位与语法标签，详情页据此渲染课次头与上一课/下一课。
        Article.Kind.LESSON: (
            "book",
            "unit_no",
            "lesson_no",
            "lesson_end",
            "title_en",
            "grammar_focus",
        ),
    }.get(article.kind)
    if public_meta_keys:
        raw_meta = article.meta or {}
        meta = {k: raw_meta[k] for k in public_meta_keys if k in raw_meta}
        # 出口最终校验（防 kind 切换残留任意主机 demo/tool 链接进公开 meta）
        allowed = {
            h.strip().lower()
            for h in os.getenv("DEMO_EMBED_ALLOWED_HOSTS", "").split(",")
            if h.strip()
        }
        for key in ("demo_url", "tool_url"):
            val = meta.get(key)
            if val is not None:
                parsed = urlparse(val) if isinstance(val, str) else None
                ok = bool(parsed and parsed.scheme == "https" and parsed.hostname)
                if ok and key == "demo_url":
                    # 白名单未配置 = 全部拒绝，与后台表单口径一致
                    ok = parsed.hostname.lower() in allowed
                if not ok:
                    meta.pop(key, None)
        for key in ("entry_url", "demo_path"):
            if key in meta and not is_site_path(meta[key]):
                meta.pop(key, None)
        payload["meta"] = meta
    return payload


RELATED_LIMIT = 3


def related_articles(article: Article, limit: int = RELATED_LIMIT) -> list[dict]:
    """详情页相关文章：共享标签多者优先，其次同分类，再按发布新旧。

    只从 Article.published 取、排除自身；与当前文章既无共享标签也不同分类时
    返回空列表，前台据此不渲染区块。条目为精简字段，绝不含 content_md。
    注意：不要把 shared 与分类标志组合成单一过滤字段——tag_ids 为空时
    Count 会被 Django 折叠成常量 0，组合分随之失真。
    """
    tag_ids = list(article.tags.values_list("id", flat=True))
    candidates = (
        Article.published.exclude(pk=article.pk)
        .annotate(shared=Count("tags", filter=Q(tags__in=tag_ids), distinct=True))
        .filter(Q(shared__gt=0) | Q(category=article.category))
        .order_by(
            "-shared",
            Case(
                When(category=article.category, then=0),
                default=1,
                output_field=IntegerField(),
            ),
            "-published_at",
        )[:limit]
    )
    return [
        {
            "slug": item.slug,
            "title": item.title,
            "category": item.category,
            "summary": item.summary,
            "published_at": item.published_at.isoformat() if item.published_at else None,
            "reading_minutes": item.reading_minutes,
        }
        for item in candidates
    ]


class ArticleIn(Schema):
    title: str
    category: str
    summary: str = ""
    content_md: str
    cover_image: str = ""
    is_featured: bool = False
    # 2026-12-25 拍板：is_public 默认开，desensitized 默认关（状态机不拆）。
    is_public: bool = True
    desensitized: bool = False
    archive_category: str = "other"
    source: str = "manual"
    tags: list[str] = []


class ArticleUpdateIn(ArticleIn):
    reviewed: bool | None = None
    # 更新时省略 = 不动现有标记，避免全量回传把已标记内容误清零。
    is_public: bool | None = None
    desensitized: bool | None = None


def parse_front_matter(text: str) -> tuple[dict, str]:
    if not text.startswith("---"):
        return {}, text
    parts = text.split("---", 2)
    if len(parts) != 3:
        return {}, text
    try:
        data = yaml.safe_load(parts[1]) or {}
    except yaml.YAMLError as exc:
        raise ApiError(400, "invalid_front_matter", f"front matter 解析失败：{exc}") from exc
    if not isinstance(data, dict):
        raise ApiError(400, "invalid_front_matter", "front matter 必须是键值结构。")
    return data, parts[2].lstrip("\n")


def _first_h1(text: str) -> str | None:
    """取正文第一个一级标题，跳过代码围栏内的 # 行。"""
    in_fence = False
    for line in text.splitlines():
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        match = _H1_PATTERN.match(line)
        if match and match.group(1).strip():
            return match.group(1).strip()
    return None


@public.get("/health")
def health(request: HttpRequest) -> dict:
    return {"status": "ok"}


@public.get("/articles")
def public_articles(
    request: HttpRequest,
    section: str | None = None,
    category: str | None = None,
    archive_category: str | None = None,
    kind: str | None = None,
    tag: str | None = None,
    page: int = 1,
    page_size: int = 10,
) -> dict:
    rows = Article.published.select_related().order_by("-published_at")
    # 前台按 category 传参，旧调用按 section；两者都在时 category 优先。
    wanted = category or section
    if wanted:
        if wanted not in Article.Category.values:
            return paginate([], page, page_size)
        rows = rows.filter(category=wanted)
    if archive_category:
        if archive_category not in Article.ArchiveCategory.values:
            return paginate([], page, page_size)
        rows = rows.filter(archive_category=archive_category)
    if kind:
        if kind not in Article.Kind.values:
            return paginate([], page, page_size)
        rows = rows.filter(kind=kind)
    if tag:
        rows = rows.filter(tags__slug=tag)
    return paginate([article_dict(item) for item in rows], page, page_size)


@public.get("/articles/{slug}")
def public_article(request: HttpRequest, slug: str) -> dict:
    article = Article.published.filter(slug=slug).first()
    if not article:
        raise ApiError(404, "not_found", "文章不存在。")
    payload = article_dict(article)
    payload["related"] = related_articles(article)
    return payload


@public.get("/tags")
def public_tags(request: HttpRequest) -> list[dict]:
    tags = Tag.objects.filter(articles__in=Article.published.all()).distinct().order_by("name")
    return [{"name": tag.name, "slug": tag.slug} for tag in tags]


@public.get("/search")
def public_search(
    request: HttpRequest,
    q: str = "",
    page: int = 1,
    page_size: int = 10,
) -> dict:
    keyword = q.strip()[:64]
    if not keyword:
        return paginate([], page, page_size)
    rows = (
        Article.published.select_related()
        .prefetch_related("tags")
        .filter(
            Q(title__icontains=keyword)
            | Q(summary__icontains=keyword)
            | Q(content_md__icontains=keyword)
            | Q(tags__name__icontains=keyword)
        )
        .distinct()
        .order_by("-published_at")
    )
    return paginate([article_dict(item) for item in rows], page, page_size)


DEFAULT_HOME_HERO = {
    "eyebrow": "PERSONAL INDEX",
    "title": "你好，我是 Bean。",
    "description": "后端工程师，在这里记录工作、学习与生活，也把值得留下的经验整理成一扇对外的窗。",
    "buttons": [
        {"label": "查看简历", "href": "/resume"},
        {"label": "关于我", "href": "/about"},
    ],
}


def is_site_path(value: object) -> bool:
    """按钮链接只放行站内路径，拒绝 // 协议相对地址与外部 URL。"""
    return (
        isinstance(value, str)
        and value.startswith("/")
        and not value.startswith("//")
        and "\\" not in value
        and not any(ord(ch) < 0x20 for ch in value)
    )


def home_hero() -> dict:
    """读取 home_hero 设置；缺字段或值不合法时逐项回退内置默认文案。"""
    setting = SiteSetting.objects.filter(key="home_hero").first()
    stored = setting.value if setting and isinstance(setting.value, dict) else {}

    def text(name: str) -> str:
        value = stored.get(name)
        if isinstance(value, str) and value.strip():
            return value
        return DEFAULT_HOME_HERO[name]

    stored_buttons = stored.get("buttons")
    if not isinstance(stored_buttons, list):
        stored_buttons = []
    buttons = []
    for index, fallback in enumerate(DEFAULT_HOME_HERO["buttons"]):
        item = stored_buttons[index] if index < len(stored_buttons) else {}
        if not isinstance(item, dict):
            item = {}
        label = item.get("label")
        href = item.get("href")
        buttons.append(
            {
                "label": label if isinstance(label, str) and label.strip() else fallback["label"],
                "href": href if is_site_path(href) else fallback["href"],
            }
        )

    return {
        "eyebrow": text("eyebrow"),
        "title": text("title"),
        "description": text("description"),
        "buttons": buttons,
    }


# 首页章节顺序（与后台下拉的声明顺序无关）。
CHAPTER_ORDER = ("work", "project", "notes", "ai", "english", "resume")
MAX_CHAPTER_ITEMS = 3


def home_chapters(articles: list[Article]) -> list[dict]:
    """按 CHAPTER_ORDER 分组已发布文章；空板块不上首页，每章最多取 3 条近期条目。"""
    chapters = []
    for category in CHAPTER_ORDER:
        items = [item for item in articles if item.category == category]
        if not items:
            continue
        chapters.append(
            {
                "category": category,
                "count": len(items),
                "recent": [
                    {
                        "title": item.title,
                        "slug": item.slug,
                        "published_at": (
                            item.published_at.isoformat() if item.published_at else None
                        ),
                        "reading_minutes": item.reading_minutes,
                    }
                    for item in items[:MAX_CHAPTER_ITEMS]
                ],
            }
        )
    return chapters


@public.get("/home")
def public_home(request: HttpRequest) -> dict:
    articles = list(Article.published.order_by("-published_at"))
    return {
        "hero": home_hero(),
        "featured": [article_dict(item) for item in articles if item.is_featured][:3],
        "counts": {
            category: len([item for item in articles if item.category == category])
            for category in Article.Category.values
        },
        "latest": [article_dict(item) for item in articles[:8]],
        "chapters": home_chapters(articles),
    }


@public.get("/resume")
def public_resume(request: HttpRequest) -> dict:
    article = (
        Article.published.filter(category=Article.Category.RESUME).order_by("-published_at").first()
    )
    if not article:
        raise ApiError(404, "not_found", "简历尚未发布。")
    return article_dict(article)


@public.get("/pages/about")
def public_about(request: HttpRequest) -> dict:
    setting = SiteSetting.objects.filter(key="about").first()
    if not setting:
        raise ApiError(404, "not_found", "关于页尚未发布。")

    # 历史上这个键存过裸字符串，也存过 {"content": "..."}；对外统一成固定形状。
    value = setting.value
    if isinstance(value, str):
        content = value
    elif isinstance(value, dict) and isinstance(value.get("content"), str):
        content = value["content"]
    else:
        content = ""
    return {"content": content, "updated_at": setting.updated_at.isoformat()}


@admin.get("/articles", auth=django_auth)
def admin_articles(request: HttpRequest, page: int = 1, page_size: int = 20,
                   archive_category: str = "", source: str = "", q: str = "") -> dict:
    require_staff(request, "content.view_article")
    rows = Article.objects.filter(deleted=False)
    if archive_category in Article.ArchiveCategory.values:
        rows = rows.filter(archive_category=archive_category)
    if source in Article.Source.values:
        rows = rows.filter(source=source)
    if q:
        rows = rows.filter(Q(title__icontains=q) | Q(summary__icontains=q))
    rows = (
        rows
        .select_related()
        .prefetch_related("tags")
        .order_by("-updated_at")
    )
    return paginate([article_dict(item) for item in rows], page, page_size)


def _read_markdown_bytes(file: UploadedFile) -> bytes:
    """按单文件上传的规则校验文档并返回原始字节（不落库）。"""
    if file.size > MAX_UPLOAD_SIZE:
        raise ApiError(400, "file_too_large", "上传文件不能超过 10MB。")
    name = file.name or ""
    suffix = Path(name).suffix.lower()
    if suffix not in DOCUMENT_EXTENSIONS:
        raise ApiError(400, "unsupported_file", "仅支持 Markdown / txt / docx / pdf 或图片文件。")
    if Path(name).name != name:
        raise ApiError(400, "path_traversal", "文件名不得包含路径分隔符。")
    file.seek(0)
    return file.read()


def _read_document_upload(file: UploadedFile) -> tuple[str, str]:
    """把上传的文档读成 Markdown，返回 (正文, 转换说明)。

    `.md` / `.markdown` 保持既有严格行为：非 UTF-8 直接 400，不放宽既有契约；
    `.txt` / `.docx` / `.pdf` 交给 document_extract 转换，转换失败一律 400。
    """
    data = _read_markdown_bytes(file)
    suffix = Path(file.name or "").suffix.lower()
    if suffix in MARKDOWN_EXTENSIONS:
        try:
            return data.decode("utf-8"), ""
        except UnicodeDecodeError as exc:
            raise ApiError(400, "invalid_file", "Markdown 必须是 UTF-8 编码。") from exc
    try:
        extracted = extract_markdown(data, file.name or "")
    except DocumentExtractError as exc:
        raise ApiError(400, "invalid_document", str(exc)) from exc
    return extracted.markdown, extracted.note


def _open_image(file: UploadedFile) -> Image.Image:
    """按单文件上传的规则校验图片并返回已加载的 PIL 图像。"""
    if file.size > MAX_UPLOAD_SIZE:
        raise ApiError(400, "file_too_large", "上传文件不能超过 10MB。")
    try:
        image = Image.open(file)
        image.load()
    except Exception as exc:
        raise ApiError(400, "invalid_image", "图片格式不合法。") from exc
    return image


def _store_image_file(file: UploadedFile, suffix: str) -> tuple[str, str]:
    """落盘图片（EXIF 剥离），返回 (文件名, content_type)。不建 ArticleImage。

    与图片库共用 media.store_image_bytes：索引 PNG 的色板由它补回，不再整张变黑。
    """
    if file.size > MAX_UPLOAD_SIZE:
        raise ApiError(400, "file_too_large", "上传文件不能超过 10MB。")
    try:
        file.seek(0)
        return store_image_bytes(file.read(), suffix)
    except ValueError as exc:
        raise ApiError(400, "invalid_image", str(exc)) from exc


def _split_uploads(
    files: list[UploadedFile],
) -> tuple[list[UploadedFile], list[UploadedFile], list[UploadedFile]]:
    documents: list[UploadedFile] = []
    image_files: list[UploadedFile] = []
    unsupported: list[UploadedFile] = []
    for file in files:
        suffix = Path(file.name or "").suffix.lower()
        if suffix in DOCUMENT_EXTENSIONS:
            documents.append(file)
        elif suffix in IMAGE_EXTENSIONS:
            image_files.append(file)
        else:
            unsupported.append(file)
    return documents, image_files, unsupported


def _check_bulk_limits(files: list[UploadedFile], markdown_files: list[UploadedFile]) -> None:
    if len(markdown_files) > MAX_BULK_FILES:
        raise ApiError(
            400, "too_many_files", f"单次最多上传 {MAX_BULK_FILES} 个文档。"
        )
    if len(files) > MAX_BULK_TOTAL_FILES:
        raise ApiError(400, "too_many_files", f"单次最多上传 {MAX_BULK_TOTAL_FILES} 个文件。")


def _front_matter_tags(front_matter: dict) -> list[str]:
    return [str(item) for item in (front_matter.get("tags") or [])]


def _parse_overrides(raw: str, field: str) -> dict[str, str]:
    if not raw.strip():
        return {}
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ApiError(400, f"invalid_{field}", f"{field} 必须是 JSON 对象。") from exc
    if not isinstance(data, dict):
        raise ApiError(400, f"invalid_{field}", f"{field} 必须是 JSON 对象。")
    return {str(key): str(value) for key, value in data.items()}


def _parse_category_overrides(raw: str) -> dict[str, str]:
    return _parse_overrides(raw, "categories")


def _resolve_title(override: str | None, fallback: str) -> str:
    """预览页允许人工改标题：非空覆盖值优先，否则用识别结果。"""
    if isinstance(override, str):
        cleaned = override.strip()[:255]
        if cleaned:
            return cleaned
    return fallback


def _store_bulk_images(
    image_files: list[UploadedFile],
) -> tuple[dict[str, tuple[str, str]], list[str], Counter]:
    """保存本批图片；同名多张无法确定引用目标，按 ambiguous 跳过不改写。

    返回 (已存图片, 本批图片名, 同名计数)；同名计数用于判断引用是否存在冲突。
    """
    image_names = [Path(file.name or "").name for file in image_files]
    counts = Counter(name.lower() for name in image_names)
    stored: dict[str, tuple[str, str]] = {}
    for file in image_files:
        name = Path(file.name or "").name
        key = name.lower()
        if counts[key] > 1:
            continue
        suffix = Path(name).suffix.lower()
        try:
            filename, content_type = _store_image_file(file, suffix)
        except ApiError:
            continue
        stored[key] = (filename, content_type)
    return stored, image_names, counts


def _attach_images(
    article: Article,
    doc: ParsedDoc,
    image_names: list[str],
    stored: dict[str, tuple[str, str]],
) -> None:
    matched = match_images(doc.images, image_names)
    for name in matched["matched"]:
        entry = stored.get(name.lower())
        if entry is None:
            continue
        filename, content_type = entry
        ArticleImage.objects.get_or_create(
            file_path=f"media/{filename}",
            defaults={"article": article, "content_type": content_type},
        )


def _unresolved_refs(
    doc: ParsedDoc, stored: dict[str, tuple[str, str]], counts: Counter
) -> tuple[list[str], list[str]]:
    """把文章的图片引用分成两类。

    返回 (可从图片库补齐的引用名, 本批无法提供的引用名)：
    本批已存的图不在其中；同名多张算冲突，既不补也不改写。
    """
    fillable: list[str] = []
    unresolved: list[str] = []
    seen: set[str] = set()
    for ref in doc.images:
        key = ref.name.lower()
        if key in seen:
            continue
        seen.add(key)
        if key in stored:
            continue
        if counts.get(key, 0) > 1:
            unresolved.append(ref.name)
            continue
        fillable.append(ref.name)
    return fillable, unresolved


def _needs_library_fill(entries: list[dict], counts: Counter) -> bool:
    """本批是否有引用需要从图片库补齐（有才值得建图片库索引）。"""
    for entry in entries:
        fillable, _ = _unresolved_refs(entry["doc"], entry["stored"], counts)
        if fillable:
            return True
    return False


def _fill_images_from_library(
    article: Article,
    doc: ParsedDoc,
    stored: dict[str, tuple[str, str]],
    counts: Counter,
    index: dict[str, Path],
) -> tuple[dict[str, str], list[str]]:
    """把文章引用、本批没带、图片库里有的图挂到文章上。

    返回 (basename.lower() -> /media/<file> 的追加映射, 仍然缺图的引用名)；
    库里文件损坏或超限按缺图处理，不阻断导入。
    """
    fillable, unresolved = _unresolved_refs(doc, stored, counts)
    extra: dict[str, str] = {}
    missing = list(unresolved)
    for name in fillable:
        source = index.get(name.lower())
        if source is None:
            missing.append(name)
            continue
        try:
            extra[name.lower()] = store_from_library(article, source)
        except (OSError, ValueError):
            missing.append(name)
    return extra, missing


def _image_note(filled: int, missing: list[str]) -> str:
    """补图结果写成给人看的一句话。"""
    parts = []
    if filled:
        parts.append(f"自动补图 {filled} 张")
    if missing:
        parts.append(f"缺图 {len(missing)} 张：{'、'.join(missing)}")
    return "；".join(parts)


def _join_notes(*notes: str) -> str:
    return "；".join(note for note in notes if note)


def _import_markdown_file(request: HttpRequest, file: UploadedFile) -> dict:
    """校验并导入单个文档（md / txt / docx / pdf），返回创建后的文章。"""
    text, _note = _read_document_upload(file)
    front_matter, content = parse_front_matter(text)
    title = str(front_matter.get("title") or _first_h1(content) or Path(file.name).stem)[:255]
    category = resolve_category(front_matter)
    summary = str(front_matter.get("summary") or "")[:2000]
    tag_names = [str(item) for item in (front_matter.get("tags") or [])]
    with audit_actor(request.user.get_username()):
        article = create_article(
            Article(title=title, category=category, summary=summary, content_md=content),
            request.user,
            tag_names,
        )
    return article_dict(article)


@admin.post("/articles/upload", auth=django_auth)
def admin_upload(request: HttpRequest, file: UploadedFile) -> dict:
    require_staff(request, "content.add_article")
    if file.size > MAX_UPLOAD_SIZE:
        raise ApiError(400, "file_too_large", "上传文件不能超过 10MB。")
    suffix = Path(file.name or "").suffix.lower()
    if suffix in IMAGE_EXTENSIONS:
        return _save_image(request, file, suffix)
    return _import_markdown_file(request, file)


@admin.post("/articles/upload-preview", auth=django_auth)
def admin_upload_preview(request: HttpRequest, files: list[UploadedFile]) -> dict:
    """预解析文档与图片，不创建任何 Article / ArticleImage。"""
    require_staff(request, "content.add_article")
    if not files:
        raise ApiError(400, "no_files", "请选择至少一个文件。")
    document_files, image_files, _ = _split_uploads(files)
    _check_bulk_limits(files, document_files)

    image_names = [Path(file.name or "").name for file in image_files]
    images = []
    for file in image_files:
        name = file.name or ""
        suffix = Path(name).suffix.lower()
        try:
            if Path(name).name != name:
                raise ApiError(400, "path_traversal", "文件名不得包含路径分隔符。")
            if suffix not in IMAGE_EXTENSIONS:
                raise ApiError(400, "unsupported_file", "不支持的图片格式。")
            _open_image(file)
        except ApiError as exc:
            images.append({"name": name, "ok": False, "error": exc.message})
        else:
            images.append({"name": name, "ok": True, "error": None})

    existing = {
        article.slug: article.title for article in Article.objects.filter(deleted=False)
    }

    items = []
    for file in files:
        name = file.name or ""
        suffix = Path(name).suffix.lower()
        if suffix in IMAGE_EXTENSIONS:
            continue
        item = {
            "name": name,
            "title": None,
            "category": None,
            "category_source": None,
            "front_matter_category": None,
            "word_count": 0,
            "duplicate": False,
            "duplicate_of": None,
            "images": {"matched": [], "missing": [], "ambiguous": []},
            "error": None,
        }
        if suffix not in DOCUMENT_EXTENSIONS:
            item["error"] = _UNSUPPORTED_DOC_MESSAGE
            items.append(item)
            continue
        try:
            text, note = _read_document_upload(file)
            doc = parse_document(text, name)
        except ApiError as exc:
            item["error"] = exc.message
            items.append(item)
            continue
        item["title"] = doc.title
        item["category"] = doc.category
        item["category_source"] = doc.category_source
        item["note"] = note
        raw_category = doc.front_matter.get("category")
        if raw_category is not None and not isinstance(raw_category, str):
            raw_category = str(raw_category)
        item["front_matter_category"] = raw_category
        item["word_count"] = doc.word_count
        item["images"] = match_images(doc.images, image_names)
        duplicate_of = existing.get(slug_for_title(doc.title))
        if duplicate_of is not None:
            item["duplicate"] = True
            item["duplicate_of"] = duplicate_of
        items.append(item)
    return {"items": items, "images": images}


@admin.post("/articles/upload_bulk", auth=django_auth)
def admin_upload_bulk(
    request: HttpRequest,
    files: list[UploadedFile],
    overwrite: bool = Form(False),
    mark_reviewed: bool = Form(False),
    categories: str = Form(""),
    titles: str = Form(""),
) -> dict:
    require_staff(request, "content.add_article")
    if not files:
        raise ApiError(400, "no_files", "请选择至少一个文件。")
    document_files, image_files, _ = _split_uploads(files)
    _check_bulk_limits(files, document_files)

    overrides = _parse_category_overrides(categories)
    title_overrides = _parse_overrides(titles, "titles")
    stored, image_names, image_counts = _store_bulk_images(image_files)
    mapping = {name: f"/media/{filename}" for name, (filename, _) in stored.items()}
    existing = {
        article.slug: article for article in Article.objects.filter(deleted=False)
    }

    # 先解析全部文档：单个文件转换失败只让该条失败，不阻断整批
    slots: list[dict] = []
    entries: list[dict] = []
    for file in files:
        name = file.name or ""
        suffix = Path(name).suffix.lower()
        if suffix in IMAGE_EXTENSIONS:
            continue
        result = {
            "name": name,
            "ok": False,
            "action": "failed",
            "title": None,
            "article_id": None,
            "note": None,
            "error": None,
        }
        slots.append(result)
        if suffix not in DOCUMENT_EXTENSIONS:
            result["error"] = _UNSUPPORTED_DOC_MESSAGE
            continue
        try:
            text, note = _read_document_upload(file)
            doc = parse_document(text, name)
        except ApiError as exc:
            result["error"] = exc.message
            continue
        entry = {"name": name, "result": result, "doc": doc, "note": note, "stored": stored}
        entries.append(entry)

    # 只有确实引用了未随批图片时才建库索引（挂载目录 + 上传池）
    index = build_index() if _needs_library_fill(entries, image_counts) else {}

    for entry in entries:
        result = entry["result"]
        name = entry["name"]
        doc = entry["doc"]
        try:
            title = _resolve_title(title_overrides.get(name), doc.title)
            override = overrides.get(name) or None
            if override is not None and override not in CATEGORIES:
                raise ApiError(400, "invalid_category", "指定的分类不合法。")
            category = resolve_category(doc.front_matter, override)
            duplicate = existing.get(slug_for_title(title))
            if duplicate is not None and not overwrite:
                result.update(
                    {"ok": True, "action": "skipped", "title": title, "note": entry["note"]}
                )
                continue

            content = rewrite_image_refs(doc.content, mapping)
            summary = str(doc.front_matter.get("summary") or "")[:2000]
            with audit_actor(request.user.get_username()):
                if duplicate is not None:
                    article = duplicate
                    update_article(
                        article,
                        request.user,
                        title=title,
                        category=category,
                        summary=summary,
                        content_md=content,
                    )
                    action = "overwritten"
                else:
                    article = create_article(
                        Article(
                            title=title,
                            category=category,
                            summary=summary,
                            content_md=content,
                        ),
                        request.user,
                        _front_matter_tags(doc.front_matter),
                    )
                    existing[article.slug] = article
                    action = "created"
                # ③④ 图片库补齐 → 统一改写引用（每篇文章一份物理副本，不与其他文章共用）
                filled, missing = _fill_images_from_library(
                    article, doc, stored, image_counts, index
                )
                if filled:
                    article.content_md = rewrite_image_refs(article.content_md, filled)
                    article.save(update_fields={"content_md", "updated_at"})
                if mark_reviewed:
                    review_article(article, request.user)
            _attach_images(article, doc, image_names, stored)
        except ApiError as exc:
            result["error"] = exc.message
        except ContentStateError as exc:
            result["error"] = str(exc)
        else:
            result.update(
                {
                    "ok": True,
                    "action": action,
                    "title": article.title,
                    "article_id": str(article.pk),
                    "note": _join_notes(entry["note"], _image_note(len(filled), missing)),
                }
            )
    return {"results": slots}


def _save_image(request: HttpRequest, file: UploadedFile, suffix: str) -> dict:
    filename, content_type = _store_image_file(file, suffix)
    relative_path = f"media/{filename}"
    article_id = request.POST.get("article_id")
    article = Article.objects.filter(pk=article_id).first() if article_id else None
    ArticleImage.objects.create(
        article=article,
        file_path=relative_path,
        content_type=content_type,
    )
    return {"url": f"/media/{filename}"}


class BulkArchiveIn(Schema):
    ids: list[str]
    archive_category: str


@admin.post("/articles/bulk-archive-category", auth=django_auth)
def admin_bulk_archive_category(request: HttpRequest, payload: BulkArchiveIn) -> dict:
    """工作台批量改类目：staff+change 权限，匿名不可达。"""
    require_staff(request, "content.change_article")
    with audit_actor(request.user.get_username()):
        updated = bulk_set_archive_category(
            payload.ids[:200], payload.archive_category, request.user)
    return {"updated": updated, "archive_category": payload.archive_category}


@admin.get("/articles/{article_id}", auth=django_auth)
def admin_article(request: HttpRequest, article_id: str) -> dict:
    require_staff(request, "content.view_article")
    article = Article.objects.filter(pk=article_id).first()
    if not article:
        raise ApiError(404, "not_found", "文章不存在。")
    return article_dict(article)


@admin.post("/articles", auth=django_auth)
def admin_create_article(request: HttpRequest, payload: ArticleIn) -> dict:
    require_staff(request, "content.add_article")
    with audit_actor(request.user.get_username()):
        article = create_article(
            Article(
                title=payload.title[:255],
                category=payload.category,
                summary=payload.summary,
                content_md=payload.content_md,
                cover_image=payload.cover_image,
                is_featured=payload.is_featured,
                is_public=payload.is_public,
                desensitized=payload.desensitized,
                archive_category=(payload.archive_category
                                  if payload.archive_category in Article.ArchiveCategory.values
                                  else Article.ArchiveCategory.OTHER),
                source=(payload.source if payload.source in Article.Source.values
                        else Article.Source.MANUAL),
            ),
            request.user,
            payload.tags,
        )
    return article_dict(article)


@admin.put("/articles/{article_id}", auth=django_auth)
def admin_update_article(request: HttpRequest, article_id: str, payload: ArticleUpdateIn) -> dict:
    require_staff(request, "content.change_article")
    article = Article.objects.filter(pk=article_id).first()
    if not article:
        raise ApiError(404, "not_found", "文章不存在。")
    changes = {
        "title": payload.title[:255],
        "category": payload.category,
        "summary": payload.summary,
        "content_md": payload.content_md,
        "cover_image": payload.cover_image,
        "is_featured": payload.is_featured,
    }
    if payload.reviewed is not None:
        changes["reviewed"] = payload.reviewed
    if payload.is_public is not None:
        changes["is_public"] = payload.is_public
    if payload.desensitized is not None:
        changes["desensitized"] = payload.desensitized
    with audit_actor(request.user.get_username()):
        update_article(article, request.user, payload.tags, **changes)
    return article_dict(article)


@admin.delete("/articles/{article_id}", auth=django_auth)
def admin_delete_article(request: HttpRequest, article_id: str) -> dict:
    require_staff(request, "content.delete_article")
    article = Article.objects.filter(pk=article_id).first()
    if not article:
        raise ApiError(404, "not_found", "文章不存在。")
    with audit_actor(request.user.get_username()):
        soft_delete_article(article, request.user)
    return {"status": "deleted"}


@admin.post("/articles/{article_id}/publish", auth=django_auth)
def admin_publish_article(request: HttpRequest, article_id: str) -> dict:
    require_staff(request, "content.change_article")
    article = Article.objects.filter(pk=article_id).first()
    if not article:
        raise ApiError(404, "not_found", "文章不存在。")
    with audit_actor(request.user.get_username()):
        publish_article(article, request.user)
    return article_dict(article)


@admin.post("/articles/{article_id}/archive", auth=django_auth)
def admin_archive_article(request: HttpRequest, article_id: str) -> dict:
    require_staff(request, "content.change_article")
    article = Article.objects.filter(pk=article_id).first()
    if not article:
        raise ApiError(404, "not_found", "文章不存在。")
    with audit_actor(request.user.get_username()):
        archive_article(article, request.user)
    return article_dict(article)


@admin.post("/articles/{article_id}/restore", auth=django_auth)
def admin_restore_article(request: HttpRequest, article_id: str) -> dict:
    require_staff(request, "content.change_article")
    article = Article.objects.filter(pk=article_id, deleted=True).first()
    if not article:
        raise ApiError(404, "not_found", "回收站中不存在该文章。")
    with audit_actor(request.user.get_username()):
        restore_article(article, request.user)
    return article_dict(article)


@admin.get("/audit-log", auth=django_auth)
def admin_audit_log(request: HttpRequest, page: int = 1, page_size: int = 20) -> dict:
    require_staff(request, "content.view_auditlog")
    rows = AuditLog.objects.select_related("article").all()
    items = [
        {
            "id": str(item.pk),
            "actor": item.actor,
            "action": item.action,
            "article_id": str(item.article_id) if item.article_id else None,
            "detail": item.detail,
            "created_at": item.created_at.isoformat(),
        }
        for item in rows
    ]
    return paginate(items, page, page_size)


# ---------- 财务只读代理（F02） ----------
# 账本收口在 portal-net 内，仅后端可达；这里只转发只读统计接口，不缓存、不落库、不记录响应内容。

DEFAULT_LEDGER_BASE_URL = "http://ledger:8888"
LEDGER_TIMEOUT_SECONDS = 3
_MONTH_PATTERN = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def ledger_base_url() -> str:
    return os.getenv("LEDGER_BASE_URL", DEFAULT_LEDGER_BASE_URL).rstrip("/")


def _ledger_unavailable() -> ApiError:
    return ApiError(503, "ledger_unavailable", "账本服务暂不可用，请稍后再试。")


def _ledger_get(path: str, params: dict[str, str | int]) -> object:
    """GET 账本只读接口；连接失败、超时、非 200、响应非 JSON 一律收敛为 503。

    账本开启读取保护（LEDGER_READ_LOCK=1）后，读接口要求服务令牌：
    这里用 X-Ledger-Token 头放行，令牌值来自环境变量 LEDGER_SERVICE_TOKEN，不进源码。
    """
    url = f"{ledger_base_url()}{path}?{urlencode(params)}"
    request = Request(url)
    token = os.getenv("LEDGER_SERVICE_TOKEN", "")
    if token:
        request.add_header("X-Ledger-Token", token)
    if not token and os.getenv("DJANGO_DEBUG", "false").lower() not in {"1", "true", "yes"}:
        raise _ledger_unavailable()  # 生产 fail-closed：无令牌不代理

    try:
        with urlopen(request, timeout=LEDGER_TIMEOUT_SECONDS) as response:
            if response.status != 200:
                raise _ledger_unavailable()
            raw = response.read(1024 * 1024 + 1)
            if len(raw) > 1024 * 1024:
                raise _ledger_unavailable()
    except ApiError:
        raise
    except (OSError, ValueError) as exc:  # 连接失败 / 超时 / URL 非法
        raise _ledger_unavailable() from exc
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise _ledger_unavailable() from exc


def _private_json(payload: object) -> HttpResponse:
    """私有数据响应：禁止任何中间层缓存。"""
    response = HttpResponse(json.dumps(payload), content_type="application/json")
    response["Cache-Control"] = "no-store"
    return response


def _validate_month(month: str) -> None:
    if not _MONTH_PATTERN.fullmatch(month):
        raise ApiError(422, "invalid_month", "month 必须是 YYYY-MM 格式。")


@me.get("/finance/summary", auth=django_auth)
def me_finance_summary(request: HttpRequest, month: str) -> HttpResponse:
    require_finance(request)
    _validate_month(month)
    return _private_json(_ledger_get("/api/stats/summary", {"month": month}))


@me.get("/finance/category-ranking", auth=django_auth)
def me_finance_category_ranking(request: HttpRequest, month: str) -> HttpResponse:
    require_finance(request)
    _validate_month(month)
    return _private_json(_ledger_get("/api/stats/category-ranking", {"month": month}))


@me.get("/finance/trend", auth=django_auth)
def me_finance_trend(request: HttpRequest, months: int = 6) -> HttpResponse:
    require_finance(request)
    if not 1 <= months <= 24:
        raise ApiError(422, "invalid_months", "months 必须在 1-24 之间。")
    return _private_json(_ledger_get("/api/stats/trend", {"months": months}))


api.add_router("/public", public)
api.add_router("/admin", admin)
api.add_router("/me", me)