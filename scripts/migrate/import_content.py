"""存量内容迁移：src/content/<collection>/*.md → D1 articles + article_tags。

设计依据
    docs/后端重构-D1架构-v2.md §4（Schema）、§6.5 迁移表 M0 行；
    src/content/README.md「与 Obsidian 主库的字段映射」。

与 promote.py 的分工（为什么这里不做 H1/摘要提取）
    本模块的输入是**站点格式**的 Markdown——六字段 frontmatter 早已就位，
    不是 vault 格式。promote.py 的 H1→title、正文→summary 提取是 vault→站点
    那一跳的活；这里再抄一份就是第二套映射，必然漂移。故只做「字段搬运」：
    frontmatter 六字段 → articles 列，一一对应，不重写、不推断、不补默认摘要。

威胁定位（重要，别误读本模块的职责）
    迁移是**存量搬运，不是发布闸**。`publish: false` 的条目会被原样搬进 D1
    （publish=0），本模块不跑 policy.decide、不跑 scanner。这是有意的：
      - policy 闸的落点在 M1 的写入路径（§3.2 防线①：导入/远程编辑/发布三类
        写路径服务端每次重跑）。迁移搬的是**已经在 git 里**的内容，闸在它前面
        已经过了（或本就不该过）。
      - 「搬进来的私有行会不会漏出去」由构建期查询收敛 + 单测 + CI canary 保证
        （TM-014），不在本模块职责内。scripts/snapshot/export.py 只读
        `publish=1 AND draft=0`，就是那条防线的第一个落点。
    若将来要在迁移前加闸，加在 run_import 之前当一道独立门，不要塞进这里。

source 列为什么恒为 NULL
    这些文件是历史手迁/示例文件，没有 vault 来源路径；远程新建的文章同样没有。
    §4 定 source 为空 = 未知来源 = deny-by-default 的处理对象，M1 的写入路径
    遇到 NULL source 会要求一次人工放行。本模块**不预设任何值**——猜一个
    「看起来像来源」的字符串，比留空危险得多。

幂等（重跑不产生第二份数据）
    articles     INSERT OR REPLACE：同 slug 重跑覆盖，行数不变。
    article_tags 先删后插：INSERT OR REPLACE 只能加/改，删不掉已从 md 里去掉的
                  标签，而那会让标签页留下指向不存在内容的死标签。
    created_at   重跑沿用原值（「这篇文章第一次进来是什么时候」是事实，不该变）。
    updated_at   内容一字未变时沿用原值；变了才推到现在。因此第二次运行产出的行
                  与第一次**逐列相同**，测试就是按这个强度断言的。

slug 撞车
    articles.id = slug 且全局唯一（§4 定稿，不是 (collection, slug) 复合键）。
    两个集合同名文件会被主键静默覆盖成一行，故在生成 SQL 前显式报错拦下。
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

# 允许作为脚本直接运行（python scripts/migrate/import_content.py），也可被测试 import。
sys.path.insert(0, str(Path(__file__).parent))

import content_row  # noqa: E402
from d1_exec import (  # noqa: E402
    DEFAULT_SCHEMA_PATH,
    Executor,
    ExecutorError,
    SqliteExecutor,
    WranglerExecutor,
    apply_schema,
    sql_literal,
)

# 站点仓库内的内容根（默认值；测试与 --content-root 注入其它目录）。
REPO_ROOT = Path(__file__).resolve().parents[2]
CONTENT_ROOT = REPO_ROOT / "src" / "content"

# --reset 清空的五张表（§4 全部五张，含 M0 不写数据的 revisions/audit/queue_items）：
# 一次「从头再来」必须是真的一干二净，留着三张表里的上次残留只会让下一次演练
# 拿到一份看起来对、其实混着旧数据的库。
TABLES = ("articles", "article_tags", "revisions", "audit", "queue_items")

# 退出码：0 成功；1 用法/解析/执行错误。
EXIT_OK = 0
EXIT_ERROR = 1

# 条目状态：新增 / 内容有变（覆盖）/ 一字未变（重跑）。
STATUS_ADDED = "added"
STATUS_UPDATED = "updated"
STATUS_UNCHANGED = "unchanged"

# 参与「内容是否变化」比较的列。时间戳列**不在内**——它们是变化的结果，不是原因。
CONTENT_COLUMNS = (
    "collection",
    "title",
    "date",
    "type",
    "summary",
    "body",
    "publish",
    "draft",
    "cover_key",
    "source",
)


class MigrationError(Exception):
    """迁移前置条件不满足（frontmatter 非法、slug 撞车、目标库不可用等）。"""


@dataclass
class ArticleReport:
    """单篇的处理结果。只含元数据，**绝不含正文**（日志不可撤回）。"""

    slug: str
    collection: str
    path: str          # 相对 content_root 的源路径
    status: str        # added / updated / unchanged
    publish: int       # 0/1
    draft: int         # 0/1
    tags: int          # 标签条数
    cover_key: str | None


@dataclass
class ImportReport:
    """整次迁移的结果摘要（即 stdout 那份 JSON 的内容）。"""

    mode: str                              # sqlite / wrangler-local / wrangler-remote
    reset: bool
    articles: list[ArticleReport] = field(default_factory=list)
    source_note: str = (
        "source 列恒为 NULL：这些是历史手迁/示例文件，无 vault 来源路径；"
        "NULL = 未知来源，M1 写入路径按 deny-by-default 处理。"
    )

    @property
    def added(self) -> int:
        return sum(1 for item in self.articles if item.status == STATUS_ADDED)

    @property
    def updated(self) -> int:
        return sum(1 for item in self.articles if item.status == STATUS_UPDATED)

    @property
    def unchanged(self) -> int:
        return sum(1 for item in self.articles if item.status == STATUS_UNCHANGED)

    @property
    def private(self) -> int:
        """被迁入但 publish=0 的篇数（存量搬运不过 policy 闸，故可能非零）。"""
        return sum(1 for item in self.articles if not item.publish)

    def to_json(self) -> str:
        payload: dict[str, Any] = {
            "mode": self.mode,
            "reset": self.reset,
            "added": self.added,
            "updated": self.updated,
            "unchanged": self.unchanged,
            "private_publish_zero": self.private,
            "articles": [
                {
                    "slug": item.slug,
                    "collection": item.collection,
                    "path": item.path,
                    "status": item.status,
                    "publish": item.publish,
                    "draft": item.draft,
                    "tags": item.tags,
                    "cover_key": item.cover_key,
                }
                for item in self.articles
            ],
            "note": self.source_note,
        }
        return json.dumps(payload, ensure_ascii=False, indent=2)


# =========================================================================
# 主流程
# =========================================================================


def run_import(
    content_root: str | Path,
    executor: Executor,
    *,
    reset: bool = False,
    apply_schema_first: bool = False,
    schema_path: Path = DEFAULT_SCHEMA_PATH,
    now: str | None = None,
    mode: str = "unknown",
) -> ImportReport:
    """执行一次迁移，返回报告。

    content_root:        src/content 根（测试注入 tmp_path，绝不默认指向仓库）。
    executor:            SQL 出口（测试用 SqliteExecutor 直连临时文件库）。
    reset:               True 时先清空五张表再导入。
    apply_schema_first:  True 时先应用 0001_init.sql（--sqlite 本地演练用；
                         wrangler 出口不调，线上 schema 由 d1 migrations apply 管）。
    now:                 时间戳（测试注入固定值以断言幂等）；缺省取当前 UTC。
    mode:                报告里的出口标识。
    """
    root = Path(content_root)
    if not root.is_dir():
        raise MigrationError(f"内容根目录不存在：{root}")

    if apply_schema_first:
        apply_schema(executor, schema_path)

    stamp = now or utc_now()
    articles = _read_articles(root, stamp)

    existing: dict[str, dict[str, Any]] = {}
    if not reset:
        existing = {str(row["id"]): row for row in executor.execute("SELECT * FROM articles")}

    statements: list[str] = []
    if reset:
        statements.extend(f"DELETE FROM {table};" for table in TABLES)

    report = ImportReport(mode=mode, reset=reset)
    for article in articles:
        previous = existing.get(article.row.id)
        final = _resolve_timestamps(article, previous, stamp)
        status = _status_of(previous, final)
        statements.extend(_article_statements(final, article.tags))
        report.articles.append(
            ArticleReport(
                slug=final.row.id,
                collection=final.row.collection,
                path=_relative(final),
                status=status,
                publish=final.row.publish,
                draft=final.row.draft,
                tags=len(article.tags),
                cover_key=final.row.cover_key,
            )
        )

    if statements:
        executor.run_script("\n".join(statements))
    return report


def utc_now() -> str:
    """当前 UTC 时间，ISO-8601 秒级 + Z（可字典序排序，SQLite 里比较也直观）。"""
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _read_articles(content_root: Path, now: str) -> list[content_row.Article]:
    """读四个集合目录的全部 md，解析为 Article；slug 撞车或解析失败即中止。

    全部解析完才返回（两阶段的第一阶段）：任一篇坏掉都不要写任何字节，
    与 promote.py「命中即整体中止」同一取向。
    """
    articles: list[content_row.Article] = []
    claimed: dict[str, Path] = {}
    for collection, path in content_row.iter_markdown_paths(content_root):
        slug = path.stem
        if slug in claimed:
            raise MigrationError(
                f"slug 撞车：{slug!r} 同时出现在 {claimed[slug].name} 与 "
                f"{collection}/{path.name}。articles.id 全局唯一（§4 定稿），"
                f"后写者会静默覆盖先写者，故拒绝迁移——请改其中一个文件名。"
            )
        claimed[slug] = path
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as exc:
            raise MigrationError(f"无法读取 {collection}/{path.name}：{exc}") from exc
        try:
            articles.append(
                content_row.parse_markdown(
                    content_row.normalize_newlines(text),
                    slug=slug,
                    collection=collection,
                    now=now,
                )
            )
        except content_row.ContentError as exc:
            raise MigrationError(f"{collection}/{path.name}：{exc}") from exc
    if not articles:
        raise MigrationError(f"{content_root} 下四个集合目录都没有 .md，无可迁移内容")
    return articles


def _resolve_timestamps(
    article: content_row.Article,
    previous: dict[str, Any] | None,
    now: str,
) -> content_row.Article:
    """按幂等规则定 created_at / updated_at。"""
    if previous is None:
        return article
    created = str(previous.get("created_at") or now)
    if _content_changed(previous, article):
        return content_row.with_timestamps(article, created_at=created, updated_at=now)
    return content_row.with_timestamps(
        article, created_at=created, updated_at=str(previous.get("updated_at") or now)
    )


def _content_changed(previous: dict[str, Any], article: content_row.Article) -> bool:
    """既有行与新解析结果是否不同（时间戳列不参与比较）。"""
    row = article.row
    return any(previous.get(column) != getattr(row, column) for column in CONTENT_COLUMNS)


def _status_of(previous: dict[str, Any] | None, final: content_row.Article) -> str:
    if previous is None:
        return STATUS_ADDED
    return STATUS_UNCHANGED if not _content_changed(previous, final) else STATUS_UPDATED


def _article_statements(article: content_row.Article, tags: Sequence[str]) -> list[str]:
    """生成一篇的 SQL：articles 覆盖写 + article_tags 先删后插。"""
    row = article.row
    columns = (
        "id",
        "collection",
        "title",
        "date",
        "type",
        "summary",
        "body",
        "publish",
        "draft",
        "cover_key",
        "source",
        "created_at",
        "updated_at",
    )
    values = (
        row.id,
        row.collection,
        row.title,
        row.date,
        row.type,
        row.summary,
        row.body,
        row.publish,
        row.draft,
        row.cover_key,
        row.source,
        row.created_at,
        row.updated_at,
    )
    statements = [
        "INSERT OR REPLACE INTO articles ({}) VALUES ({});".format(
            ", ".join(columns), ", ".join(sql_literal(value) for value in values)
        ),
        f"DELETE FROM article_tags WHERE article_id = {sql_literal(row.id)};",
    ]
    statements.extend(
        f"INSERT OR REPLACE INTO article_tags (article_id, tag) "
        f"VALUES ({sql_literal(row.id)}, {sql_literal(tag)});"
        for tag in tags
    )
    return statements


def _relative(article: content_row.Article) -> str:
    return f"{article.row.collection}/{article.row.id}.md"


# =========================================================================
# CLI
# =========================================================================


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="import_content.py",
        description=(
            "存量内容迁移：src/content/<collection>/*.md → D1 articles + article_tags。"
            "默认 upsert（幂等）；--reset 先清空五张表。本地演练与测试用 --sqlite 直连，"
            "绝不连真实库。"
        ),
    )
    parser.add_argument(
        "--content-root",
        default=str(CONTENT_ROOT),
        help=f"src/content 根目录（默认 {CONTENT_ROOT}）",
    )
    parser.add_argument(
        "--database",
        default="DB",
        help="wrangler d1 execute 的库名或 binding（默认 DB，即 wrangler.toml 的 binding 名）",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--local",
        action="store_true",
        help="打 wrangler 本地 D1（wrangler d1 execute --local）",
    )
    mode.add_argument(
        "--remote",
        action="store_true",
        help="打 Cloudflare 远程 D1（wrangler d1 execute --remote，默认）",
    )
    parser.add_argument(
        "--sqlite",
        metavar="PATH",
        help=(
            "本地演练/测试专用：用标准库 sqlite3 直连该文件库并自动应用 0001_init.sql，"
            "完全绕过 wrangler。与 --local/--remote 互斥。"
        ),
    )
    parser.add_argument(
        "--reset",
        action="store_true",
        help="导入前清空五张表（articles/article_tags/revisions/audit/queue_items）",
    )
    parser.add_argument(
        "--schema",
        default=str(DEFAULT_SCHEMA_PATH),
        help="schema 文件路径（仅 --sqlite 模式会应用它）",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI 入口。返回退出码：0 成功；1 用法/解析/执行错误。"""
    args = _build_parser().parse_args(argv)

    if args.sqlite and (args.local or args.remote):
        print(
            "用法错误：--sqlite 与 --local/--remote 互斥（一个绕开 wrangler，一个走 wrangler）",
            file=sys.stderr,
        )
        return EXIT_ERROR

    executor: Executor
    if args.sqlite:
        executor = SqliteExecutor(args.sqlite)
        mode = "sqlite"
    else:
        executor = WranglerExecutor(database=args.database, local=args.local)
        mode = executor.label

    try:
        report = run_import(
            args.content_root,
            executor,
            reset=args.reset,
            apply_schema_first=bool(args.sqlite),
            schema_path=Path(args.schema),
            mode=mode,
        )
    except (MigrationError, ExecutorError) as exc:
        print(f"迁移失败：{exc}", file=sys.stderr)
        return EXIT_ERROR
    finally:
        if isinstance(executor, SqliteExecutor):
            executor.close()

    print(report.to_json())
    print(
        f"迁移完成（{report.mode}{'，已 reset' if report.reset else ''}）："
        f"新增 {report.added}、覆盖 {report.updated}、未变 {report.unchanged}；"
        f"其中 publish=0 {report.private} 篇（存量搬运不过 policy 闸）。",
        file=sys.stderr,
    )
    return EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
