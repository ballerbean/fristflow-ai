from __future__ import annotations

import io
import json

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client
from PIL import Image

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
        article.is_public = True
        article.desensitized = True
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
    article.is_public = True
    article.desensitized = True
    article.save(update_fields={"reviewed", "is_public", "desensitized"})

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
            "unsupported.rtf",
            (
                "---\n"
                "title: 不应落库\n"
                "category: not-a-category\n"
                "---\n\n"
                "# 占位标题"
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
    assert results["unsupported.rtf"]["ok"] is False
    assert results["unsupported.rtf"]["error"]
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
    article.is_public = True
    article.desensitized = True
    article.save(update_fields={"reviewed", "is_public", "desensitized"})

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
            "kind": article.kind,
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
    """完整链路：批量复核 → 显式公开+脱敏确认 → 批量发布。"""
    login(client)
    article = make_article(title="可发布链路")

    client.post(
        "/admin/content/article/",
        {"action": "mark_reviewed", "_selected_action": [str(article.pk)]},
    )
    client.post(
        "/admin/content/article/",
        {"action": "mark_public", "_selected_action": [str(article.pk)]},
    )
    client.post(
        "/admin/content/article/",
        {"action": "mark_desensitized", "_selected_action": [str(article.pk)]},
    )
    client.post(
        "/admin/content/article/",
        {"action": "publish_selected", "_selected_action": [str(article.pk)]},
    )

    article.refresh_from_db()
    assert article.reviewed is True
    assert article.is_public is True
    assert article.desensitized is True
    assert article.status == Article.Status.PUBLISHED


# ===== I02 批量导入 v2 =====
def png_upload(name: str) -> SimpleUploadedFile:
    from io import BytesIO

    from PIL import Image

    buffer = BytesIO()
    Image.new("RGB", (2, 2), (200, 30, 30)).save(buffer, format="PNG")
    return SimpleUploadedFile(name, buffer.getvalue(), content_type="image/png")


def markdown_upload(name: str, text: str) -> SimpleUploadedFile:
    return SimpleUploadedFile(name, text.encode("utf-8"), content_type="text/markdown")


def test_upload_preview_recognizes_three_title_sources_without_writing(client: Client):
    login(client)
    files = [
        markdown_upload("fm.md", "---\ntitle: 前置标题\ncategory: work\n---\n\n正文"),
        markdown_upload("h1.md", "# 一级标题\n\n![[a.png]]\n"),
        markdown_upload("plain.md", "只有正文"),
        png_upload("a.png"),
    ]

    before = Article.objects.count()
    response = client.post("/api/v1/admin/articles/upload-preview", {"files": files})

    assert response.status_code == 200
    data = response.json()
    items = {item["name"]: item for item in data["items"]}
    assert items["fm.md"]["title"] == "前置标题"
    assert items["fm.md"]["category"] == "work"
    assert items["h1.md"]["title"] == "一级标题"
    assert items["plain.md"]["title"] == "plain"
    assert items["h1.md"]["images"]["matched"] == ["a.png"]
    assert data["images"] == [{"name": "a.png", "ok": True, "error": None}]
    assert Article.objects.count() == before


def test_upload_preview_flags_duplicate_without_writing(client: Client):
    login(client)
    make_article(title="重复标题")

    response = client.post(
        "/api/v1/admin/articles/upload-preview",
        {"files": [markdown_upload("dup.md", "# 重复标题\n")]},
    )

    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["duplicate"] is True
    assert item["duplicate_of"] == "重复标题"


def test_upload_preview_unknown_category_falls_back_but_keeps_title(client: Client):
    login(client)

    response = client.post(
        "/api/v1/admin/articles/upload-preview",
        {"files": [markdown_upload("bad.md", "---\ntitle: 保留标题\ncategory: 无此分类\n---\n")]},
    )

    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["title"] == "保留标题"
    assert item["category"] == "notes"
    assert item["category_source"] == "default"
    assert item["front_matter_category"] == "无此分类"
    assert item["error"] is None


def test_bulk_upload_applies_category_override_and_skips_duplicates(client: Client):
    login(client)
    existing = make_article(title="已存在", content_md="旧正文")
    before = Article.objects.count()
    files = [
        markdown_upload("a.md", "---\ntitle: 新文章\ncategory: notes\n---\n\n正文"),
        markdown_upload("b.md", "# 已存在\n\n不应覆盖"),
    ]

    response = client.post(
        "/api/v1/admin/articles/upload_bulk",
        {"files": files, "categories": json.dumps({"a.md": "project"})},
    )

    assert response.status_code == 200
    results = {item["name"]: item for item in response.json()["results"]}
    assert results["a.md"]["ok"] is True
    assert results["a.md"]["action"] == "created"
    assert results["b.md"]["action"] == "skipped"
    assert Article.objects.count() == before + 1
    assert Article.objects.get(title="新文章").category == Article.Category.PROJECT
    existing.refresh_from_db()
    assert existing.content_md == "旧正文"


def test_bulk_upload_overwrite_resets_state_and_keeps_old_content(client: Client):
    login(client)
    article = make_article(
        title="覆盖目标", content_md="旧正文", status=Article.Status.PUBLISHED
    )
    before = Article.objects.count()

    response = client.post(
        "/api/v1/admin/articles/upload_bulk",
        {
            "files": [markdown_upload("x.md", "# 覆盖目标\n\n新正文")],
            "overwrite": "true",
        },
    )

    assert response.status_code == 200
    result = response.json()["results"][0]
    assert result["action"] == "overwritten"
    assert result["article_id"] == str(article.pk)
    article.refresh_from_db()
    assert "新正文" in article.content_md
    assert article.status == Article.Status.DRAFT
    assert article.reviewed is False
    assert list(article.revisions.values_list("content_md", flat=True)) == ["旧正文"]
    assert Article.objects.count() == before


def test_bulk_upload_rewrites_images_and_links_article_image(client: Client):
    login(client)
    files = [
        markdown_upload("doc.md", "# 图文档\n\n![[a.png]]\n\n![](attachments/b.png)\n"),
        png_upload("a.png"),
        png_upload("b.png"),
    ]

    response = client.post("/api/v1/admin/articles/upload_bulk", {"files": files})

    assert response.status_code == 200
    result = response.json()["results"][0]
    assert result["ok"] is True
    assert result["action"] == "created"
    article = Article.objects.get(title="图文档")
    assert "![[a.png]]" not in article.content_md
    assert "attachments/b.png" not in article.content_md
    assert article.content_md.count("/media/") == 2

    paths = list(article.images.values_list("file_path", flat=True))
    assert len(paths) == 2
    for path in paths:
        assert path.startswith("media/")
        assert f"/media/{path.removeprefix('media/')}" in article.content_md


# ===== 标题覆盖（预览页可改标题）=====


def test_bulk_import_applies_title_override(client: Client):
    login(client)
    upload = SimpleUploadedFile(
        "a.md", "# 原标题\n\n正文".encode(), content_type="text/markdown"
    )
    titles = json.dumps({"a.md": "人工改过的标题"}, ensure_ascii=False)

    response = client.post(
        "/api/v1/admin/articles/upload_bulk",
        {"files": [upload], "titles": titles},
    )

    assert response.status_code == 200
    item = response.json()["results"][0]
    assert item["action"] == "created"
    assert item["title"] == "人工改过的标题"
    assert Article.objects.filter(title="人工改过的标题").exists()
    assert not Article.objects.filter(title="原标题").exists()


def test_bulk_import_title_override_blank_falls_back(client: Client):
    login(client)
    upload = SimpleUploadedFile("b.md", "# 原标题二\n\n正文".encode(), content_type="text/markdown")

    response = client.post(
        "/api/v1/admin/articles/upload_bulk",
        {"files": [upload], "titles": json.dumps({"b.md": "   "})},
    )

    assert response.status_code == 200
    assert response.json()["results"][0]["title"] == "原标题二"


# ===== P03 预览映射 =====


def test_upload_preview_maps_vault_category(client: Client):
    login(client)

    response = client.post(
        "/api/v1/admin/articles/upload-preview",
        {"files": [markdown_upload("growth.md", "---\ncategory: 个人成长\n---\n\n正文")]},
    )

    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["category"] == "notes"
    assert item["category_source"] == "mapped"
    assert item["front_matter_category"] == "个人成长"
    assert item["error"] is None


def test_upload_preview_defaults_without_front_matter(client: Client):
    login(client)

    response = client.post(
        "/api/v1/admin/articles/upload-preview",
        {"files": [markdown_upload("plain.md", "只有正文")]},
    )

    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["category"] == "notes"
    assert item["category_source"] == "default"
    assert item["front_matter_category"] is None
    assert item["error"] is None


def test_upload_preview_keeps_known_front_matter_category(client: Client):
    login(client)

    response = client.post(
        "/api/v1/admin/articles/upload-preview",
        {"files": [markdown_upload("work.md", "---\ncategory: work\n---\n\n正文")]},
    )

    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["category"] == "work"
    assert item["category_source"] == "front_matter"
    assert item["front_matter_category"] == "work"


def test_bulk_import_maps_unknown_front_matter_category(client: Client):
    login(client)

    text = "---\ntitle: 知识库文章\ncategory: 个人成长\n---\n正文"
    response = client.post(
        "/api/v1/admin/articles/upload_bulk",
        {"files": [markdown_upload("vault.md", text)]},
    )

    assert response.status_code == 200
    result = response.json()["results"][0]
    assert result["ok"] is True
    assert result["action"] == "created"
    assert Article.objects.get(title="知识库文章").category == Article.Category.NOTES


def test_bulk_import_rejects_explicit_unknown_category(client: Client):
    login(client)

    response = client.post(
        "/api/v1/admin/articles/upload_bulk",
        {
            "files": [markdown_upload("x.md", "# 显式分类\n\n正文")],
            "categories": json.dumps({"x.md": "bogus"}),
        },
    )

    assert response.status_code == 200
    result = response.json()["results"][0]
    assert result["ok"] is False
    assert result["action"] == "failed"
    assert result["error"] == "指定的分类不合法。"


# ===== 单文件图片上传返回的 URL 必须可直接访问 =====


def test_single_image_upload_returns_servable_url(client: Client):
    """回归：曾返回 /media/media/... 双前缀，导致 404。"""
    login(client)
    article = make_article(status=Article.Status.PUBLISHED)
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), (10, 10, 10)).save(buf, "PNG")
    upload = SimpleUploadedFile("zz.png", buf.getvalue(), content_type="image/png")

    response = client.post(
        "/api/v1/admin/articles/upload",
        {"file": upload, "article_id": str(article.pk)},
    )

    assert response.status_code == 200
    url = response.json()["url"]
    assert url.startswith("/media/")
    assert "/media/media/" not in url

    # 文章发布后该 URL 必须真的能取到图
    article.refresh_from_db()
    served = client.get(url, HTTP_HOST="localhost")
    assert served.status_code == 200


