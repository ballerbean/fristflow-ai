"""图片库：导入时文章引用了图片但同批没带，就按 basename 从库里自动补齐。

两个位置（按顺序查找，同名先到先得）：
1. `settings.IMAGE_LIBRARY_DIRS` —— 只读挂载目录（容器内 `/vault-img`），只读不改；
2. `MEDIA_ROOT/_library` —— 上传池，生产用 `sync_image_library` 命令灌入。

目录清单按 mtime 惰性缓存，避免每篇文章都扫一遍全目录。
"""

from __future__ import annotations

from pathlib import Path

from django.conf import settings

from .media import IMAGE_STORE_SUFFIXES, store_image_bytes
from .models import Article, ArticleImage

LIBRARY_SUBDIR = "_library"
# 与落盘白名单同源（media.py 是下层，不能反向 import），避免两处各写一份而漂移
IMAGE_LIBRARY_SUFFIXES = IMAGE_STORE_SUFFIXES

# str(目录) -> (目录 mtime, 该目录的 basename 索引)
_DIR_CACHE: dict[str, tuple[float, dict[str, Path]]] = {}


def library_dirs() -> list[Path]:
    """图片库位置 = 挂载目录（来自配置）+ media/_library（上传池），只返回真实存在的目录。"""
    candidates = [Path(item) for item in settings.IMAGE_LIBRARY_DIRS]
    candidates.append(Path(settings.MEDIA_ROOT) / LIBRARY_SUBDIR)

    dirs: list[Path] = []
    for candidate in candidates:
        if candidate not in dirs and candidate.is_dir():
            dirs.append(candidate)
    return dirs


def _listing(directory: Path) -> dict[str, Path]:
    """单目录的 basename 索引；目录 mtime 未变则复用缓存。"""
    try:
        mtime = directory.stat().st_mtime
    except OSError:
        return {}
    cached = _DIR_CACHE.get(str(directory))
    if cached is not None and cached[0] == mtime:
        return cached[1]

    listing: dict[str, Path] = {}
    for path in sorted(directory.iterdir()):
        if not path.is_file() or path.suffix.lower() not in IMAGE_LIBRARY_SUFFIXES:
            continue
        listing.setdefault(path.name.lower(), path)
    _DIR_CACHE[str(directory)] = (mtime, listing)
    return listing


def build_index(dirs: list[Path] | None = None) -> dict[str, Path]:
    """basename.lower() -> 文件路径索引；同名时先到先得（按 library_dirs 顺序）。"""
    index: dict[str, Path] = {}
    for directory in library_dirs() if dirs is None else dirs:
        for name, path in _listing(directory).items():
            index.setdefault(name, path)
    return index


def find_image(name: str, index: dict[str, Path] | None = None) -> Path | None:
    """按 basename 找图（大小写不敏感）；未命中返回 None。"""
    resolved = build_index() if index is None else index
    return resolved.get(Path(name).name.lower())


def clear_index_cache() -> None:
    """丢弃缓存：同步命令写完上传池后调用，让后续导入立刻看到新图。"""
    _DIR_CACHE.clear()


def store_from_library(article: Article, source: Path) -> str:
    """把库里的一张图复制进 media 并与文章关联，返回公开 URL `/media/<file>`。

    一篇文章对应一份物理副本：媒体路由按 file_path 找首个匹配再校验所属文章是否发布，
    共用文件会让未发布文章的图连带 404，故每次调用都落一个新文件。
    """
    filename, content_type = store_image_bytes(source.read_bytes(), source.suffix)
    ArticleImage.objects.create(
        article=article,
        file_path=f"media/{filename}",
        content_type=content_type,
    )
    return f"/media/{filename}"
