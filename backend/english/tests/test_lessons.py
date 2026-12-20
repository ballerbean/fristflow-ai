"""课程笔记公开索引接口 /api/v1/public/english/lessons（数据一律合成）。"""

from __future__ import annotations

import json

import pytest
from django.test import Client

from content.models import Article

pytestmark = pytest.mark.django_db

URL = "/api/v1/public/english/lessons"


def make_lesson(
    title: str,
    lesson_no: int,
    *,
    unit_no: int | None = None,
    lesson_end: int | None = None,
    book: str = "nce1",
    status: str = Article.Status.PUBLISHED,
    kind: str = Article.Kind.LESSON,
) -> Article:
    """合成课次笔记：默认已发布且通过复核与敏感扫描。"""
    return Article.objects.create(
        title=title,
        category=Article.Category.ENGLISH,
        kind=kind,
        content_md="## 本课重点词汇\n\n合成正文",
        summary="合成摘要",
        meta={
            "book": book,
            "unit_no": unit_no if unit_no is not None else (lesson_no + 1) // 2,
            "lesson_no": lesson_no,
            "lesson_end": lesson_end if lesson_end is not None else lesson_no + 1,
            "title_en": "Synthetic title",
            "grammar_focus": "合成语法点",
        },
        status=status,
        reviewed=status == Article.Status.PUBLISHED,
        sensitive_scan_passed=status == Article.Status.PUBLISHED,
        is_public=status == Article.Status.PUBLISHED,
        desensitized=status == Article.Status.PUBLISHED,
    )


def items_of(client: Client, query: str = "") -> list[dict]:
    response = client.get(f"{URL}{query}")
    assert response.status_code == 200
    return json.loads(response.content)["items"]


def test_anonymous_can_access(client):
    assert client.get(URL).status_code == 200


def test_empty_database_returns_empty_index(client):
    payload = json.loads(client.get(URL).content)
    assert payload == {"items": [], "total": 0}


def test_published_lesson_is_listed_with_meta(client):
    make_lesson("Lesson 001&02 Synthetic", 1, unit_no=1, lesson_end=2)

    [item] = items_of(client)

    assert item["title"] == "Lesson 001&02 Synthetic"
    assert item["book"] == "nce1"
    assert item["unit_no"] == 1
    assert item["lesson_no"] == 1
    assert item["lesson_end"] == 2
    assert item["title_en"] == "Synthetic title"
    assert item["grammar_focus"] == "合成语法点"
    # 索引接口绝不返回正文
    assert "content_md" not in item


def test_draft_and_archived_are_hidden(client):
    make_lesson("草稿课", 1, status=Article.Status.DRAFT)
    make_lesson("归档课", 3, status=Article.Status.ARCHIVED)
    make_lesson("已发布课", 5)

    titles = [item["title"] for item in items_of(client)]

    assert titles == ["已发布课"]


def test_non_lesson_kind_is_excluded(client):
    make_lesson("普通文章", 1, kind=Article.Kind.ARTICLE)
    make_lesson("课程笔记", 3)

    titles = [item["title"] for item in items_of(client)]

    assert titles == ["课程笔记"]


def test_items_sorted_by_unit_no(client):
    make_lesson("第三讲", 5, unit_no=3)
    make_lesson("第一讲", 1, unit_no=1)
    make_lesson("第二讲", 3, unit_no=2)

    assert [item["unit_no"] for item in items_of(client)] == [1, 2, 3]


def test_book_filter(client):
    make_lesson("第一册课", 1, book="nce1")
    make_lesson("第二册课", 1, book="nce2")

    assert [item["book"] for item in items_of(client, "?book=nce2")] == ["nce2"]
    assert len(items_of(client)) == 2


def test_entry_without_lesson_no_is_skipped(client):
    article = make_lesson("缺课号", 1)
    article.meta = {"book": "nce1"}
    article.save()

    assert items_of(client) == []


def test_cache_control_is_public(client):
    assert client.get(URL)["Cache-Control"] == "public, max-age=60"