# ===== V02 home chapters =====
def set_published_at(article: Article, day: int) -> None:
    from datetime import datetime
    from datetime import timezone as dt_timezone

    Article.objects.filter(pk=article.pk).update(
        published_at=datetime(2026, 9, day, 8, 0, tzinfo=dt_timezone.utc)
    )
    article.refresh_from_db()


def test_home_chapters_follow_chapter_order_and_recent_desc(client: Client):
    work_old = make_article(
        title="工作甲", category=Article.Category.WORK, status=Article.Status.PUBLISHED
    )
    work_new = make_article(
        title="工作乙", category=Article.Category.WORK, status=Article.Status.PUBLISHED
    )
    work_mid = make_article(
        title="工作丙", category=Article.Category.WORK, status=Article.Status.PUBLISHED
    )
    notes = make_article(
        title="笔记甲", category=Article.Category.NOTES, status=Article.Status.PUBLISHED
    )
    set_published_at(work_old, 10)
    set_published_at(work_new, 12)
    set_published_at(work_mid, 11)
    set_published_at(notes, 9)

    chapters = client.get("/api/v1/public/home").json()["chapters"]

    assert [chapter["category"] for chapter in chapters] == ["work", "notes"]
    work = chapters[0]
    assert work["count"] == 3
    assert [item["title"] for item in work["recent"]] == ["工作乙", "工作丙", "工作甲"]
    assert [item["published_at"] for item in work["recent"]] == sorted(
        [item["published_at"] for item in work["recent"]], reverse=True
    )
    assert work["recent"][0]["slug"] == work_new.slug
    assert work["recent"][0]["reading_minutes"] == work_new.reading_minutes
    assert chapters[1]["count"] == 1
    assert [item["title"] for item in chapters[1]["recent"]] == ["笔记甲"]


