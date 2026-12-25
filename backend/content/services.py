from __future__ import annotations

from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from .models import Article, AuditLog, Revision, Tag
from .sensitive_rules import scan_sensitive


class ContentStateError(Exception):
    pass


PUBLIC_CONTENT_FIELDS = {
    "title", "summary", "content_md", "slug", "cover_image",
    "meta", "kind", "category", "is_featured",
}


def actor_name(user: object) -> str:
    if isinstance(user, str):
        return (user or "system")[:100]
    if user is None or not getattr(user, "is_authenticated", False):
        return "system"
    get_username = getattr(user, "get_username", None)
    return (get_username() if callable(get_username) else "system")[:100] or "system"


def _article_scan_values(article: Article, tag_names: list[str] | None = None) -> list[str]:
    import json as _json

    values = [
        article.title, article.summary, article.content_md,
        article.slug or "", article.cover_image or "",
        _json.dumps(article.meta or {}, ensure_ascii=False),
    ]
    if tag_names is not None:
        values.extend(tag_names)
    elif article.pk:
        values.extend(article.tags.values_list("name", flat=True))
    return values


def _scan_and_mark(article: Article, tag_names: list[str] | None = None) -> bool:
    article.sensitive_scan_passed = not scan_sensitive(
        *_article_scan_values(article, tag_names)
    )
    return article.sensitive_scan_passed


def _write_audit(actor: object, action: str, article: Article, detail: dict) -> None:
    AuditLog.objects.create(
        actor=actor_name(actor),
        action=action,
        article=article,
        detail=detail,
    )


def set_article_tags(article: Article, names: list[str]) -> list[Tag]:
    tags: list[Tag] = []
    seen: set[str] = set()
    for raw_name in names:
        name = raw_name.strip()[:50]
        if not name or name.casefold() in seen:
            continue
        seen.add(name.casefold())
        tag, _ = Tag.objects.get_or_create(name=name)
        tags.append(tag)
    article.tags.set(tags)
    return tags


def create_article(article: Article, actor: object, tag_names: list[str] | None = None) -> Article:
    if article.status != Article.Status.DRAFT:
        raise ContentStateError("新建文章必须保存为草稿。")
    article.deleted = False
    article.deleted_at = None
    # 晨报自动归档（P2）：来源=晨报且未指定类目时进阅读类目；
    # 仍为草稿，发布仍过复核/敏感扫描/脱敏状态机，不绕闸。
    if (article.source == Article.Source.BRIEFING
            and article.archive_category == Article.ArchiveCategory.OTHER):
        article.archive_category = Article.ArchiveCategory.READING
    _scan_and_mark(article, tag_names)
    with transaction.atomic():
        try:
            article.save()
        except ValidationError as exc:
            raise ContentStateError("；".join(exc.messages)) from exc
        if tag_names is not None:
            set_article_tags(article, tag_names)
        _write_audit(
            actor,
            "create",
            article,
            {
                "title": article.title,
                "category": article.category,
                "sensitive_scan_passed": article.sensitive_scan_passed,
                "is_public": article.is_public,
                "desensitized": article.desensitized,
            },
        )
    return article


def update_article(
    article: Article, actor: object, tag_names: list[str] | None = None, **changes
) -> Article:
    protected = {"status", "deleted", "deleted_at", "published_at", "sensitive_scan_passed"} & set(
        changes
    )
    if protected:
        raise ContentStateError("请使用专用接口修改发布状态、扫描状态或删除状态。")

    previous = Article.objects.get(pk=article.pk)
    content_changed = bool(PUBLIC_CONTENT_FIELDS & set(changes)) or tag_names is not None
    for field, value in changes.items():
        setattr(article, field, value)
    if content_changed:
        article.status = Article.Status.DRAFT
        article.reviewed = False
        # 脱敏确认只对旧内容成立：正文/摘要/meta/标签等一变，必须重新确认。
        # is_public 是公开意图，保留不重置，但草稿状态下不对外可见。
        article.desensitized = False
        _scan_and_mark(article, tag_names)
    elif {"reviewed"} & set(changes):
        _scan_and_mark(article)
    if article.status == Article.Status.PUBLISHED and not (
        article.is_public and article.desensitized
    ):
        # 撤回任一公开标记 = 立即撤回公开，退回草稿而不是留一个"已发布但不可见"的矛盾态。
        article.status = Article.Status.DRAFT

    with transaction.atomic():
        try:
            article.save()
        except ValidationError as exc:
            raise ContentStateError("；".join(exc.messages)) from exc
        if "content_md" in changes and previous.content_md != article.content_md:
            Revision.objects.create(article=article, content_md=previous.content_md)
        if tag_names is not None:
            set_article_tags(article, tag_names)
        detail = {
            "fields": sorted(changes),
            "status_from": previous.status,
            "status_to": article.status,
            "reviewed_reset": content_changed,
            "desensitized_reset": content_changed,
            "is_public": article.is_public,
            "desensitized": article.desensitized,
        }
        _write_audit(actor, "update", article, detail)
    return article


