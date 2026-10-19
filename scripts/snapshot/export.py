"""D1 → Markdown 快照：私有快照仓的内容出口。

设计依据
    docs/后端重构-D1架构-v2.md §2（快照仓定位：D1 误删/损坏时的恢复路径）、
    §6.4（CI fallback：D1 导出失败则用快照仓最近一次导出）、§6.5（M0 建仓）。

为什么这个脚本是隐私敏感点
    快照仓是**第二个 git 仓**。私有内容一旦写进去就进了它的 git 历史，
    不可撤回（AGENTS.md 铁律 1）。因此本脚本只读
    `publish = 1 AND draft = 0`——与 src/lib/content-query.ts 的 isPublic
    语义一一对应（`publish !== false && draft !== true`）。这条 WHERE 是
    TM-014 的第一道落点：它写错一次，私有行就进 git。

    过滤放在 **SQL 里**而不是 Python 里：SQL 是唯一一份「哪些行可公开」的声明，
    测试直接对库跑，端到端验证。若在 Python 里 filter，就会出现「查询与过滤
    两处规则」，而人 review 时只看得到其中一处。

产物布局
    <out>/content/<collection>/<slug>.md   站点 schema 六字段 frontmatter + 正文
    <out>/manifest.json                    导出行数 / 导出时间 / 每篇 slug / 最新 updated_at

manifest.json 的存在理由
    CI fallback 需要判断「手里这份快照够不够新」（§6.4：D1 导出失败则用最近一次
    导出，构建不中断但审计告警）。latest_updated_at 就是那个新鲜度信号——
    比文件 mtime 可靠，因为 git checkout 会重置 mtime，而 git 也不保存它。

--prune 为什么存在
    文章转私有（publish=0）后，重跑导出**不会**删掉快照仓里已有的那份 md——
    本脚本不默认删任何文件，那太容易误删。但留着就是泄露，故提供显式
    `--prune`：删掉 `<out>/content/` 下本次没导出的 `.md`。
    纪律：转私有后必须跑一次 `--prune`（见 docs/后端重构-迁移与运维.md）。
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass, field
from pathlib import Path

# 站点 md ↔ D1 行的双向映射与执行器只有一份实现，放在 scripts/migrate/
# （映射规则的权威是写入方）。经 sys.path 复用，**不复制第二份**：
# 两份映射必然漂移，而漂移的方向是「快照仓里的内容和 D1 不一致」——
# 恢复演练时才会发现，届时要恢复的已经是被污染的数据。
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "migrate"))

import content_row  # noqa: E402
from d1_exec import Executor, ExecutorError, SqliteExecutor, WranglerExecutor  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[2]

# 公开行的唯一声明：与 getPublicEntries 的 isPublic 语义一一对应。
# 任何改写这条 WHERE 的改动都必须同步 src/lib/content-query.ts 并跑
# scripts/snapshot/test_export.py（那里有「构造含私有行的 fixture 断言零输出」）。
PUBLIC_ROWS_SQL = (
    "SELECT id, collection, title, date, type, summary, body, publish, draft, "
    "cover_key, source, created_at, updated_at "
    "FROM articles WHERE publish = 1 AND draft = 0 "
    "ORDER BY collection, id"
)

TAGS_SQL = "SELECT article_id, tag FROM article_tags ORDER BY article_id, tag"

# 标签顺序说明：article_tags 的主键是 (article_id, tag)，**没有序号列**（§4 定稿），
# 因此 frontmatter 里 tags 的原始顺序在库里不可表示。导出按 tag 字典序排——
# 这是唯一确定的重排规则（不排则依赖 SQLite 的行序，而那不保证稳定）。
# 「标签顺序」是展示细节，不构成内容差异；派工单允许的规范化之一。

MANIFEST_NAME = "manifest.json"

# 退出码：0 成功；1 用法/执行错误。
EXIT_OK = 0
EXIT_ERROR = 1


class ExportError(Exception):
    """导出前置条件不满足（库不可读、输出目录不可写等）。"""


@dataclass
class ExportReport:
    """整次导出的结果摘要（即 stdout 那份 JSON 的内容）。"""

    out: str
    exported: int
    skipped: int                        # 因 publish=0 / draft=1 被过滤掉的行数
    pruned: int = 0
    articles: list[dict[str, str]] = field(default_factory=list)
    latest_updated_at: str | None = None

    def to_json(self) -> str:
        return json.dumps(
            {
                "out": self.out,
                "exported": self.exported,
                "skipped_private_or_draft": self.skipped,
                "pruned": self.pruned,
                "latest_updated_at": self.latest_updated_at,
                "articles": self.articles,
            },
            ensure_ascii=False,
            indent=2,
        )


# =========================================================================
# 主流程
# =========================================================================


def run_export(
    executor: Executor,
    out_root: str | Path,
    *,
    exported_at: str | None = None,
    prune: bool = False,
) -> ExportReport:
    """从 D1 导出公开行到 out_root，返回报告。

    out_root:     快照仓检出目录（必填，不设默认值——产物要去的是**另一个 git 仓**，
                  一个想当然的默认值可能把内容写进错误的仓库）。
    exported_at:  manifest 的时间戳（测试注入固定值）；缺省取当前 UTC。
    prune:        True 时删掉 out_root/content 下本次未导出的 .md（见模块 docstring）。
    """
    from datetime import datetime, timezone

    out = Path(out_root)
    stamp = exported_at or (
        datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    )

    rows = executor.execute(PUBLIC_ROWS_SQL)
    # 被过滤掉的行数（publish=0 / draft=1）。用总数减公开数，而不是再查一次
    # 「私有行」——那个 WHERE 会是第二份公开规则，两份必然漂移。
    counted = executor.execute("SELECT COUNT(*) AS n FROM articles")
    total = int(counted[0]["n"]) if counted else 0
    grouped_tags = tags_by_article(executor)

    written: set[Path] = set()
    articles: list[dict[str, str]] = []
    latest: str | None = None
    for row in rows:
        article = content_row.article_from_row(row, grouped_tags.get(str(row["id"]), ()))
        target = content_row.snapshot_path(out, article)
        target.parent.mkdir(parents=True, exist_ok=True)
        # newline="\n" 必须显式：Windows 上 write_text 默认把 \n 写成 \r\n，
        # 于是同一份内容在 Windows 与 Linux 导出后 diff 满天飞，而 git 里
        # 看到的是一次全量变更。
        target.write_text(content_row.render_markdown(article), encoding="utf-8", newline="\n")
        written.add(target)
        articles.append(
            {
                "slug": article.row.id,
                "collection": article.row.collection,
                "title": article.row.title,
                "date": article.row.date,
                "updated_at": article.row.updated_at,
            }
        )
        if latest is None or article.row.updated_at > latest:
            latest = article.row.updated_at

    report = ExportReport(
        out=str(out),
        exported=len(rows),
        skipped=max(total - len(rows), 0),
        articles=articles,
        latest_updated_at=latest,
    )

    if prune:
        report.pruned = _prune(out, written)

    _write_manifest(out, stamp, report)
    return report


def tags_by_article(executor: Executor) -> dict[str, tuple[str, ...]]:
    """一次取出全部标签并按文章分组。

    为什么不是每篇一次查询：wrangler 出口每次 execute 都是一个子进程，
    N 篇文章就是 N 次进程启动；而一次查全量再分组只有一次。

    为什么是公开的：scripts/build/content_sync.py（M2 构建快照）要读同一份
    标签，而它必须与快照仓看到**同一批行**。复制这段分组逻辑就会出现两份
    「谁有哪些标签」， drift 的方向是「站点上的标签与快照仓里的不一致」。
    """
    grouped: dict[str, list[str]] = {}
    for row in executor.execute(TAGS_SQL):
        grouped.setdefault(str(row["article_id"]), []).append(str(row["tag"]))
    return {key: tuple(value) for key, value in grouped.items()}


def _prune(out: Path, written: set[Path]) -> int:
    """删掉 <out>/content 下本次未导出的 .md，返回删除数。

    只在 <out>/content/ 内动手，且只删 .md——不递归删目录、不碰 manifest.json。
    删之前先确认它在 content/ 之下（防 --out 指错地方的连带损失）。
    """
    root = (out / "content").resolve()
    if not root.is_dir():
        return 0
    removed = 0
    for path in sorted(root.rglob("*.md")):
        resolved = path.resolve()
        if root not in resolved.parents:
            continue
        if resolved in {item.resolve() for item in written}:
            continue
        path.unlink()
        removed += 1
    return removed


def _write_manifest(out: Path, stamp: str, report: ExportReport) -> None:
    """写 manifest.json（导出行数 / 时间 / 每篇 slug / 最新 updated_at）。"""
    payload = {
        "exported_at": stamp,
        "count": report.exported,
        "latest_updated_at": report.latest_updated_at,
        "skipped_private_or_draft": report.skipped,
        "articles": report.articles,
    }
    out.mkdir(parents=True, exist_ok=True)
    (out / MANIFEST_NAME).write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )


# =========================================================================
# CLI
# =========================================================================


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="export.py",
        description=(
            "D1 → Markdown 快照：只读 publish=1 AND draft=0 的行，"
            "写出 <out>/content/<collection>/<slug>.md 与 manifest.json。"
        ),
    )
    parser.add_argument(
        "--out",
        required=True,
        help=(
            "快照仓检出目录（必填，不设默认值：产物要去的是另一个 git 仓，"
            "写错地方就是把内容提交进错误的仓库）"
        ),
    )
    parser.add_argument(
        "--database",
        default="DB",
        help="wrangler d1 execute 的库名或 binding（默认 DB，即 wrangler.toml 的 binding 名）",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--local", action="store_true", help="打 wrangler 本地 D1（--local）")
    mode.add_argument("--remote", action="store_true", help="打 Cloudflare 远程 D1（--remote，默认）")
    parser.add_argument(
        "--sqlite",
        metavar="PATH",
        help="本地演练/测试专用：直连该 SQLite 文件库，绕过 wrangler。与 --local/--remote 互斥。",
    )
    parser.add_argument(
        "--prune",
        action="store_true",
        help="删掉 <out>/content 下本次未导出的 .md（文章转私有后必须跑一次）",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI 入口。返回退出码：0 成功；1 用法/执行错误。"""
    args = _build_parser().parse_args(argv)

    if args.sqlite and (args.local or args.remote):
        print("用法错误：--sqlite 与 --local/--remote 互斥", file=sys.stderr)
        return EXIT_ERROR

    executor: Executor
    if args.sqlite:
        executor = SqliteExecutor(args.sqlite)
    else:
        executor = WranglerExecutor(database=args.database, local=args.local)

    try:
        report = run_export(executor, args.out, prune=args.prune)
    except (ExportError, ExecutorError, OSError) as exc:
        print(f"导出失败：{exc}", file=sys.stderr)
        return EXIT_ERROR
    finally:
        if isinstance(executor, SqliteExecutor):
            executor.close()

    print(report.to_json())
    print(
        f"导出完成：{report.exported} 篇公开内容 → {report.out}"
        f"（过滤 publish=0/draft=1 共 {report.skipped} 行"
        f"{f'，清理过期 md {report.pruned} 个' if report.pruned else ''}）。"
        f"manifest：{MANIFEST_NAME}",
        file=sys.stderr,
    )
    return EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