def test_home_chapters_recent_capped_at_three(client: Client):
    for index in range(4):
        article = make_article(
            title=f"笔记{index}",
            category=Article.Category.NOTES,
            status=Article.Status.PUBLISHED,
        )
        set_published_at(article, 10 + index)

    chapters = client.get("/api/v1/public/home").json()["chapters"]

    assert len(chapters) == 1
    assert chapters[0]["category"] == "notes"
    assert chapters[0]["count"] == 4
    assert len(chapters[0]["recent"]) == 3
    assert [item["title"] for item in chapters[0]["recent"]] == ["笔记3", "笔记2", "笔记1"]


def test_home_chapters_excludes_drafts(client: Client):
    published = make_article(
        title="已发布", category=Article.Category.WORK, status=Article.Status.PUBLISHED
    )
    set_published_at(published, 10)
    make_article(title="草稿", category=Article.Category.WORK)

    chapters = client.get("/api/v1/public/home").json()["chapters"]

    assert len(chapters) == 1
    assert chapters[0]["category"] == "work"
    assert chapters[0]["count"] == 1
    assert [item["title"] for item in chapters[0]["recent"]] == ["已发布"]


def test_home_chapters_empty_when_no_published_articles(client: Client):
    assert client.get("/api/v1/public/home").json()["chapters"] == []


