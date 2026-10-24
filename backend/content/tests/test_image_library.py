from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pytest
from django.core.management import call_command
from PIL import Image

from content.image_library import (
    build_index,
    clear_index_cache,
    find_image,
    library_dirs,
    store_from_library,
)
from content.media import MEDIA_DIR, store_image_bytes
from content.models import Article, ArticleImage

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def _fresh_index_cache():
    """每个用例都从空缓存开始，避免目录索引在用例间串味。"""
    clear_index_cache()
    yield
    clear_index_cache()


def write_image(directory: Path, name: str, *, color=(10, 20, 30)) -> Path:
    """在 directory 里生成一张 4x4 的合成图片并返回路径。"""
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / name
    buffer = io.BytesIO()
    Image.new("RGB", (4, 4), color).save(buffer, format="PNG")
    target.write_bytes(buffer.getvalue())
    return target


def make_article(title: str) -> Article:
    return Article.objects.create(
        title=title, category=Article.Category.NOTES, content_md="正文内容"
    )


def sync(src: Path) -> str:
    buffer = io.StringIO()
    call_command("sync_image_library", "--src", str(src), stdout=buffer)
    return buffer.getvalue()


def test_build_index_matches_basename_case_insensitively(tmp_path):
    library = tmp_path / "vault"
    write_image(library, "Photo.PNG")
    write_image(library, "diagram.webp")
    (library / "notes.md").write_text("非图片", encoding="utf-8")

    index = build_index([library])

    assert set(index) == {"photo.png", "diagram.webp"}
    assert find_image("sub/../PHOTO.png", index=index) == library / "Photo.PNG"
    assert find_image("missing.png", index=index) is None


def test_library_dirs_returns_only_existing(tmp_path, settings):
    mounted = tmp_path / "vault"
    mounted.mkdir()
    settings.IMAGE_LIBRARY_DIRS = [str(mounted), str(tmp_path / "not_here")]
    settings.MEDIA_ROOT = tmp_path / "media-root"

    assert library_dirs() == [mounted]

    (settings.MEDIA_ROOT / "_library").mkdir(parents=True)
    assert library_dirs() == [mounted, settings.MEDIA_ROOT / "_library"]


def test_store_from_library_lands_file_and_row(tmp_path):
    article = make_article("图片库挂载")
    source = write_image(tmp_path, "shot.png")

    url = store_from_library(article, source)

    filename = url.removeprefix("/media/")
    assert url == f"/media/{filename}"
    assert (MEDIA_DIR / filename).is_file()
    row = ArticleImage.objects.get(article=article)
    assert row.file_path == f"media/{filename}"
    assert row.content_type == "image/png"


def test_store_from_library_gives_each_article_its_own_copy(tmp_path):
    source = write_image(tmp_path, "shared.png")

    first = store_from_library(make_article("甲"), source)
    second = store_from_library(make_article("乙"), source)

    assert first != second


def test_store_image_bytes_rejects_bad_suffix_and_oversize():
    with pytest.raises(ValueError):
        store_image_bytes(b"not an image", ".tiff")
    with pytest.raises(ValueError):
        store_image_bytes(b"x" * (10 * 1024 * 1024 + 1), ".png")
    with pytest.raises(ValueError):
        store_image_bytes(b"not an image", ".png")


def test_store_image_bytes_keeps_palette_colors_and_drops_exif():
    """P 模式（GIF/索引 PNG）重建必须补回调色板，否则整张变黑；EXIF 一律剥离。"""
    indexed = Image.new("P", (4, 4))
    indexed.putpalette([i * 3 % 256 for i in range(256 * 3)])
    for x in range(4):
        for y in range(4):
            indexed.putpixel((x, y), (x + y) % 4 + 1)
    buffer = io.BytesIO()
    indexed.save(buffer, format="PNG")
    expected = indexed.convert("RGB").getpixel((3, 3))

    filename, content_type = store_image_bytes(buffer.getvalue(), ".png")
    with Image.open(MEDIA_DIR / filename) as stored:
        assert stored.mode == "P"
        assert stored.convert("RGB").getpixel((3, 3)) == expected
        assert content_type == "image/png"

    photo = Image.new("RGB", (4, 4), (200, 100, 50))
    exif = photo.getexif()
    exif[271] = "合成相机"
    buffer = io.BytesIO()
    photo.save(buffer, format="JPEG", exif=exif.tobytes())

    filename, content_type = store_image_bytes(buffer.getvalue(), ".jpg")
    with Image.open(MEDIA_DIR / filename) as stored:
        assert dict(stored.getexif()) == {}
        assert content_type == "image/jpg"


def test_sync_image_library_copies_skips_and_rejects(tmp_path, settings):
    settings.MEDIA_ROOT = tmp_path / "media-root"
    source_dir = tmp_path / "vault"
    write_image(source_dir, "a.png")
    write_image(source_dir / "nested", "b.png")
    (source_dir / "notes.txt").write_text("不是图片", encoding="utf-8")
    clear_index_cache()

    out = sync(source_dir)
    pool = settings.MEDIA_ROOT / "_library"
    assert {path.name for path in pool.iterdir()} == {"a.png", "b.png"}
    assert "复制 2 张、跳过 0 张（同名）、拒绝 1 张（类型/体积）" in out

    # 幂等：再跑一次不产生副本
    out = sync(source_dir)
    assert {path.name for path in pool.iterdir()} == {"a.png", "b.png"}
    assert "复制 0 张、跳过 2 张（同名）、拒绝 1 张（类型/体积）" in out


def test_sync_image_library_accepts_zip_with_subdirs(tmp_path, settings):
    settings.MEDIA_ROOT = tmp_path / "zip-root"
    archive = tmp_path / "images.zip"
    buffer = io.BytesIO()
    Image.new("RGB", (4, 4), (1, 2, 3)).save(buffer, format="PNG")
    with zipfile.ZipFile(archive, "w") as writer:
        writer.writestr("nested/deep.png", buffer.getvalue())
        writer.writestr("readme.md", "不是图片")

    out = sync(archive)

    pool = settings.MEDIA_ROOT / "_library"
    assert [path.name for path in pool.iterdir()] == ["deep.png"]
    assert "复制 1 张、跳过 0 张（同名）、拒绝 1 张（类型/体积）" in out
