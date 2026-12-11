"""图片库共用落盘：白名单 + 体积上限 + EXIF 剥离。"""

from __future__ import annotations

import io
import uuid
from pathlib import Path

from django.conf import settings
from django.http import FileResponse, Http404
from PIL import Image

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
    response = FileResponse(resolved.open("rb"), content_type=image.content_type)
    # 撤稿/归档须即时失效：直连 :8000 也不让浏览器沿用旧图。
    response["Cache-Control"] = "no-store"
    response["X-Content-Type-Options"] = "nosniff"
    return response

IMAGE_STORE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
MAX_IMAGE_BYTES = 10 * 1024 * 1024


def store_image_bytes(data: bytes, suffix: str) -> tuple[str, str]:
    """落盘一张图片并做 EXIF 剥离，返回 (文件名, content-type)。

    与单文件上传同一套规则（类型白名单 + 10MB 上限 + 去 EXIF）；
    超限或格式非法一律抛 ValueError，由调用方转成对外错误。
    """
    normalized = suffix.lower()
    if normalized not in IMAGE_STORE_SUFFIXES:
        raise ValueError("图片格式不在白名单内。")
    if len(data) > MAX_IMAGE_BYTES:
        raise ValueError("图片不能超过 10MB。")
    try:
        with Image.open(io.BytesIO(data)) as opened:
            opened.load()
            image = Image.new(opened.mode, opened.size)
            image.putdata(list(opened.getdata()))
            if opened.mode == "P":
                # putdata 搬的是调色板索引，新建的图没有色板，不补回来会整张变黑
                palette = opened.getpalette()
                if palette:
                    image.putpalette(palette)
    except Exception as exc:
        raise ValueError("图片格式不合法。") from exc

    filename = f"{uuid.uuid4().hex}{normalized}"
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    target = MEDIA_DIR / filename
    try:
        if image.mode in {"RGBA", "P"}:
            image.save(target)
        else:
            image.save(target, quality=90)
    except Exception as exc:
        raise ValueError("图片格式不合法。") from exc
    return filename, f"image/{normalized.lstrip('.')}"
