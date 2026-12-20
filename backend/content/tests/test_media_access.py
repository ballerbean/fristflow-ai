"""媒体访问：仅已发布文章可见，且不允许缓存。"""

from __future__ import annotations

from pathlib import Path

import pytest
from django.test import Client
from django.utils import timezone

from content.models import Article, ArticleImage
from content.services import create_article

pytestmark = pytest.mark.django_db


def make_article(title: str, *, published: bool = True) -> Article:
    article = Article(title=title, category=Article.Category.NOTES, content_md="正文内容")
    article = create_article(article, "tester")
    if published:
        article.reviewed = True
        article.sensitive_scan_passed = True
        article.is_public = True
        article.desensitized = True
        article.status = Article.Status.PUBLISHED
        article.published_at = timezone.now()
        article.save()
    return article


def attach_image(settings, article: Article, filename: str = "photo.png") -> str:
    """在隔离的 MEDIA_ROOT 下落一张合成图片并登记 ArticleImage。"""
    media_dir = Path(settings.MEDIA_ROOT) / "media"
    media_dir.mkdir(parents=True, exist_ok=True)
    (media_dir / filename).write_bytes(b"fake-png-bytes")
    ArticleImage.objects.create(
        article=article,
        file_path=f"media/{filename}",
        content_type="image/png",
    )
    return filename


def test_published_image_is_served_without_cache(client: Client, settings, tmp_path) -> None:
    settings.MEDIA_ROOT = tmp_path
    filename = attach_image(settings, make_article("已发布"))

    response = client.get(f"/media/{filename}")

    assert response.status_code == 200
    assert response["Content-Type"] == "image/png"
    assert response["Cache-Control"] == "no-store"
    assert response["X-Content-Type-Options"] == "nosniff"


def test_draft_image_returns_404(client: Client, settings, tmp_path) -> None:
    settings.MEDIA_ROOT = tmp_path
    filename = attach_image(settings, make_article("草稿", published=False))

    assert client.get(f"/media/{filename}").status_code == 404


def test_archived_image_returns_404(client: Client, settings, tmp_path) -> None:
    settings.MEDIA_ROOT = tmp_path
    article = make_article("归档")
    filename = attach_image(settings, article)
    article.status = Article.Status.ARCHIVED
    article.save()

    assert client.get(f"/media/{filename}").status_code == 404


def test_deleted_image_returns_404(client: Client, settings, tmp_path) -> None:
    settings.MEDIA_ROOT = tmp_path
    article = make_article("软删")
    filename = attach_image(settings, article)
    article.deleted = True
    article.save()

    assert client.get(f"/media/{filename}").status_code == 404


def test_unregistered_file_returns_404(client: Client, settings, tmp_path) -> None:
    """文件存在但没有 ArticleImage 归属，不得直接流出。"""
    settings.MEDIA_ROOT = tmp_path
    media_dir = Path(tmp_path) / "media"
    media_dir.mkdir(parents=True)
    (media_dir / "orphan.png").write_bytes(b"fake-png-bytes")

    assert client.get("/media/orphan.png").status_code == 404


def test_path_traversal_returns_404(client: Client, settings, tmp_path) -> None:
    settings.MEDIA_ROOT = tmp_path / "media-root"
    settings.MEDIA_ROOT.mkdir()
    (tmp_path / "secret.png").write_bytes(b"secret")

    assert client.get("/media/..%2Fsecret.png").status_code == 404
    assert client.get("/media/..%5Csecret.png").status_code == 404
