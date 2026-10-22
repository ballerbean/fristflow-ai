from __future__ import annotations

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client

from content.models import Article, SiteSetting
from content.services import ContentStateError, create_article, publish_article, update_article

pytestmark = pytest.mark.django_db


def make_article(**kwargs) -> Article:
    status = kwargs.pop("status", None)
    data = {
        "title": "测试笔记",
        "category": Article.Category.NOTES,
        "content_md": "正文内容",
    }
    data.update(kwargs)
    article = create_article(Article(**data), "tester")
    if status is not None and status != Article.Status.DRAFT:
        article.reviewed = True
        article.sensitive_scan_passed = True
        article.status = status
        article.save()
        article.refresh_from_db()
    return article


def login(client: Client):
    from django.contrib.auth import get_user_model

    User = get_user_model()
    user = User.objects.create_superuser("admin", "admin@example.com", "admin-password-123")
    client.force_login(user)
    return user


def test_public_filters_unpublished_and_private():
    make_article(title="草稿")
    archived = make_article(title="归档")
    archived.status = Article.Status.ARCHIVED
    archived.save()
    unreviewed = make_article(title="未复核", status=Article.Status.PUBLISHED)
    publish_article(unreviewed, "tester")
    Article.objects.filter(pk=unreviewed.pk).update(reviewed=False)
    unreviewed.refresh_from_db()
    public = make_article(title="公开", status=Article.Status.PUBLISHED)
    publish_article(public, "tester")
    assert set(Article.published.values_list("title", flat=True)) == {"公开"}


def test_empty_slug_is_generated():
    article = make_article(title="自动 Slug")
    assert article.slug


def test_publish_requires_review_and_scan():
    article = make_article()
    with pytest.raises(ContentStateError):
        publish_article(article, "tester")


def test_content_update_resets_to_draft_and_creates_revision():
    article = make_article(status=Article.Status.PUBLISHED)
    publish_article(article, "tester")
    before = article.content_md
    updated = update_article(article, "tester", content_md="新的正文")
    assert updated.status == Article.Status.DRAFT
    assert not updated.reviewed
    assert list(article.revisions.values_list("content_md", flat=True)) == [before]


def test_soft_delete_and_restore():
    article = make_article()
    from content.services import restore_article, soft_delete_article

    soft_delete_article(article, "tester")
    assert article.deleted
    assert article.status == Article.Status.DRAFT
    restore_article(article, "tester")
    assert not article.deleted


def test_admin_requires_login(client: Client):
    response = client.get("/api/v1/admin/articles")
    assert response.status_code == 401


def test_admin_publish_action_uses_publish_state_machine(client: Client):
    login(client)
    article = make_article()
    article.reviewed = True
    article.save(update_fields={"reviewed"})

    response = client.post(
        "/admin/content/article/",
        {
            "action": "publish_selected",
            "_selected_action": [str(article.pk)],
        },
    )

    assert response.status_code == 302
    article.refresh_from_db()
    assert article.status == Article.Status.PUBLISHED
    assert article.published_at is not None


def test_private_media_not_public(client: Client):
    login(client)
    article = make_article()
    image = SimpleUploadedFile("avatar.png", b"fake", content_type="image/png")
    response = client.post(
        "/api/v1/admin/articles/upload",
        {"file": image, "article_id": str(article.pk)},
    )
    assert response.status_code == 400


def test_upload_path_traversal_rejected(client: Client, settings):
    login(client)
    from content.media import MEDIA_DIR

    MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    before = {p.name for p in MEDIA_DIR.iterdir()}
    response = client.post(
        "/api/v1/admin/articles/upload",
        {"file": SimpleUploadedFile("../evil.md", b"# x", content_type="text/markdown")},
    )
    assert response.status_code == 200
    after = {p.name for p in MEDIA_DIR.iterdir()}
    assert "evil.md" not in after - before
    assert all(name for name in after - before)


def test_public_articles_filter_by_category_and_section(client: Client):
    work = make_article(
        title="工作示例", category=Article.Category.WORK, status=Article.Status.PUBLISHED
    )
    publish_article(work, "tester")
    notes = make_article(
        title="笔记示例", category=Article.Category.NOTES, status=Article.Status.PUBLISHED
    )
    publish_article(notes, "tester")

    def ids(query: str) -> set[str]:
        response = client.get(f"/api/v1/public/articles{query}")
        assert response.status_code == 200
        return {item["id"] for item in response.json()["items"]}

    assert ids("?category=work") == {str(work.pk)}
    assert ids("?section=notes") == {str(notes.pk)}
    assert ids("?category=work&section=notes") == {str(work.pk)}
    assert ids("?category=not-a-category") == set()


def test_public_home_returns_default_hero(client: Client):
    response = client.get("/api/v1/public/home")

    assert response.status_code == 200
    assert response.json()["hero"] == {
        "eyebrow": "PERSONAL INDEX",
        "title": "你好，我是 Bean。",
        "description": (
            "后端工程师，在这里记录工作、学习与生活，"
            "也把值得留下的经验整理成一扇对外的窗。"
        ),
        "buttons": [
            {"label": "查看简历", "href": "/resume"},
            {"label": "关于我", "href": "/about"},
        ],
    }


