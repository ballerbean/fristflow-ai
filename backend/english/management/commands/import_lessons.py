from __future__ import annotations

import json
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from content.models import Article
from content.services import (
    ContentStateError,
    create_article,
    publish_article,
    review_article,
    set_article_tags,
    update_article,
)
from english.models import CourseLesson, LessonScript

# 写入 meta 的字段白名单：只允许课次定位与语法标签，避免把 JSONL 里的任意键带进真相源。
META_FIELDS = ("unit_no", "lesson_no", "lesson_end", "title_en", "grammar_focus")

# 教材站外链模板：课文与音频只外链、不复制进本站（见 english/models.py 的模型说明）。
# 新概念第一册的一讲（两课）对应教材站的一个课时页，站内课次序号 + 1 即该页号。
NCEGO_LESSON_URL = "https://www.ncego.com/lessons/{page}"


def _source_url(book: str, unit_no: object) -> str:
    """只给已知可映射的教材生成外链；其余留空，避免拼出死链。"""
    if book != "nce1":
        return ""
    try:
        unit = int(unit_no)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return ""
    return NCEGO_LESSON_URL.format(page=unit + 1)


class Command(BaseCommand):
    help = (
        "导入英语课程笔记（JSONL，一行一课）。默认落草稿；加 --publish 才走复核+发布状态机。"
    )

    def add_arguments(self, parser):
        parser.add_argument("path", type=Path, help="JSONL 文件路径，一行一个课次对象。")
        parser.add_argument(
            "--book", default="nce1", help="教材代码，写入 meta.book（默认 nce1）。"
        )
        parser.add_argument(
            "--publish",
            action="store_true",
            help=(
                "导入后自动人工复核并发布（仅用于自制学习笔记；发布仍受敏感词扫描约束）。"
                "该开关同时视为显式公开 + 已脱敏确认（is_public/desensitized），慎用。"
            ),
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="只校验不落库，打印将导入的课次清单。",
        )
        parser.add_argument(
            "--scripts",
            type=Path,
            default=None,
            help=(
                "可选：课文原文与译文 JSONL，一行一课 "
                '{"lesson_no":1,"text_en":"...","text_zh":"..."}。'
                "落库后默认仅登录可见（is_public=False）。"
            ),
        )
        parser.add_argument(
            "--publish-scripts",
            action="store_true",
            help="把 --scripts 导入的课文标为对公众可见（版权内容，慎用）。",
        )

    def handle(self, *args, **options):
        path: Path = options["path"].resolve()
        if not path.is_file():
            raise CommandError("文件不存在。")
        book: str = options["book"]
        publish: bool = options["publish"]
        dry_run: bool = options["dry_run"]

        rows = self._read_rows(path)
        if not rows:
            raise CommandError("文件里没有可导入的课次。")

        created = updated = published = 0
        for row in rows:
            title, content_md = self._require_text(row)
            meta = {"book": book, "title_en": row.get("title_en", "")}
            for field in META_FIELDS:
                if field in row:
                    meta[field] = row[field]
            tags = [str(item) for item in (row.get("tags") or [])][:8]

            if dry_run:
                self.stdout.write(f"[dry-run] {book} 第 {meta.get('lesson_no')} 课 → {title}")
                continue

            # 同一课次重复导入时走更新，而不是留下两条同课笔记。
            existing = Article.objects.filter(
                kind=Article.Kind.LESSON,
                meta__book=book,
                meta__lesson_no=meta.get("lesson_no"),
            ).first()
            if existing is not None:
                existing.title = title
                existing.summary = str(row.get("summary", ""))[:2000]
                existing.content_md = content_md
                existing.meta = meta
                existing.save()
                updated += 1
                article = existing
            else:
                article = create_article(
                    Article(
                        title=title,
                        category=Article.Category.ENGLISH,
                        kind=Article.Kind.LESSON,
                        summary=str(row.get("summary", ""))[:2000],
                        content_md=content_md,
                        meta=meta,
                    ),
                    "lesson_import",
                    tags,
                )
                created += 1

            if tags:
                set_article_tags(article, tags)

            self._sync_course_lesson(book, row, meta, article)

            if publish:
                try:
                    review_article(article, "lesson_import", reviewed=True)
                    # --publish 是操作者显式决定：自制笔记同时标记公开与脱敏确认，
                    # 经 update_article 落审计；不加 --publish 时双标记保持关闭。
                    update_article(
                        article, "lesson_import", is_public=True, desensitized=True
                    )
                    publish_article(article, "lesson_import")
                    published += 1
                except ContentStateError as exc:
                    self.stderr.write(self.style.WARNING(f"{title} 未发布：{exc}"))

        if dry_run:
            self.stdout.write(f"[dry-run] 共 {len(rows)} 课。")
            return
        self.stdout.write(
            self.style.SUCCESS(
                f"导入完成：新增 {created}，更新 {updated}，发布 {published}，共 {len(rows)} 课。"
            )
        )

        scripts_path = options.get("scripts")
        if scripts_path is not None:
            self._import_scripts(
                Path(scripts_path).resolve(),
                book=book,
                publish=bool(options.get("publish_scripts")),
            )

    def _import_scripts(self, path: Path, *, book: str, publish: bool) -> None:
        """灌课文原文与译文：按 lesson_no 关联课次笔记。

        默认 is_public=False——教材课文属版权内容，只给登录管理员对照学习。
        """
        if not path.is_file():
            raise CommandError("课文文件不存在。")
        rows = self._read_rows(path)
        saved = 0
        missing: list[int] = []
        for row in rows:
            lesson_no = row.get("lesson_no")
            if lesson_no is None:
                continue
            article = Article.objects.filter(
                kind=Article.Kind.LESSON,
                meta__book=book,
                meta__lesson_no=int(lesson_no),
            ).first()
            if article is None:
                missing.append(int(lesson_no))
                continue
            LessonScript.objects.update_or_create(
                article=article,
                defaults={
                    "text_en": str(row.get("text_en") or ""),
                    "text_zh": str(row.get("text_zh") or ""),
                    "is_public": publish,
                },
            )
            saved += 1
        self.stdout.write(
            self.style.SUCCESS(f"课文导入：{saved} 课（公开={publish}）。")
        )
        if missing:
            self.stderr.write(
                self.style.WARNING(f"这些课次还没有笔记，课文未挂上：{missing}")
            )

    def _sync_course_lesson(
        self, book: str, row: dict, meta: dict, article: Article
    ) -> None:
        """把课次挂到教材进度表上，后台即可按课记「学习中/已完成」。

        状态不写进 defaults：重复导入只更新标题与笔记关联，不动我自己记的进度。
        """
        lesson_no = meta.get("lesson_no")
        if lesson_no is None:
            return
        CourseLesson.objects.update_or_create(
            book=book,
            lesson_no=int(lesson_no),
            defaults={
                "title": str(row.get("title_zh") or "")[:200],
                "article": article,
                "source_url": _source_url(book, meta.get("unit_no")),
            },
        )

    def _read_rows(self, path: Path) -> list[dict]:
        """逐行解析；允许整体是 JSON 数组（试点文件）或 JSONL。"""
        text = path.read_text(encoding="utf-8")
        stripped = text.lstrip()
        if stripped.startswith("["):
            data = json.loads(text)
            if not isinstance(data, list):
                raise CommandError("JSON 顶层必须是数组。")
            return [item for item in data if isinstance(item, dict)]
        rows: list[dict] = []
        for line_no, line in enumerate(text.splitlines(), start=1):
            line = line.strip()
            if not line:
                continue
            try:
                item = json.loads(line)
            except json.JSONDecodeError as exc:
                raise CommandError(f"第 {line_no} 行不是合法 JSON：{exc}") from exc
            if not isinstance(item, dict):
                raise CommandError(f"第 {line_no} 行不是对象。")
            rows.append(item)
        return rows

    def _require_text(self, row: dict) -> tuple[str, str]:
        content_md = str(row.get("content_md") or "").strip()
        if not content_md:
            raise CommandError(f"第 {row.get('lesson_no')} 课缺少 content_md。")
        title = str(row.get("title") or self._compose_title(row)).strip()[:255]
        if not title:
            raise CommandError("课次缺少标题。")
        return title, content_md

    def _compose_title(self, row: dict) -> str:
        """按参考站的写法拼标题：Lesson 091&92 Poor Ian! 可怜的伊恩！"""
        lesson_no = row.get("lesson_no")
        lesson_end = row.get("lesson_end")
        if lesson_no is None:
            return ""
        head = f"Lesson {int(lesson_no):03d}"
        if lesson_end and int(lesson_end) != int(lesson_no):
            head += f"&{int(lesson_end):02d}"
        title_en = str(row.get("title_en") or "").strip()
        title_zh = str(row.get("title_zh") or "").strip()
        parts = [head, title_en, title_zh]
        return " ".join(part for part in parts if part)
