"""把 Obsidian 知识库 img 目录里的图片，批量挂到引用它们的文章上并改写引用。

背景：批量导入只带了 Markdown 正文，图片没有随批次上传，文章里仍留着
`![[xxx.png]]` 双链，线上就是一堆坏图。本命令按 **basename** 匹配知识库 img 目录，
落盘（EXIF 剥离，与单文件上传同一套逻辑）、建 ArticleImage 关联文章，
并把正文引用改写为 `/media/<文件名>`。

安全边界：
- 只改写「能在 img 目录找到同名文件」的引用；找不到的原样保留并在结尾报告；
- **不改变文章的发布状态与复核状态**（正文语义未变，只是把坏链换成可访问地址），
  但会写 Revision（改动前正文）与 AuditLog 以便追溯；
- 默认是演练模式，必须显式加 --apply 才真正落库。

用法：
    python manage.py attach_vault_images --img-dir "C:/Obsidian_知识库/img"
    python manage.py attach_vault_images --img-dir "C:/Obsidian_知识库/img" --apply
"""

from __future__ import annotations

import mimetypes
from pathlib import Path

from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management.base import BaseCommand, CommandError

from content.importing import rewrite_image_refs, scan_image_refs
from content.models import Article, ArticleImage, AuditLog, Revision


class Command(BaseCommand):
    help = "按 basename 把知识库 img 目录的图片挂到引用它们的文章上并改写引用"

    def add_arguments(self, parser) -> None:
        parser.add_argument("--img-dir", required=True, help="知识库 img 目录")
        parser.add_argument("--apply", action="store_true", help="真正执行（缺省为演练）")
        parser.add_argument("--only-published", action="store_true", help="只处理已发布文章")

    def handle(self, *args, **options) -> None:
        img_dir = Path(options["img_dir"])
        if not img_dir.is_dir():
            raise CommandError(f"img 目录不存在：{img_dir}")

        index = {path.name.lower(): path for path in img_dir.iterdir() if path.is_file()}
        apply = bool(options["apply"])
        mode = "执行" if apply else "演练"
        self.stdout.write(f"img 目录：{img_dir}（{len(index)} 个文件），模式：{mode}")

        queryset = Article.objects.filter(deleted=False)
        if options["only_published"]:
            queryset = queryset.filter(status=Article.Status.PUBLISHED)

        total_refs = 0
        attached = 0
        rewritten_articles = 0
        unmatched: list[tuple[str, str]] = []
        already = 0

        for article in queryset.order_by("-published_at"):
            refs = scan_image_refs(article.content_md)
            if not refs:
                continue
            total_refs += len(refs)

            mapping: dict[str, str] = {}
            for ref in refs:
                key = ref.name.lower()
                if key in mapping:
                    continue
                if "/media/" in ref.raw:
                    # 之前已挂载过：重跑命令时保持原样，不计入未匹配
                    already += 1
                    continue
                source = index.get(key)
                if source is None:
                    unmatched.append((article.title, ref.name))
                    continue
                if apply:
                    mapping[key] = self._attach(article, source)
                    attached += 1
                else:
                    mapping[key] = f"/media/<dry-run>/{source.name}"

            new_content = rewrite_image_refs(article.content_md, mapping)
            changed = new_content != article.content_md
            if changed:
                rewritten_articles += 1
            if apply and changed:
                self._save_content(article, new_content, len(mapping))
            self.stdout.write(
                f"  {article.title[:34]:34} 引用 {len(refs):3} → 新挂载 {len(mapping):3}"
                f"{'（已改写）' if changed else ''}"
            )

        self.stdout.write(
            self.style.SUCCESS(
                f"引用总数 {total_refs}；新挂载图片 {attached}；已挂载跳过 {already}；"
                f"改写正文 {rewritten_articles} 篇；未匹配 {len(unmatched)}"
            )
        )
        for title, name in unmatched[:30]:
            self.stdout.write(f"  未匹配：{name}（{title[:26]}）")

    def _attach(self, article: Article, source: Path) -> str:
        """落盘一张图片并与文章关联，返回公开 URL。"""
        from content.api import _store_image_file  # 复用单文件上传的校验与 EXIF 剥离

        suffix = source.suffix.lower()
        content_type = mimetypes.guess_type(source.name)[0] or "application/octet-stream"
        # SimpleUploadedFile 会带 size，单文件上传的体积校验依赖它
        upload = SimpleUploadedFile(source.name, source.read_bytes(), content_type=content_type)
        filename, stored_type = _store_image_file(upload, suffix)
        ArticleImage.objects.create(
            article=article,
            file_path=f"media/{filename}",
            content_type=stored_type,
        )
        return f"/media/{filename}"

    def _save_content(self, article: Article, new_content: str, image_count: int) -> None:
        """写入改写后的正文：留版本、记审计，但不动发布与复核状态。"""
        Revision.objects.create(article=article, content_md=article.content_md)
        article.content_md = new_content
        article.save(update_fields=["content_md", "updated_at"])
        AuditLog.objects.create(
            actor="attach_vault_images",
            action="attach_images",
            article=article,
            detail={
                "images": image_count,
                "status_preserved": article.status,
                "reviewed_preserved": article.reviewed,
            },
        )