def publish_article(article: Article, actor: object) -> Article:
    if article.deleted:
        raise ContentStateError("已删除文章不能发布。")
    if not article.reviewed:
        raise ContentStateError("发布前必须完成人工复核。")
    if not article.is_public:
        raise ContentStateError("发布前必须显式标记为公开（is_public）。")
    if not article.desensitized:
        raise ContentStateError("发布前必须确认内容已脱敏（desensitized）。")
    previous_status = article.status
    hits = scan_sensitive(*_article_scan_values(article))
    if hits:
        labels = "、".join(sorted({hit.label for hit in hits}))
        article.sensitive_scan_passed = False
        article.save(update_fields={"sensitive_scan_passed", "updated_at"})
        raise ContentStateError(f"敏感信息扫描未通过（{labels}）。")
    with transaction.atomic():
        article.sensitive_scan_passed = True
        article.status = Article.Status.PUBLISHED
        if article.published_at is None:
            article.published_at = timezone.now()
        try:
            article.save()
        except ValidationError as exc:
            raise ContentStateError("；".join(exc.messages)) from exc
        _write_audit(
            actor,
            "publish",
            article,
            {
                "status_from": previous_status,
                "status_to": Article.Status.PUBLISHED,
                "is_public": article.is_public,
                "desensitized": article.desensitized,
            },
        )
    return article


def review_article(article: Article, actor: object, reviewed: bool = True) -> Article:
    """标记/取消人工复核。只改复核位与敏感扫描结果，不动发布状态。"""
    if article.deleted:
        raise ContentStateError("已删除文章不能复核。")
    previous = article.reviewed
    if reviewed:
        _scan_and_mark(article)
    with transaction.atomic():
        article.reviewed = reviewed
        article.save()
        _write_audit(
            actor,
            "review" if reviewed else "unreview",
            article,
            {
                "reviewed_from": previous,
                "reviewed_to": reviewed,
                "sensitive_scan_passed": article.sensitive_scan_passed,
            },
        )
    return article


def archive_article(article: Article, actor: object) -> Article:
    if article.deleted:
        raise ContentStateError("已删除文章不能归档。")
    if article.status == Article.Status.ARCHIVED:
        raise ContentStateError("文章已经归档。")
    previous_status = article.status
    with transaction.atomic():
        article.status = Article.Status.ARCHIVED
        article.save()
        _write_audit(
            actor,
            "archive",
            article,
            {"status_from": previous_status, "status_to": Article.Status.ARCHIVED},
        )
    return article


def soft_delete_article(article: Article, actor: object) -> Article:
    if article.deleted:
        raise ContentStateError("文章已在回收站。")
    previous_status = article.status
    with transaction.atomic():
        article.status = Article.Status.DRAFT
        article.reviewed = False
        article.sensitive_scan_passed = False
        article.is_public = False
        article.desensitized = False
        article.deleted = True
        article.save()
        _write_audit(
            actor,
            "delete",
            article,
            {"status_from": previous_status, "deleted": True},
        )
    return article


def restore_article(article: Article, actor: object) -> Article:
    if not article.deleted:
        raise ContentStateError("文章未被删除。")
    with transaction.atomic():
        article.status = Article.Status.DRAFT
        article.reviewed = False
        article.sensitive_scan_passed = False
        article.is_public = False
        article.desensitized = False
        article.deleted = False
        article.deleted_at = None
        article.published_at = None
        article.save()
        _write_audit(actor, "restore", article, {"status_to": Article.Status.DRAFT})
    return article

def bulk_set_archive_category(ids: list, archive_category: str, actor: object) -> int:
    """工作台批量改归档类目（仅组织维度，不改发布状态/标记）。"""
    if archive_category not in Article.ArchiveCategory.values:
        raise ContentStateError("归档类目不合法。")
    rows = list(Article.objects.filter(pk__in=ids, deleted=False))
    with transaction.atomic():
        for article in rows:
            old = article.archive_category
            article.archive_category = archive_category
            article.save(update_fields={"archive_category", "updated_at"})
            _write_audit(actor, "bulk_archive_category", article,
                         {"from": old, "to": archive_category})
    return len(rows)