def test_home_keeps_existing_fields_with_chapters(client: Client):
    article = make_article(
        title="结构校验", category=Article.Category.WORK, status=Article.Status.PUBLISHED
    )
    set_published_at(article, 10)

    data = client.get("/api/v1/public/home").json()

    assert {"hero", "featured", "counts", "latest", "chapters"} <= set(data)
    assert isinstance(data["hero"], dict)
    assert isinstance(data["featured"], list)
    assert isinstance(data["counts"], dict)
    assert set(data["counts"]) == set(Article.Category.values)
    assert isinstance(data["latest"], list)
    assert all("title" in item and "slug" in item for item in data["latest"])


# ===== Y03 文档转换 + 图片库补齐 =====


def _synthetic_docx_bytes(title: str = "合成标题") -> bytes:
    """现场生成一份合成 Word 文档：一级标题 + 一段正文。"""
    from docx import Document

    document = Document()
    document.add_heading(title, level=1)
    document.add_paragraph("合成正文段落。")
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def _palette_png_bytes() -> tuple[bytes, tuple[int, int, int]]:
    """现场生成一张索引（P 模式）PNG，返回 (字节, 期望像素色)。"""
    indexed = Image.new("P", (4, 4))
    indexed.putpalette([i * 3 % 256 for i in range(256 * 3)])
    for x in range(4):
        for y in range(4):
            indexed.putpixel((x, y), (x + y) % 4 + 1)
    buffer = io.BytesIO()
    indexed.save(buffer, format="PNG")
    return buffer.getvalue(), indexed.convert("RGB").getpixel((3, 3))


def test_single_upload_docx_creates_article_with_heading(client: Client):
    """Word 文档上传后应转成 Markdown，标题与正文标题都正确。"""
    login(client)
    upload = SimpleUploadedFile(
        "合成简历.docx",
        _synthetic_docx_bytes("合成标题"),
        content_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )

    response = client.post("/api/v1/admin/articles/upload", {"file": upload})

    assert response.status_code == 200
    data = response.json()
    assert data["title"] == "合成标题"
    assert data["content_md"].startswith("# 合成标题")
    assert "合成正文段落。" in data["content_md"]


