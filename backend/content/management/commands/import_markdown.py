from __future__ import annotations

from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from content.api import parse_front_matter
from content.models import Article
from content.services import ContentStateError, create_article


class Command(BaseCommand):
    help = "从本地 Markdown 文件导入文章（私有内容扫描不通过时拒绝落库）。"

    def add_arguments(self, parser):
        parser.add_argument("path", type=Path)
        parser.add_argument("--category", default="notes", choices=Article.Category.values)

    def handle(self, *args, **options):
        path: Path = options["path"].resolve()
        if not path.is_file():
            raise CommandError("文件不存在。")
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError as exc:
            raise CommandError("Markdown 必须是 UTF-8 编码。") from exc
        front_matter, content = parse_front_matter(text)
        category = str(front_matter.get("category") or options["category"])
        if category not in Article.Category.values:
            raise CommandError("front matter 中的 category 不合法。")
        # 晨报等自动归档：front matter 可带 source / archive_category，
        # 不合法直接拒绝，避免静默落成手动/其他类目。仍为草稿，不绕发布闸。
        source = str(front_matter.get("source") or Article.Source.MANUAL)
        if source not in Article.Source.values:
            raise CommandError("front matter 中的 source 不合法。")
        archive_category = str(
            front_matter.get("archive_category") or Article.ArchiveCategory.OTHER
        )
        if archive_category not in Article.ArchiveCategory.values:
            raise CommandError("front matter 中的 archive_category 不合法。")
        try:
            article = create_article(
                Article(
                    title=str(front_matter.get("title") or path.stem)[:255],
                    category=category,
                    archive_category=archive_category,
                    source=source,
                    summary=str(front_matter.get("summary") or "")[:2000],
                    content_md=content,
                ),
                "import_command",
                [str(item) for item in (front_matter.get("tags") or [])],
            )
        except ContentStateError as exc:
            raise CommandError(str(exc)) from exc
        self.stdout.write(self.style.SUCCESS(f"已导入 {article.title}（{article.slug}）。"))