"""选择性发布双标记（is_public / desensitized）治理测试。

口径：公开 = published + reviewed + 敏感扫描通过 + is_public + desensitized
+ 未软删除，缺一不可。2026-12-25 Gregory 拍板新建 is_public 默认开、
desensitized 默认关（草稿仍不公开）；内容变更重置
desensitized；撤回任一标记使已发布内容退回草稿。
"""

from __future__ import annotations

import importlib

import pytest
from django.apps import apps as django_apps
from django.core.exceptions import ValidationError
from django.test import Client

from content.models import Article
from content.services import (
    ContentStateError,
    create_article,
    publish_article,
    restore_article,
    review_article,
    soft_delete_article,
    update_article,
)

pytestmark = pytest.mark.django_db


def make_draft(title: str = "合成条目", **kwargs) -> Article:
    data = {
        "title": title,
        "category": Article.Category.NOTES,
        "content_md": "合成正文",
    }
    data.update(kwargs)
    return create_article(Article(**data), "tester")


def make_ready(title: str = "合成条目", **flags) -> Article:
    """复核完成、按 flags 打开双标记的草稿。"""
    article = make_draft(title)
    review_article(article, "tester")
    if flags:
        update_article(article, "tester", **flags)
    article.refresh_from_db()
    return article


def force_published(article: Article, **overrides) -> None:
    """绕过状态机直接落库（模拟历史数据/误操作），验证公开过滤兜底。"""
    values = {
        "status": Article.Status.PUBLISHED,
        "reviewed": True,
        "sensitive_scan_passed": True,
        "deleted": False,
    }
    values.update(overrides)
    Article.objects.filter(pk=article.pk).update(**values)
    article.refresh_from_db()


def test_new_article_defaults_public_intent_on_desensitized_off():
    article = make_draft()
    assert article.is_public is True  # P0 拍板默认公开意图
    assert article.status == Article.Status.DRAFT
    assert article.reviewed is False
    assert article.desensitized is False
    assert not Article.published.filter(pk=article.pk).exists()


def test_publish_blocked_without_is_public():
    article = make_ready(is_public=False, desensitized=True)
    with pytest.raises(ContentStateError, match="is_public"):
        publish_article(article, "tester")
    article.refresh_from_db()
    assert article.status == Article.Status.DRAFT


def test_publish_blocked_without_desensitized():
    article = make_ready(is_public=True)
    with pytest.raises(ContentStateError, match="desensitized"):
        publish_article(article, "tester")
    article.refresh_from_db()
    assert article.status == Article.Status.DRAFT


def test_publish_succeeds_with_both_flags_and_old_gates():
    article = make_ready(is_public=True, desensitized=True)
    publish_article(article, "tester")
    assert article.status == Article.Status.PUBLISHED
    assert Article.published.filter(pk=article.pk).exists()


def test_model_clean_rejects_published_without_flags():
    article = make_ready(is_public=True)  # 缺 desensitized
    article.status = Article.Status.PUBLISHED
    article.sensitive_scan_passed = True
    with pytest.raises(ValidationError):
        article.save()


@pytest.mark.parametrize(
    "overrides",
    [
        {"is_public": False, "desensitized": False},
        {"is_public": True, "desensitized": False},
        {"is_public": False, "desensitized": True},
    ],
)
def test_public_manager_requires_both_flags(client: Client, overrides):
    article = make_draft("双条件过滤")
    force_published(article, **overrides)
    assert not Article.published.filter(pk=article.pk).exists()
    assert client.get(f"/api/v1/public/articles/{article.slug}").status_code == 404
    listing = client.get("/api/v1/public/articles").json()
    assert article.slug not in {item["slug"] for item in listing["items"]}
    search = client.get("/api/v1/public/search", {"q": "双条件过滤"}).json()
    assert search["total"] == 0
    home = client.get("/api/v1/public/home").json()
    assert article.slug not in {item["slug"] for item in home["latest"]}


def test_content_update_resets_desensitized_but_keeps_public_intent():
    article = make_ready(is_public=True, desensitized=True)
    publish_article(article, "tester")
    updated = update_article(article, "tester", content_md="改过的合成正文")
    assert updated.status == Article.Status.DRAFT
    assert updated.reviewed is False
    assert updated.desensitized is False
    assert updated.is_public is True  # 公开意图保留，但草稿不对外可见
    assert not Article.published.filter(pk=article.pk).exists()
    # 重新复核但未重新确认脱敏，仍不能发布
    review_article(updated, "tester")
    with pytest.raises(ContentStateError, match="desensitized"):
        publish_article(updated, "tester")


@pytest.mark.parametrize("flag", ["is_public", "desensitized"])
def test_withdrawing_a_flag_unpublishes(flag):
    article = make_ready(is_public=True, desensitized=True)
    publish_article(article, "tester")
    updated = update_article(article, "tester", **{flag: False})
    assert updated.status == Article.Status.DRAFT
    assert not Article.published.filter(pk=article.pk).exists()


def test_soft_delete_and_restore_clear_both_flags():
    article = make_ready(is_public=True, desensitized=True)
    publish_article(article, "tester")
    soft_delete_article(article, "tester")
    assert article.is_public is False
    assert article.desensitized is False
    restore_article(article, "tester")
    assert article.is_public is False
    assert article.desensitized is False
    assert article.status == Article.Status.DRAFT


def test_migration_backfill_only_previously_public_rows():
    """0010 回填：旧规则下已公开的行保可见，草稿/未复核行保持双关。"""
    migration = importlib.import_module(
        "content.migrations.0010_article_public_desensitized_flags"
    )
    visible = make_draft("存量已公开")
    force_published(visible, is_public=False, desensitized=False)
    draft = make_draft("存量草稿")
    Article.objects.filter(pk=draft.pk).update(is_public=False, desensitized=False)
    unreviewed = make_draft("存量未复核")
    force_published(unreviewed, reviewed=False, is_public=False, desensitized=False)

    migration.backfill_public_flags(django_apps, None)

    visible.refresh_from_db()
    draft.refresh_from_db()
    unreviewed.refresh_from_db()
    assert visible.is_public is True
    assert visible.desensitized is True
    assert draft.is_public is False
    assert draft.desensitized is False
    assert unreviewed.is_public is False
    assert unreviewed.desensitized is False