def test_single_upload_txt_gbk_keeps_chinese(client: Client):
    """GBK 编码的 txt 要能解码成功，中文不能乱码。"""
    login(client)
    text = "# 合成标题\n\n中文段落\n\n另一段"
    upload = SimpleUploadedFile("gbk.txt", text.encode("gbk"), content_type="text/plain")

    response = client.post("/api/v1/admin/articles/upload", {"file": upload})

    assert response.status_code == 200
    data = response.json()
    assert data["title"] == "合成标题"
    assert "中文段落" in data["content_md"]
    assert "另一段" in data["content_md"]


def test_bulk_upload_pdf_without_text_layer_fails_only_that_entry(client: Client):
    """扫描件 PDF（无文本层）该条失败，同批的 Markdown 照常导入。"""
    from content.tests.test_document_extract import _pdf

    login(client)
    files = [
        markdown_upload("ok.md", "# 正常文档\n\n正文"),
        SimpleUploadedFile("扫描件.pdf", _pdf(["", ""]), content_type="application/pdf"),
    ]

    response = client.post("/api/v1/admin/articles/upload_bulk", {"files": files})

    assert response.status_code == 200
    results = {item["name"]: item for item in response.json()["results"]}
    assert results["ok.md"]["ok"] is True
    assert results["扫描件.pdf"]["ok"] is False
    assert "文本层" in results["扫描件.pdf"]["error"]
    assert Article.objects.filter(title="正常文档").exists()
    assert not Article.objects.filter(title="扫描件").exists()


def test_bulk_upload_mixes_markdown_and_docx(client: Client):
    """同一批里混 Markdown 与 Word，两条都要成功。"""
    login(client)
    files = [
        markdown_upload("a.md", "# 甲文档\n\n正文甲"),
        SimpleUploadedFile(
            "b.docx",
            _synthetic_docx_bytes("乙文档"),
            content_type=(
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            ),
        ),
    ]

    response = client.post("/api/v1/admin/articles/upload_bulk", {"files": files})

    assert response.status_code == 200
    results = {item["name"]: item for item in response.json()["results"]}
    assert results["a.md"]["ok"] is True
    assert results["b.docx"]["ok"] is True
    assert results["b.docx"]["title"] == "乙文档"
    assert "人工校对" in results["b.docx"]["note"]
    assert set(Article.objects.values_list("title", flat=True)) == {"甲文档", "乙文档"}


def test_bulk_import_fills_missing_images_from_library(client: Client, tmp_path):
    """引用了图但本批没带时，从图片库自动补齐并改写引用。"""
    from django.test import override_settings

    from content.image_library import clear_index_cache
    from content.media import MEDIA_DIR

    library = tmp_path / "vault-img"
    library.mkdir()
    buffer = io.BytesIO()
    Image.new("RGB", (4, 4), (10, 20, 30)).save(buffer, format="PNG")
    (library / "x.png").write_bytes(buffer.getvalue())
    clear_index_cache()

    login(client)
    files = [markdown_upload("doc.md", "# 图文档\n\n![[x.png]]\n")]

    with override_settings(IMAGE_LIBRARY_DIRS=[str(library)]):
        response = client.post("/api/v1/admin/articles/upload_bulk", {"files": files})

    assert response.status_code == 200
    result = response.json()["results"][0]
    assert result["ok"] is True
    assert "自动补图 1 张" in result["note"]

    article = Article.objects.get(title="图文档")
    assert "[[x.png]]" not in article.content_md
    assert "![](/media/" in article.content_md
    assert article.images.count() == 1
    filename = article.content_md.split("/media/")[1].split(")")[0]
    assert (MEDIA_DIR / filename).is_file()


def test_single_image_upload_keeps_palette_png_colors(client: Client):
    """回归：索引 PNG 去 EXIF 时必须补回调色板，否则整张变黑。"""
    from content.media import MEDIA_DIR

    login(client)
    article = make_article(title="调色板图片")
    data, expected = _palette_png_bytes()
    upload = SimpleUploadedFile("palette.png", data, content_type="image/png")

    response = client.post(
        "/api/v1/admin/articles/upload",
        {"file": upload, "article_id": str(article.pk)},
    )

    assert response.status_code == 200
    filename = response.json()["url"].removeprefix("/media/")
    with Image.open(MEDIA_DIR / filename) as stored:
        assert stored.convert("RGB").getpixel((3, 3)) == expected

