"""工作台 P2：批量改类目鉴权 + 晨报自动归档（合成夹具）。"""
from __future__ import annotations

import json

import pytest
from django.contrib.auth import get_user_model
from django.test import Client

from content.models import Article
from content.services import ContentStateError, create_article, publish_article, review_article

pytestmark = pytest.mark.django_db


def make(title="合成文档", **kw):
    data = {"title": title, "category": Article.Category.NOTES, "content_md": "合成正文"}
    data.update(kw)
    return create_article(Article(**data), "tester")


def staff_client():
    user = get_user_model().objects.create_user(
        "wb-staff", password="x", is_staff=True, is_superuser=True)
    c = Client()
    c.force_login(user)
    return c


def test_bulk_anonymous_blocked():
    a = make()
    r = Client().post("/api/v1/admin/articles/bulk-archive-category",
                      data=json.dumps({"ids": [str(a.pk)], "archive_category": "sap"}),
                      content_type="application/json")
    assert r.status_code in (401, 403)
    a.refresh_from_db()
    assert a.archive_category == "other"


def test_bulk_staff_updates_and_audits():
    a, b = make("甲"), make("乙")
    r = staff_client().post("/api/v1/admin/articles/bulk-archive-category",
                            data=json.dumps({"ids": [str(a.pk), str(b.pk)],
                                             "archive_category": "sap"}),
                            content_type="application/json")
    assert r.status_code == 200 and r.json()["updated"] == 2
    a.refresh_from_db()
    assert a.archive_category == "sap"
    assert a.audit_logs.filter(action="bulk_archive_category").exists()
    # 只改组织维度：仍草稿、不公开
    assert a.status == Article.Status.DRAFT
    assert not Article.published.filter(pk=a.pk).exists()


def test_bulk_invalid_category_rejected():
    a = make()
    r = staff_client().post("/api/v1/admin/articles/bulk-archive-category",
                            data=json.dumps({"ids": [str(a.pk)], "archive_category": "nope"}),
                            content_type="application/json")
    assert r.status_code >= 400


def test_briefing_auto_reading_still_gated():
    a = make("合成晨报", source=Article.Source.BRIEFING)
    assert a.archive_category == Article.ArchiveCategory.READING
    assert a.status == Article.Status.DRAFT and a.desensitized is False
    assert not Article.published.filter(pk=a.pk).exists()
    review_article(a, "tester")
    with pytest.raises(ContentStateError, match="desensitized"):
        publish_article(a, "tester")


def test_briefing_explicit_category_kept():
    a = make("合成晨报SAP", source=Article.Source.BRIEFING,
             archive_category=Article.ArchiveCategory.SAP)
    assert a.archive_category == Article.ArchiveCategory.SAP
