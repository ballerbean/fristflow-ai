from __future__ import annotations

from pathlib import Path

from django.conf import settings
from django.http import FileResponse, Http404

from .models import Article, ArticleImage

MEDIA_DIR = settings.MEDIA_ROOT / "media"


def serve_published_media(request, path: str):
    """仅在所属文章公开时返回私有媒体。"""
    relative = Path("media") / path
    resolved = (settings.MEDIA_ROOT / relative).resolve()
    try:
        resolved.relative_to(settings.MEDIA_ROOT.resolve())
    except ValueError as exc:
        raise Http404("文件不存在。") from exc
    image = ArticleImage.objects.filter(file_path=str(relative).replace("\\", "/")).first()
    if not image or not image.article_id:
        raise Http404("文件不存在。")
    article = Article.published.filter(pk=image.article_id).first()
    if not article:
        raise Http404("文件不存在。")
    if not resolved.is_file():
        raise Http404("文件不存在。")
    return FileResponse(resolved.open("rb"), content_type=image.content_type)