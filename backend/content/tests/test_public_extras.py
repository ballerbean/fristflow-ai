"""公开拓展端点测试：详情 related、SiteSetting 审计。"""

from __future__ import annotations

from datetime import timedelta

import pytest
from django.test import Client
from django.utils import timezone

from content.models import Article, AuditLog, SiteSetting
from content.services import create_article, set_article_tags

pytestmark = pytest.mark.django_db


def make_published(
    title: str,
    category: str,
    tags: list[str] | None = None,
    days_ago: int = 0,
) -> Article:
    """造一篇已发布文章；days_ago 控制 published_at 以固定排序。"""
    article = Article(title=title, category=category, content_md="正文内容")
    article = create_article(article, "tester")
    if tags:
        set_article_tags(article, tags)
    article.reviewed = True
    article.sensitive_scan_passed = True
    article.is_public = True
    article.desensitized = True
    article.status = Article.Status.PUBLISHED
    article.published_at = timezone.now() - timedelta(days=days_ago)
    article.save()
    return article


def make_draft(title: str, category: str, tags: list[str] | None = None) -> Article:
    """造一篇真正的草稿（create_article 强制草稿态）。"""
    article = Article(title=title, category=category, content_md="正文内容")
    article = create_article(article, "tester")
    if tags:
        set_article_tags(article, tags)
    return article


# ── 详情 related ──


def test_related_ranks_shared_tags_and_excludes_drafts(client: Client) -> None:
    base = make_published("基线", Article.Category.NOTES, tags=["Python", "Django"])
    # 共享 2 个标签、不同分类 → 得分最高
    strong = make_published("双标签", Article.Category.WORK, tags=["Python", "Django"], days_ago=9)
    # 共享 1 个标签、同分类 → 次之
    same_cat = make_published("同分类单标签", Article.Category.NOTES, tags=["Python"], days_ago=8)
    # 共享 1 个标签、不同分类 → 再次
    weak = make_published("跨分类单标签", Article.Category.WORK, tags=["Django"], days_ago=7)
    # 草稿即使共享标签也不得出现
    make_draft("草稿", Article.Category.NOTES, tags=["Python"])

    resp = client.get(f"/api/v1/public/articles/{base.slug}")
    assert resp.status_code == 200
    related = resp.json()["related"]
    assert [item["slug"] for item in related] == [strong.slug, same_cat.slug, weak.slug]
    # 精简字段：绝不携带正文
    assert all("content_md" not in item for item in related)


def test_related_falls_back_to_same_category(client: Client) -> None:
    base = make_published("无标签基线", Article.Category.NOTES)
    peer = make_published("同分类无标签", Article.Category.NOTES, days_ago=1)
    other = make_published("异分类无标签", Article.Category.WORK, days_ago=1)

    resp = client.get(f"/api/v1/public/articles/{base.slug}")
    related = resp.json()["related"]
    assert [item["slug"] for item in related] == [peer.slug]
    assert other.slug not in [item["slug"] for item in related]


def test_related_empty_when_no_signal(client: Client) -> None:
    base = make_published("孤篇", Article.Category.AI)
    make_draft("异分类草稿", Article.Category.NOTES)  # 保持草稿

    resp = client.get(f"/api/v1/public/articles/{base.slug}")
    assert resp.json()["related"] == []


# ── SiteSetting 审计 ──


def test_site_setting_change_writes_audit_log(client: Client, django_user_model) -> None:
    admin = django_user_model.objects.create_superuser("auditor", "a@example.com", "x" * 12)
    client.force_login(admin)
    setting = SiteSetting.objects.create(key="now", value={"content": "v1"})

    resp = client.post(
        f"/admin/content/sitesetting/{setting.pk}/change/",
        {"value": '{"content": "v2"}'},
        follow=True,
    )
    assert resp.status_code == 200
    assert AuditLog.objects.filter(
        action="site_setting_update", detail__key="now", actor="auditor"
    ).exists()


# ── About 契约 ──


def test_about_accepts_string_value(client: Client) -> None:
    SiteSetting.objects.create(key="about", value="关于正文")

    resp = client.get("/api/v1/public/pages/about")

    assert resp.status_code == 200
    payload = resp.json()
    assert payload["content"] == "关于正文"
    assert payload["updated_at"]


def test_about_accepts_content_object(client: Client) -> None:
    SiteSetting.objects.create(key="about", value={"content": "对象正文"})

    resp = client.get("/api/v1/public/pages/about")

    assert resp.status_code == 200
    assert resp.json()["content"] == "对象正文"


def test_about_invalid_shape_returns_empty_content(client: Client) -> None:
    SiteSetting.objects.create(key="about", value={"unexpected": "x"})

    resp = client.get("/api/v1/public/pages/about")

    assert resp.status_code == 200
    assert resp.json()["content"] == ""


def test_about_missing_returns_404(client: Client) -> None:
    resp = client.get("/api/v1/public/pages/about")

    assert resp.status_code == 404


# ── meta 白名单 ──


def test_artifact_meta_exposes_entry_url_and_hides_unknown_keys() -> None:
    """作品（kind=artifact）的站内入口 entry_url 必须出现在公开接口；
    白名单外的字段（如后台备注）不得外泄。"""
    article = Article(
        title="档案馆入口",
        category=Article.Category.AI,
        kind=Article.Kind.ARTIFACT,
        content_md="正文",
        meta={
            "entry_url": "/prompt-atlas",
            "tech": ["Obsidian"],
            "internal_note": "这条不该外泄",
        },
    )
    article = create_article(article, "tester")
    article.reviewed = True
    article.sensitive_scan_passed = True
    article.is_public = True
    article.desensitized = True
    article.status = Article.Status.PUBLISHED
    article.save()

    client = Client()
    payload = client.get(f"/api/v1/public/articles/{article.slug}").json()
    assert payload["meta"]["entry_url"] == "/prompt-atlas"
    assert payload["meta"]["tech"] == ["Obsidian"]
    assert "internal_note" not in payload["meta"]
