"""把本机图片目录（或一个 zip）同步进上传池 `media/_library`，供生产环境自动补图使用。

本机可以直接只读挂载知识库 img 目录；生产没有挂载，就把图片同步进上传池：

    python manage.py sync_image_library --src "C:/path/to/img"
    python manage.py sync_image_library --src /path/images.zip

规则：扁平化落盘（只认 basename）、同名先到先得、后缀白名单、单张 ≤10MB。
幂等：目标已存在同名文件则跳过，重复执行不产生副本。
原图按字节复制进池子，EXIF 剥离留到真正挂载给文章时（store_from_library）再做。
"""

from __future__ import annotations

import zipfile
from collections.abc import Iterator
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from content.image_library import IMAGE_LIBRARY_SUFFIXES, LIBRARY_SUBDIR, clear_index_cache
from content.media import MAX_IMAGE_BYTES

# (池内文件名, 原始体积, 字节来源：磁盘路径 或 (已打开的 zip, 条目名))
Candidate = tuple[str, int, Path | tuple[zipfile.ZipFile, str]]


class Command(BaseCommand):
    help = "把本机图片目录或 zip 同步进上传池 media/_library"

    def add_arguments(self, parser) -> None:
        parser.add_argument("--src", required=True, help="图片目录或 zip 文件")

    def handle(self, *args, **options) -> None:
        source = Path(options["src"])
        if not source.exists():
            raise CommandError(f"来源不存在：{source}")

        target_dir = Path(settings.MEDIA_ROOT) / LIBRARY_SUBDIR
        target_dir.mkdir(parents=True, exist_ok=True)

        if source.suffix.lower() == ".zip":
            with zipfile.ZipFile(source) as archive:
                copied, skipped, rejected = self._sync(self._from_zip(archive), target_dir)
        else:
            copied, skipped, rejected = self._sync(self._from_dir(source), target_dir)

        clear_index_cache()
        self.stdout.write(
            self.style.SUCCESS(
                f"上传池 {target_dir}：复制 {copied} 张、跳过 {skipped} 张（同名）、"
                f"拒绝 {rejected} 张（类型/体积）"
            )
        )

    def _sync(self, candidates: Iterator[Candidate], target_dir: Path) -> tuple[int, int, int]:
        """逐个落盘，返回 (复制, 跳过, 拒绝) 计数；池内 basename 大小写不敏感唯一。"""
        taken = {path.name.lower() for path in target_dir.iterdir()}
        copied = skipped = rejected = 0
        for name, size, origin in candidates:
            if Path(name).suffix.lower() not in IMAGE_LIBRARY_SUFFIXES:
                rejected += 1
                self.stdout.write(f"  拒绝：{name}（类型不在白名单）")
                continue
            if size > MAX_IMAGE_BYTES:
                rejected += 1
                self.stdout.write(f"  拒绝：{name}（超过 10MB）")
                continue
            if name.lower() in taken:
                skipped += 1
                self.stdout.write(f"  跳过：{name}（同名已存在）")
                continue
            (target_dir / name).write_bytes(self._bytes_from(origin))
            taken.add(name.lower())
            copied += 1
        return copied, skipped, rejected

    @staticmethod
    def _bytes_from(origin: Path | tuple[zipfile.ZipFile, str]) -> bytes:
        if isinstance(origin, Path):
            return origin.read_bytes()
        archive, member = origin
        return archive.read(member)

    def _from_dir(self, source: Path) -> Iterator[Candidate]:
        """递归收集目录里的图片（扁平化：只按 basename，同名先到先得）。"""
        seen: set[str] = set()
        paths = sorted(source.rglob("*")) if source.is_dir() else [source]
        for path in paths:
            if not path.is_file() or path.name.startswith(".") or path.name.lower() in seen:
                continue
            seen.add(path.name.lower())
            yield path.name, path.stat().st_size, path

    def _from_zip(self, archive: zipfile.ZipFile) -> Iterator[Candidate]:
        """收集 zip 内的图片；条目路径只取 basename（含子目录），同名先到先得。"""
        seen: set[str] = set()
        for info in sorted(archive.infolist(), key=lambda item: item.filename):
            name = Path(info.filename.replace("\\", "/").strip("/")).name
            if info.is_dir() or name.startswith(".") or not name or name.lower() in seen:
                continue
            seen.add(name.lower())
            yield name, info.file_size, (archive, info.filename)
