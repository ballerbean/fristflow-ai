"""P1 文档统一归档测试（合成夹具）。

口径：归档类目/来源只是组织字段，不改变公开状态机——
公开仍须 published + reviewed + 敏感扫描 + is_public + desensitized。
"""

from __future__ import annotations

import pytest
from django.test import Client

from content.models import Article
from content.services import create_article, publish_article, review_article, update_article

pytestmark = pytest.mark.django_db


def make_published(title: str, archive: str, source: str = "manual") -> Article:
    article = create_article(
        Article(
            title=title,
            category=Article.Category.NOTES,
            archive_category=archive,
            source=source,
            content_md="合成正文",
        ),
        "tester",
    )
    review_article(article, "tester")
    update_article(article, "tester", is_public=True, desensitized=True)
    article.refresh_from_db()
    publish_article(article, "tester")
    article.refresh_from_db()
    return article


def test_defaults_other_manual_public_intent():
    article = Article(title="合成", category="notes", content_md="x")
    assert article.archive_category == Article.ArchiveCategory.OTHER
    assert article.source == Article.Source.MANUAL
    assert article.is_public is True  # 2026-12-25 拍板默认公开意图


def test_public_articles_archive_filter_and_fields():
    make_published("合成SAP文档", "sap", "obsidian")
    make_published("合成AI文档", "ai", "briefing")
    client = Client()
    resp = client.get("/api/v1/public/articles", {"archive_category": "sap"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 1
    item = data["items"][0]
    assert item["archive_category"] == "sap"
    assert item["source"] == "obsidian"


def test_public_articles_bad_archive_category_empty():
    make_published("合成文档", "sap")
    resp = Client().get("/api/v1/public/articles", {"archive_category": "nope"})
    assert resp.json()["total"] == 0


def test_unpublished_not_in_archive_listing():
    create_article(
        Article(
            title="合成草稿",
            category=Article.Category.NOTES,
            archive_category="sap",
            content_md="合成正文",
        ),
        "tester",
    )
    resp = Client().get("/api/v1/public/articles", {"archive_category": "sap"})
    assert resp.json()["total"] == 0
