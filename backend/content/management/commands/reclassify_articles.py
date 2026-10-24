"""按「工作 / 项目 / 笔记」三问判定法重新归类已有文章。

判定规则（写死在 RULES 里，便于审计与复核）：
- **工作**：公司/客户要我做的现场记录（SAP 实施、运维、报障排查、配置变更）
- **项目**：我自主发起、有目标与周期、有产物的自建事项
- **笔记**：可复用、不绑定具体时间的知识点（配置速查、底表）

现状问题（2026-10-24 实测）：
- `project` 下 9 篇全是 SAP 工作现场记录 → 应归 `work`
  （其中标题含「速查」「物料管理」的属知识点 → 归 `notes`）
- `life` 下的错题本项目 → 应归 `project`
- `life` 下的两本书拆解 → 应归 `notes`

安全：只改 `category`，**不动发布状态与复核状态**；走 `update_article` 以便留下 ArchiveLog
与 Revision 语义一致；默认演练，必须 `--apply` 才写库。
"""

from __future__ import annotations

from django.core.management.base import BaseCommand

from content.models import Article
from content.services import ContentStateError, update_article

ACTOR = "reclassify_articles"

# (源分类, 标题关键词命中任一, 排除词命中任一, 目标分类)
RULES: tuple[tuple[str, tuple[str, ...], tuple[str, ...], str], ...] = (
    # 工作现场记录：SAP/SMR/QM 的运维、排查、方案
    ("project", ("SAP", "SMR", "QM"), ("速查", "物料管理"), "work"),
    # 纯知识点：速查类归笔记
    ("project", ("速查", "物料管理"), (), "notes"),
    # 个人自建项目（注意：标题里是「考公错题记录本」，"错题本"三个字不连续，故用「错题」）
    ("life", ("错题",), ("拆解", "舆论"), "project"),
    # 读书 / 拆解类归笔记
    ("life", ("拆解", "舆论", "七个习惯"), (), "notes"),
)


def classify(title: str, category: str) -> tuple[str, str] | None:
    """返回 (目标分类, 命中的规则说明)；无需改动时返回 None。"""
    for source, keywords, excludes, target in RULES:
        if category != source:
            continue
        if not any(word in title for word in keywords):
            continue
        if any(word in title for word in excludes):
            continue
        if target == category:
            continue
        return target, f"{source} + 命中 {keywords} → {target}"
    return None


class Command(BaseCommand):
    help = "按工作/项目/笔记三问判定法重新归类文章（默认演练）"

    def add_arguments(self, parser) -> None:
        parser.add_argument("--apply", action="store_true", help="真正写库（缺省演练）")

    def handle(self, *args, **options) -> None:
        apply = bool(options["apply"])
        self.stdout.write(f"模式：{'执行' if apply else '演练'}")

        planned: list[tuple[str, str, str, str]] = []
        for article in Article.objects.filter(deleted=False).order_by("category", "-published_at"):
            hit = classify(article.title, article.category)
            if hit is None:
                continue
            target, reason = hit
            planned.append((article.title, article.category, target, reason))

        if not planned:
            self.stdout.write(self.style.SUCCESS("没有需要改分类的文章。"))
            return

        self.stdout.write(f"计划迁移 {len(planned)} 篇：")
        for title, current, target, reason in planned:
            self.stdout.write(f"  {current:8} → {target:8} | {title[:40]} | {reason}")

        if not apply:
            self.stdout.write(self.style.WARNING("演练结束；加 --apply 才会写库。"))
            return

        changed = failed = 0
        for title, current, target, _ in planned:
            article = Article.objects.filter(title=title, category=current, deleted=False).first()
            if article is None:
                continue
            try:
                update_article(article, ACTOR, category=target)
                changed += 1
            except ContentStateError as exc:
                failed += 1
                self.stdout.write(self.style.ERROR(f"  {title[:30]} 迁移失败：{exc}"))

        self.stdout.write(self.style.SUCCESS(f"已迁移 {changed} 篇，失败 {failed} 篇。"))
        self.stdout.write("各分类当前篇数：")
        for category in Article.Category.values:
            count = Article.objects.filter(category=category, deleted=False).count()
            if count:
                self.stdout.write(f"  {category:8} {count}")
