"""Z01 公开教材进度接口：聚合、最近完成、唯一约束与匿名可访问性测试（数据一律合成）。"""

from __future__ import annotations

import datetime as dt
import json

import pytest
from django.db import IntegrityError, transaction
from django.test import Client

from content.models import Article
from english.models import COURSE_TOTALS, CourseBook, CourseLesson

pytestmark = pytest.mark.django_db

URL = "/api/v1/public/english/courses"


def make_published_article(title: str) -> Article:
    """已发布笔记：公开接口只在这种状态下给出 slug。"""
    return Article.objects.create(
        title=title,
        category=Article.Category.ENGLISH,
        content_md="合成正文内容",
        summary="合成摘要",
        status=Article.Status.PUBLISHED,
        reviewed=True,
        sensitive_scan_passed=True,
        is_public=True,
        desensitized=True,
    )


def payload_of(client: Client) -> dict:
    response = client.get(URL)
    assert response.status_code == 200
    return json.loads(response.content)


def books_of(client: Client) -> list[dict]:
    return payload_of(client)["books"]


def test_anonymous_can_access(client):
    assert client.get(URL).status_code == 200


def test_empty_database_returns_all_books_with_zero_progress(client):
    books = books_of(client)

    assert [item["book"] for item in books] == list(COURSE_TOTALS)
    assert [item["label"] for item in books] == [label for _, label in CourseBook.choices]
    for item in books:
        assert item["total"] == COURSE_TOTALS[item["book"]]
        assert item["done"] == 0
        assert item["learning"] == 0
        assert item["recent"] == []


def test_progress_counts_and_recent_order(client):
    for lesson_no, day in ((1, 5), (2, 12), (3, 20), (4, 27)):
        CourseLesson.objects.create(
            book="nce2",
            lesson_no=lesson_no,
            title=f"合成主题{lesson_no}",
            status=CourseLesson.Status.DONE,
            finished_at=dt.date(2026, 10, day),
        )
    CourseLesson.objects.create(
        book="nce2", lesson_no=5, status=CourseLesson.Status.LEARNING
    )

    nce2 = next(item for item in books_of(client) if item["book"] == "nce2")

    assert (nce2["done"], nce2["learning"], nce2["total"]) == (4, 1, 96)
    # 最多 3 条，按完成日期倒序
    assert [entry["finished_at"] for entry in nce2["recent"]] == [
        "2026-10-27",
        "2026-10-20",
        "2026-10-12",
    ]
    assert [entry["lesson_no"] for entry in nce2["recent"]] == [4, 3, 2]


def test_recent_excludes_unfinished_and_learning(client):
    CourseLesson.objects.create(
        book="nce1",
        lesson_no=1,
        status=CourseLesson.Status.DONE,
        finished_at=None,
    )
    CourseLesson.objects.create(book="nce1", lesson_no=2, status=CourseLesson.Status.LEARNING)

    nce1 = next(item for item in books_of(client) if item["book"] == "nce1")

    assert (nce1["done"], nce1["learning"], nce1["recent"]) == (1, 1, [])


def test_article_slug_only_when_linked(client):
    article = make_published_article("合成笔记")
    CourseLesson.objects.create(
        book="nce3",
        lesson_no=1,
        title="有关联",
        status=CourseLesson.Status.DONE,
        finished_at=dt.date(2026, 10, 3),
        article=article,
    )
    CourseLesson.objects.create(
        book="nce3",
        lesson_no=2,
        title="无关联",
        status=CourseLesson.Status.DONE,
        finished_at=dt.date(2026, 10, 4),
    )

    recent = next(item for item in books_of(client) if item["book"] == "nce3")["recent"]

    assert {entry["lesson_no"]: entry["article_slug"] for entry in recent} == {
        2: None,
        1: article.slug,
    }


def test_draft_article_never_leaks_slug(client):
    draft = Article.objects.create(
        title="合成草稿", category=Article.Category.ENGLISH, content_md="合成正文内容"
    )
    CourseLesson.objects.create(
        book="nce4",
        lesson_no=1,
        status=CourseLesson.Status.DONE,
        finished_at=dt.date(2026, 10, 5),
        article=draft,
    )

    nce4 = next(item for item in books_of(client) if item["book"] == "nce4")

    assert nce4["done"] == 1
    assert nce4["recent"][0]["article_slug"] is None


def test_response_does_not_contain_article_body(client):
    CourseLesson.objects.create(
        book="nce2",
        lesson_no=1,
        title="合成主题",
        status=CourseLesson.Status.DONE,
        finished_at=dt.date(2026, 10, 1),
        article=make_published_article("合成笔记"),
        source_url="https://www.ncego.com/books/nce2",
    )

    body = json.loads(client.get(URL).content)

    assert set(body) == {"books"}
    assert set(body["books"][1]) == {"book", "label", "total", "done", "learning", "recent"}
    assert set(body["books"][1]["recent"][0]) == {
        "lesson_no",
        "title",
        "finished_at",
        "article_slug",
    }


def test_book_lesson_no_is_unique():
    CourseLesson.objects.create(book="nce1", lesson_no=1)
    with pytest.raises(IntegrityError), transaction.atomic():
        CourseLesson.objects.create(book="nce1", lesson_no=1)
    # 不同教材的同课号不受约束影响
    assert CourseLesson.objects.create(book="nce2", lesson_no=1).pk is not None


def test_cache_control_is_no_store(client):
    assert client.get(URL)["Cache-Control"] == "no-store"
