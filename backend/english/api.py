from __future__ import annotations

from collections import defaultdict

from django.conf import settings as _dj_settings
from django.db.models import Count, Q
from django.http import HttpRequest, HttpResponse
from ninja import NinjaAPI
from ninja.errors import HttpError
from ninja.security import django_auth

from content.models import Article

from .models import (
    COURSE_TOTALS,
    CourseBook,
    CourseLesson,
    EnglishLog,
    LessonScript,
    VocabSnapshot,
)

_DOCS = "/docs" if _dj_settings.DEBUG else None
_OPENAPI = "/openapi.json" if _dj_settings.DEBUG else None

english_api = NinjaAPI(
    title="Fristflow English API",
    version="1.0",
    urls_namespace="english_api",
    docs_url=_DOCS,
    openapi_url=_OPENAPI,
)

SPEAKING_RECENT_LIMIT = 10
COURSE_RECENT_LIMIT = 3


def require_staff(request: HttpRequest) -> None:
    if not request.user.is_authenticated:
        raise HttpError(401, "请先登录。")
    if not request.user.is_staff:
        raise HttpError(403, "仅管理员可用。")
    if not request.user.is_superuser and not request.user.has_perm(
        "english.view_lessonscript"
    ):
        raise HttpError(403, "权限不足。")


@english_api.get("/lessons/{slug}/script", auth=django_auth)
def lesson_script_private(
    request: HttpRequest, response: HttpResponse, slug: str
) -> dict:
    """课文原文与中文译文：版权内容，只给登录管理员对照学习。"""
    require_staff(request)
    response["Cache-Control"] = "no-store"
    return _build_script(slug, public_only=False)


@english_api.get("/stats", auth=django_auth)
def english_stats(request: HttpRequest, response: HttpResponse) -> dict:
    """英语学习只读统计；私有数据，响应禁止中间层缓存。"""
    require_staff(request)
    response["Cache-Control"] = "no-store"
    return _build_stats()


# ── 公开只读接口：供公开板块 /english 的教材进度与课程笔记索引使用（无敏感字段） ──
english_api_public = NinjaAPI(
    title="Fristflow English Public API",
    version="1.0",
    urls_namespace="english_api_public",
    docs_url=_DOCS,
    openapi_url=_OPENAPI,
)


@english_api_public.get("/courses")
def public_courses(request: HttpRequest, response: HttpResponse) -> dict:
    """教材进度索引：只给聚合计数与最近完成的少量条目，不含课时明细、课文与音频。"""
    response["Cache-Control"] = "no-store"
    return {"books": _build_course_books()}


@english_api_public.get("/lessons/{slug}/script")
def public_lesson_script(
    request: HttpRequest, response: HttpResponse, slug: str
) -> dict:
    """课文原文与译文：教材课文属版权内容，默认不对公众返回（404）。"""
    response["Cache-Control"] = "no-store"
    return _build_script(slug, public_only=True)


@english_api_public.get("/lessons")
def public_lessons(request: HttpRequest, response: HttpResponse, book: str = "") -> dict:
    """课程笔记索引：按册返回已发布的课次笔记条目（不含正文）。

    真相源是 kind=lesson 且 meta.book 匹配的已发布文章；课次序号取 meta.unit_no，
    缺失时按 lesson_no 兜底排序，保证索引顺序稳定。
    """
    response["Cache-Control"] = "public, max-age=60"
    rows = (
        Article.published.filter(
            category=Article.Category.ENGLISH, kind=Article.Kind.LESSON
        )
        .only("id", "slug", "title", "summary", "published_at", "meta")
        .order_by("published_at")
    )
    # 课次状态来自自己记的教材进度；用一次查询取回，避免逐条查库。
    status_by_lesson = {
        (item.book, item.lesson_no): item.status
        for item in CourseLesson.objects.all().only("book", "lesson_no", "status")
    }
    # 只暴露"这一课是否已录入课文"，正文与译文一律不经此接口出站。
    script_articles = set(LessonScript.objects.values_list("article_id", flat=True))
    items: list[dict] = []
    for article in rows:
        meta = article.meta or {}
        if book and str(meta.get("book", "")) != book:
            continue
        lesson_no = _as_int(meta.get("lesson_no"))
        if lesson_no is None:
            continue
        book_code = str(meta.get("book", ""))
        items.append(
            {
                "slug": article.slug,
                "title": article.title,
                "summary": article.summary,
                "book": book_code,
                "unit_no": _as_int(meta.get("unit_no")) or lesson_no,
                "lesson_no": lesson_no,
                "lesson_end": _as_int(meta.get("lesson_end")) or lesson_no,
                "title_en": str(meta.get("title_en", ""))[:200],
                "grammar_focus": str(meta.get("grammar_focus", ""))[:60],
                "status": status_by_lesson.get(
                    (book_code, lesson_no), CourseLesson.Status.NOT_STARTED
                ),
                "has_script": article.pk in script_articles,
                "published_at": article.published_at.isoformat()
                if article.published_at
                else None,
            }
        )
    items.sort(key=lambda item: (item["book"], item["unit_no"]))
    return {"items": items, "total": len(items)}


