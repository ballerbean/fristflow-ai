"""课文原文与译文接口：可见性边界（数据一律合成）。"""

from __future__ import annotations

import json

import pytest
from django.contrib.auth import get_user_model
from django.test import Client

from content.models import Article
from english.models import LessonScript

pytestmark = pytest.mark.django_db

PRIVATE_URL = "/api/v1/me/english/lessons/{slug}/script"
PUBLIC_URL = "/api/v1/public/english/lessons/{slug}/script"


def make_lesson(slug: str = "nce1-l001", status: str = Article.Status.PUBLISHED) -> Article:
    return Article.objects.create(
        title="Lesson 001&02 Synthetic",
        slug=slug,
        category=Article.Category.ENGLISH,
        kind=Article.Kind.LESSON,
        content_md="## 本课重点词汇\n\n合成正文",
        summary="合成摘要",
        meta={"book": "nce1", "unit_no": 1, "lesson_no": 1, "lesson_end": 2},
        status=status,
        reviewed=status == Article.Status.PUBLISHED,
        sensitive_scan_passed=status == Article.Status.PUBLISHED,
        is_public=status == Article.Status.PUBLISHED,
        desensitized=status == Article.Status.PUBLISHED,
    )


def make_script(article: Article, *, is_public: bool = False) -> LessonScript:
    return LessonScript.objects.create(
        article=article,
        text_en="Good morning.\n\nHow are you?",
        text_zh="早上好。\n\n你好吗？",
        is_public=is_public,
    )


def login_staff(client: Client) -> None:
    user = get_user_model().objects.create_user(
        "scriptstaff", "script@example.com", "pw-123456", is_staff=True, is_superuser=True
    )
    client.force_login(user)


def test_private_requires_login(client):
    article = make_lesson()
    make_script(article)
    assert client.get(PRIVATE_URL.format(slug=article.slug)).status_code == 401


def test_private_rejects_non_staff(client):
    article = make_lesson()
    make_script(article)
    user = get_user_model().objects.create_user(
        "scriptuser", "user@example.com", "pw-123456"
    )
    client.force_login(user)
    assert client.get(PRIVATE_URL.format(slug=article.slug)).status_code == 403


def test_private_returns_script_for_staff(client):
    article = make_lesson()
    make_script(article)
    login_staff(client)

    payload = json.loads(client.get(PRIVATE_URL.format(slug=article.slug)).content)

    assert payload["text_en"].startswith("Good morning.")
    assert payload["text_zh"].startswith("早上好。")
    assert payload["is_public"] is False


def test_private_404_when_script_missing(client):
    article = make_lesson()
    login_staff(client)
    assert client.get(PRIVATE_URL.format(slug=article.slug)).status_code == 404


def test_private_404_when_script_empty(client):
    article = make_lesson()
    LessonScript.objects.create(article=article, text_en="  ", text_zh="")
    login_staff(client)
    assert client.get(PRIVATE_URL.format(slug=article.slug)).status_code == 404


def test_public_404_when_not_public(client):
    article = make_lesson()
    make_script(article, is_public=False)
    assert client.get(PUBLIC_URL.format(slug=article.slug)).status_code == 404


def test_public_returns_script_when_public(client):
    article = make_lesson()
    make_script(article, is_public=True)

    payload = json.loads(client.get(PUBLIC_URL.format(slug=article.slug)).content)

    assert payload["is_public"] is True
    assert "How are you?" in payload["text_en"]


def test_public_404_when_article_not_published(client):
    article = make_lesson(status=Article.Status.DRAFT)
    make_script(article, is_public=True)
    assert client.get(PUBLIC_URL.format(slug=article.slug)).status_code == 404


def test_script_survives_article_delete_as_cascade(client):
    article = make_lesson()
    make_script(article)
    article.delete()
    assert LessonScript.objects.count() == 0
