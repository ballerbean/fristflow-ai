"""公开搜索：字段覆盖、分页与发布态过滤。"""

from __future__ import annotations

import pytest
from django.test import Client
from django.utils import timezone

from content.models import Article
from content.services import create_article, set_article_tags

pytestmark = pytest.mark.django_db


def make_published(title: str, category: str = Article.Category.NOTES) -> Article:
    article = Article(title=title, category=category, content_md="正文内容")
    article = create_article(article, "tester")
    article.reviewed = True
    article.sensitive_scan_passed = True
    article.is_public = True
    article.desensitized = True
    article.status = Article.Status.PUBLISHED
    article.published_at = timezone.now()
    article.save()
    return article


def make_draft(title: str, category: str = Article.Category.NOTES) -> Article:
    article = Article(title=title, category=category, content_md="正文内容")
    return create_article(article, "tester")


def search(client: Client, keyword: str, **params: object) -> dict:
    query = {"q": keyword, **params}
    resp = client.get("/api/v1/public/search", query)
    assert resp.status_code == 200
    return resp.json()


def test_search_matches_summary(client: Client) -> None:
    article = make_published("标题不含关键词")
    article.summary = "只有摘要命中检索词"
    article.save()

    payload = search(client, "摘要命中")

    assert payload["total"] == 1
    assert payload["items"][0]["slug"] == article.slug


def test_search_matches_tags(client: Client) -> None:
    article = make_published("标题与正文都无关")
    set_article_tags(article, ["Django"])

    payload = search(client, "Django")

    assert [item["slug"] for item in payload["items"]] == [article.slug]


def test_search_deduplicates_multi_tag_match(client: Client) -> None:
    article = make_published("标签去重")
    set_article_tags(article, ["Django", "Django REST"])

    payload = search(client, "Django")

    assert payload["total"] == 1
    assert len(payload["items"]) == 1


def test_search_excludes_unpublished(client: Client) -> None:
    published = make_published("过滤测试已发布")
    make_draft("过滤测试草稿")
    archived = make_published("过滤测试归档")
    archived.status = Article.Status.ARCHIVED
    archived.save()
    deleted = make_published("过滤测试软删")
    deleted.deleted = True
    deleted.save()

    payload = search(client, "过滤测试")

    assert [item["slug"] for item in payload["items"]] == [published.slug]


def test_search_paginates(client: Client) -> None:
    for index in range(11):
        make_published(f"分页命中 {index:02d}")

    first = search(client, "分页命中", page=1, page_size=10)
    second = search(client, "分页命中", page=2, page_size=10)

    assert first["total"] == 11
    assert first["page"] == 1
    assert first["page_size"] == 10
    assert len(first["items"]) == 10
    assert second["page"] == 2
    assert len(second["items"]) == 1


def test_search_blank_query_returns_empty(client: Client) -> None:
    make_published("不该出现")

    payload = search(client, "   ")

    assert payload["total"] == 0
    assert payload["items"] == []


def test_search_special_characters_do_not_error(client: Client) -> None:
    make_published("特殊字符")

    payload = search(client, "%_'\"")

    assert payload["total"] == 0
    assert payload["items"] == []