def _build_script(slug: str, *, public_only: bool) -> dict:
    """按笔记 slug 取课文原文与译文。

    public_only=True 时只认 is_public 且笔记已发布的条目；其余一律 404，
    避免版权内容在公网侧被猜 slug 读到。
    """
    # 公开侧走四条件 published 管理器；错误文案统一，防枚举私密课文
    qs = Article.published if public_only else Article.objects
    article = qs.filter(slug=slug, category=Article.Category.ENGLISH).first()
    if article is None:
        raise HttpError(404, "课次不存在。")
    script = LessonScript.objects.filter(article=article).first()
    if script is None or not script.is_filled:
        raise HttpError(404, "课次不存在。")
    if public_only and not script.is_public:
        raise HttpError(404, "课次不存在。")
    return {
        "slug": article.slug,
        "title": article.title,
        "text_en": script.text_en,
        "text_zh": script.text_zh,
        "is_public": script.is_public,
        "updated_at": script.updated_at.isoformat(),
    }


def _as_int(value: object) -> int | None:
    """meta 里的数字可能被写成字符串；非数字一律返回 None 而不是抛错。"""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def _build_course_books() -> list[dict]:
    """5 本教材全部返回（含 0 进度）；total 取自 COURSE_TOTALS，不随录入进度变化。"""
    counts = {
        row["book"]: row
        for row in CourseLesson.objects.values("book").annotate(
            done=Count("id", filter=Q(status=CourseLesson.Status.DONE)),
            learning=Count("id", filter=Q(status=CourseLesson.Status.LEARNING)),
        )
    }
    finished = list(
        CourseLesson.objects.filter(
            status=CourseLesson.Status.DONE, finished_at__isnull=False
        ).order_by("book", "-finished_at", "-lesson_no")
    )
    # 关联笔记只在文章已发布时给出 slug，公开接口不得因课时索引泄露草稿；
    # 用 values_list 取 slug 而非 select_related，避免把正文 content_md 读进内存。
    public_slugs = dict(
        Article.published.filter(
            pk__in={item.article_id for item in finished if item.article_id}
        ).values_list("id", "slug")
    )
    recent: dict[str, list[dict]] = defaultdict(list)
    for item in finished:
        if len(recent[item.book]) >= COURSE_RECENT_LIMIT:
            continue
        recent[item.book].append(
            {
                "lesson_no": item.lesson_no,
                "title": item.title,
                "finished_at": item.finished_at.isoformat(),
                "article_slug": public_slugs.get(item.article_id),
            }
        )
    return [
        {
            "book": book,
            "label": label,
            "total": COURSE_TOTALS[book],
            "done": counts.get(book, {}).get("done", 0),
            "learning": counts.get(book, {}).get("learning", 0),
            "recent": recent.get(book, []),
        }
        for book, label in CourseBook.choices
    ]


def _build_stats() -> dict:
    checkins = EnglishLog.objects.order_by("date").values_list("date", flat=True).distinct()
    speaking = EnglishLog.objects.filter(type=EnglishLog.LogType.SPEAKING).order_by(
        "-date", "-id"
    )[:SPEAKING_RECENT_LIMIT]
    return {
        "checkins": [day.isoformat() for day in checkins],
        "vocab_series": [
            {"date": item.date.isoformat(), "known_words": item.known_words}
            for item in VocabSnapshot.objects.order_by("date")
        ],
        "speaking_recent": [
            {
                "date": item.date.isoformat(),
                "duration_min": item.duration_min,
                "material": item.material,
                "score": item.score,
            }
            for item in speaking
        ],
    }