def test_public_home_reads_custom_hero(client: Client):
    # 0003 迁移已预置 home_hero 行，这里用 update_or_create 覆盖而不是 create。
    SiteSetting.objects.update_or_create(
        key="home_hero",
        defaults={
            "value": {
                "eyebrow": "CUSTOM INDEX",
                "title": "自定义标题",
                "description": "自定义简介",
                "buttons": [
                    {"label": "去工作", "href": "/work"},
                    {"label": "外部链接", "href": "https://example.com"},
                ],
            }
        },
    )

    hero = client.get("/api/v1/public/home").json()["hero"]

    assert hero["eyebrow"] == "CUSTOM INDEX"
    assert hero["title"] == "自定义标题"
    assert hero["description"] == "自定义简介"
    # 非站内路径回退到该按钮的默认 href。
    assert hero["buttons"] == [
        {"label": "去工作", "href": "/work"},
        {"label": "外部链接", "href": "/about"},
    ]


def test_front_matter_parsing():
    from content.api import parse_front_matter

    text = """---
title: 导入标题
category: work
tags: [python, django]
---

正文
"""
    data, content = parse_front_matter(text)
    assert data["title"] == "导入标题"
    assert content.strip() == "正文"


# ===== F06 批量导入 =====
def test_bulk_upload_imports_titles_and_reports_failures(client: Client):
    login(client)
    files = [
        SimpleUploadedFile(
            "front-matter.md",
            (
                "---\n"
                "title: 合成标题甲\n"
                "category: notes\n"
                "---\n\n"
                "# 正文标题不应覆盖 front matter\n\n"
                "合成正文"
            ).encode(),
            content_type="text/markdown",
        ),
        SimpleUploadedFile(
            "h1-only.md",
            "```\n# 围栏内的标题\n```\n\n# 合成标题乙\n\n合成正文".encode(),
            content_type="text/markdown",
        ),
        SimpleUploadedFile(
            "invalid-category.md",
            (
                "---\n"
                "title: 不应落库\n"
                "category: not-a-category\n"
                "---\n\n"
                "# 不应落库"
            ).encode(),
            content_type="text/markdown",
        ),
    ]

    response = client.post("/api/v1/admin/articles/upload_bulk", {"files": files})

    assert response.status_code == 200
    results = {item["name"]: item for item in response.json()["results"]}
    assert results["front-matter.md"]["ok"] is True
    assert results["front-matter.md"]["title"] == "合成标题甲"
    assert results["h1-only.md"]["ok"] is True
    assert results["h1-only.md"]["title"] == "合成标题乙"
    assert results["invalid-category.md"]["ok"] is False
    assert results["invalid-category.md"]["error"]
    assert Article.objects.count() == 2
    assert set(Article.objects.values_list("title", flat=True)) == {"合成标题甲", "合成标题乙"}


# ===== 人工复核修复回归 =====


def test_batch_review_action_marks_articles(client: Client):
    login(client)
    a1 = make_article(title="待复核甲")
    a2 = make_article(title="待复核乙")
    assert not a1.reviewed and not a2.reviewed

    response = client.post(
        "/admin/content/article/",
        {"action": "mark_reviewed", "_selected_action": [str(a1.pk), str(a2.pk)]},
    )

    assert response.status_code == 302
    a1.refresh_from_db()
    a2.refresh_from_db()
    assert a1.reviewed and a2.reviewed


def test_batch_unreview_action_clears_flag(client: Client):
    login(client)
    article = make_article()
    article.reviewed = True
    article.save(update_fields={"reviewed"})

    client.post(
        "/admin/content/article/",
        {"action": "unmark_reviewed", "_selected_action": [str(article.pk)]},
    )

    article.refresh_from_db()
    assert article.reviewed is False


def test_admin_form_toggle_reviewed_keeps_flag(client: Client):
    """只勾复核、不改内容时，复核状态必须保留（旧实现被全量字段回传重置为 False）。"""
    login(client)
    article = make_article()

    response = client.post(
        f"/admin/content/article/{article.pk}/change/",
        {
            "title": article.title,
            "category": article.category,
            "summary": article.summary,
            "content_md": article.content_md,
            "cover_image": article.cover_image,
            "reviewed": "on",
            "_save": "保存",
        },
    )

    assert response.status_code == 302
    article.refresh_from_db()
    assert article.reviewed is True
    assert article.status == Article.Status.DRAFT


def test_reviewed_article_can_be_published_after_batch_review(client: Client):
    """完整链路：批量复核 → 批量发布。"""
    login(client)
    article = make_article(title="可发布链路")

    client.post(
        "/admin/content/article/",
        {"action": "mark_reviewed", "_selected_action": [str(article.pk)]},
    )
    client.post(
        "/admin/content/article/",
        {"action": "publish_selected", "_selected_action": [str(article.pk)]},
    )

    article.refresh_from_db()
    assert article.reviewed is True
    assert article.status == Article.Status.PUBLISHED
