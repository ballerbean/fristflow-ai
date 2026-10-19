"""D1 → 构建快照：`data/content-snapshot.json` 的唯一生产者。

设计依据
    docs/后端重构-D1架构-v2.md §5.3（D1 → Pages 构建数据流）、§6.4（CI fallback）、
    §3.3 TM-014（构建期查询写错 → 私有行泄漏进公开产物）。

本模块在数据流里的位置
    D1（或 fixture / 快照仓）──本脚本──► data/content-snapshot.json
      ──► src/content/snapshot-loader.ts（自定义 content loader）
        ──► astro build ──► pagefind ──► Pages
    页面层（getCollection / getPublicEntries / entryHref / RSS / sitemap）**零改动**：
    loader 保证返回形状与 glob loader 兼容（id / data / body / rendered）。

为什么不用 `wrangler d1 export`
    `d1 export` 导出的是**整库**（含 publish=0 的私有行），于是「哪些行可公开」
    只能在 Python 里 filter——那就出现了第二份公开规则，而人 review 时只看得到
    其中一处（TM-014 的原话：「查询收敛到单一函数」）。故本脚本走
    `wrangler d1 execute --json` + scripts/snapshot/export.py 的
    **同一条** `PUBLIC_ROWS_SQL`：过滤发生在 SQL 里，全仓只有一份声明。

隐私闸（TM-014 的核心缓解，两道）
    第一道：SQL WHERE `publish = 1 AND draft = 0`（复用 export.py 的常量，
            与 src/lib/content-query.ts 的 isPublic 语义一一对应）。
    第二道：`_reject_private_rows()` 对**取回来的行**再断言一次，非公开行
            直接抛错中止，而不是悄悄跳过。
    为什么第二道不是多余的：第一道是「查询怎么写」，第二道是「查询的结果是否
            守住了」。若将来有人放宽了 WHERE，第二道让构建**失败**，而不是把
            私有行写进快照、再被 loader 原样渲染进 dist。失效方向指向「发不出版」，
            与 deny-by-default 同一取向。
    测试：scripts/build/test_content_sync.py 用**含私有行与草稿行的 fixture**
          断言快照里那两个 slug 连一个字都不出现。

产物形状（与 glob loader 的 DataEntry 对齐）
    meta    导出行数 / 时间 / 来源 / 最新 updated_at / 各集合篇数
            （CI fallback 判新鲜度用，见 check_freshness.py）
    entries 每条含 collection / id / data / body / markdown：
              data     —— 未校验的 frontmatter 对象，loader 直接交给 parseData
                         （构建期 zod schema 是 ④ 校验层，仍然生效）
              body     —— glob loader 的 entry.body（阅读时长等仍取它）
              markdown —— 完整 Markdown 文档，loader 交给 renderMarkdown，
                         渲染结果与 glob 路径逐字节一致

凭据纪律（TM-016）
    只读 token 只从环境变量读（CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID），
    由 wrangler 自行读取；本模块不接收、不打印、不写文件。stdout 报告只含
    元数据与 slug，**绝不含正文**（日志不可撤回）。

零第三方依赖：标准库 + 复用 scripts/migrate、scripts/snapshot 的既有模块。
"""

from __future__ import annotations

import argparse
import contextlib
import json
import sys
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

# 让本脚本既能直接运行，也能被测试 import；同时复用 migrate/snapshot 的共享模块
# （映射规则的权威是写入方，快照侧不复制第二份）。
_BUILD_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(_BUILD_DIR))
sys.path.insert(0, str(_BUILD_DIR.parent / "migrate"))
sys.path.insert(0, str(_BUILD_DIR.parent / "snapshot"))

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
from export import PUBLIC_ROWS_SQL, TAGS_SQL, tags_by_article  # noqa: E402

REPO_ROOT = _BUILD_DIR.parents[1]

_SCHEMA_PATH = DEFAULT_SCHEMA_PATH

# 默认产物路径。data/ 已被 .gitignore 忽略（见该文件「本地工作数据」一节），
# 因此快照天生不进 git——它是构建期的派生物，不是内容真相源。
DEFAULT_OUT = REPO_ROOT / "data" / "content-snapshot.json"

# 默认 fixture（无真 D1 时的本地/PR 通道）。这是**合成** D1 快照，含 2 行非公开
# 数据，专门用来断言隐私闸真的在过滤。
DEFAULT_FIXTURE = REPO_ROOT / "tests" / "fixtures" / "migrate" / "d1-snapshot.json"

# 快照形状版本。loader 读到不认识的版本必须响响亮亮地失败，而不是猜着解析。
SNAPSHOT_SCHEMA = "content-snapshot/v1"

# 退出码：0 成功；1 用法/解析/执行错误。
EXIT_OK = 0
EXIT_ERROR = 1


class ContentSyncError(Exception):
    """同步前置条件不满足（库不可读、快照形状非法、隐私闸命中等）。"""


@dataclass
class SyncReport:
    """整次同步的结果摘要（即 stdout 那份 JSON 的内容）。只含元数据，不含正文。"""

    source: str                          # d1-remote / d1-local / sqlite / fixture / snapshot-repo
    out: str
    exported: int
    skipped_private_or_draft: int
    collections: dict[str, int] = field(default_factory=dict)
    slugs: list[str] = field(default_factory=list)
    latest_updated_at: str | None = None

    def to_json(self) -> str:
        return json.dumps(
            {
                "source": self.source,
                "out": self.out,
                "exported": self.exported,
                "skipped_private_or_draft": self.skipped_private_or_draft,
                "collections": self.collections,
                "slugs": self.slugs,
                "latest_updated_at": self.latest_updated_at,
            },
            ensure_ascii=False,
            indent=2,
        )


# =========================================================================
# 隐私闸
# =========================================================================


def _reject_private_rows(rows: Sequence[dict[str, Any]], *, origin: str) -> None:
    """断言取回来的行**全部**是公开行；否则抛错中止。

    origin 只用于错误信息定位（"d1-remote" / "snapshot-repo" 等）。
    错误信息只含 collection 与 id，**不回显正文**——日志不可撤回。

    这是 TM-014 的第二道闸，与 SQL WHERE 那道并列存在。两道都指向同一个不变式：
    非公开行不许出现在快照里。

    一次报出**全部**违规行，不是见第一个就停：这道闸只在异常时触发，
    触发时人需要一次看清「有哪几行不该来」，而不是修一行再跑一次再发现下一行。
    """
    offenders = [
        f"{row['collection']}/{row['id']}(publish={int(row['publish'])},draft={int(row['draft'])})"
        for row in rows
        if int(row["publish"]) != 1 or int(row["draft"]) != 0
    ]
    if not offenders:
        return
    shown = "、".join(offenders[:20])
    if len(offenders) > 20:
        shown += f" 等 {len(offenders)} 行"
    raise ContentSyncError(
        f"隐私闸命中（{origin}）：以下 {len(offenders)} 行不是公开行，拒绝写入快照：{shown}。"
        f"公开行的唯一声明在 scripts/snapshot/export.py 的 PUBLIC_ROWS_SQL，"
        f"请检查它是否被放宽，以及本函数是否被绕过。"
    )


# =========================================================================
# 行 → 快照条目
# =========================================================================


def snapshot_entry(article: content_row.Article) -> dict[str, Any]:
    """把一篇 Article 转成 loader 消费的条目形状。

    collection / id 先过校验：collection 决定 loader 把条目分给哪个集合，
    id 同时是路由末段。两者不合法时条目会被静默丢弃（没有任何集合认领它），
    那种「少一篇」比构建失败难发现得多，故在这里就报错。
    """
    row = article.row
    if row.collection not in content_row.COLLECTIONS:
        raise ContentSyncError(
            f"{row.id}：collection={row.collection!r} 不是四集合之一"
            f"（{'/'.join(content_row.COLLECTIONS)}）"
        )
    if not content_row.SLUG_PATTERN.match(row.id):
        raise ContentSyncError(
            f"slug 形态非法：{row.id!r}（只允许字母/数字/连字符/下划线/点，且不能以点开头）"
        )
    if row.type not in content_row.CONTENT_TYPES:
        raise ContentSyncError(
            f"{row.id}：type={row.type!r} 只能是 {'/'.join(content_row.CONTENT_TYPES)}"
        )

    data: dict[str, Any] = {
        "title": row.title,
        "date": row.date,
        "type": row.type,
        "summary": row.summary,
        # tags 按字典序：article_tags 没有序号列（§4 定稿），原始顺序在库里不可表示。
        # 与 export.py 的排序规则一致——同一份内容两条导出路径必须给出同一顺序。
        "tags": sorted(article.tags),
        "publish": row.publish == 1,
        "draft": row.draft == 1,
    }
    # image 缺省时**整个键不出现**，而不是写 null：zod 的 z.string().optional()
    # 不收 null，写 null 会让 schema 校验失败（glob loader 的行为同样是「字段不存在」）。
    if row.cover_key is not None:
        data["image"] = row.cover_key

    return {
        "collection": row.collection,
        "id": row.id,
        "data": data,
        "body": row.body,
        "markdown": content_row.render_markdown(article),
    }


def _build_snapshot(
    articles: Sequence[content_row.Article],
    *,
    source: str,
    exported_at: str,
    skipped: int,
    latest_updated_at: str | None,
) -> dict[str, Any]:
    """组装快照 payload。entries 顺序固定为 (collection, id)，保证 diff 可复现。"""
    entries = [snapshot_entry(article) for article in articles]
    entries.sort(key=lambda entry: (entry["collection"], entry["id"]))
    collections: dict[str, int] = {}
    for entry in entries:
        name = str(entry["collection"])
        collections[name] = collections.get(name, 0) + 1
    return {
        "meta": {
            "schema": SNAPSHOT_SCHEMA,
            "generator": "scripts/build/content_sync.py",
            "exported_at": exported_at,
            "source": source,
            "count": len(entries),
            "skipped_private_or_draft": skipped,
            "latest_updated_at": latest_updated_at,
            "collections": collections,
        },
        "entries": entries,
    }


def _write_snapshot(out: Path, payload: dict[str, Any]) -> None:
    """落盘快照。newline="\\n" 必须显式：Windows 上默认会把 \\n 写成 \\r\\n，
    于是 loader 读到的正文与 D1 里的不一致，而 diff 看不出来。"""
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )


# =========================================================================
# 三种输入
# =========================================================================


def _articles_from_db(executor: Executor) -> tuple[list[content_row.Article], int]:
    """从库里读公开行，返回 (Article 列表, 全表行数)。

    全表行数只用于报告「过滤掉多少行」——用总数减公开数，**不再查一次私有行**
    （那个 WHERE 会是第二份公开规则，两份必然漂移；export.py 同一取向）。
    """
    rows = executor.execute(PUBLIC_ROWS_SQL)
    _reject_private_rows(rows, origin="d1")
    counted = executor.execute("SELECT COUNT(*) AS n FROM articles")
    total = int(counted[0]["n"]) if counted else 0
    grouped = tags_by_article(executor)
    articles = [
        content_row.article_from_row(row, grouped.get(str(row["id"]), ())) for row in rows
    ]
    return articles, total


@contextmanager
def fixture_executor(path: Path) -> Iterator[SqliteExecutor]:
    """把合成 D1 快照 JSON 灌进一个临时 SQLite 库，退出即删。

    为什么绕这一圈，而不是在 Python 里 filter fixture 的 articles 数组
        在 Python 里 filter 意味着「哪些行可公开」有了**两份声明**：一条是
        PUBLIC_ROWS_SQL，一条是 Python 谓词。而人 review 时只看得到其中一处，
        两份各自演化后漂移的方向就是「fixture 通道放行了私有行，而真实通道没有」
        ——那正是这条单测本该抓到的东西，却被实现本身绕过去了。

        灌进库再跑**同一条** PUBLIC_ROWS_SQL，fixture 路径与真实 D1 路径的过滤
        规则就只剩一份。于是「fixture 含私有行 → 快照零私有行」这条断言证明的
        就是真实路径的行为，不是一条平行实现的 behavior。

    临时库用完即删：里面是 fixture 的正文（合成数据），多留一秒多一秒暴露面。
    """
    import tempfile

    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ContentSyncError(f"无法读取 fixture {path}：{exc}") from exc
    rows = payload.get("articles")
    if not isinstance(rows, list):
        raise ContentSyncError(f"fixture {path} 缺少 articles 数组")

    with tempfile.TemporaryDirectory(prefix="content-sync-") as scratch:
        executor = SqliteExecutor(Path(scratch) / "fixture.sqlite")
        apply_schema(executor, _SCHEMA_PATH)
        try:
            statements = [
                "INSERT INTO articles ({}) VALUES ({});".format(
                    ", ".join(row), ", ".join(sql_literal(row[column]) for column in row)
                )
                for row in rows
                if isinstance(row, dict)
            ]
            statements.extend(
                f"INSERT INTO article_tags (article_id, tag) VALUES "
                f"({sql_literal(article_id)}, {sql_literal(tag)});"
                for article_id, tags in (payload.get("article_tags") or {}).items()
                for tag in tags
            )
            if statements:
                executor.run_script("\n".join(statements))
            yield executor
        finally:
            executor.close()


def _articles_from_content_root(
    root: Path, *, now: str
) -> tuple[list[content_row.Article], int]:
    """从快照仓的 content/ 目录读 md（§6.4 的 CI fallback 通道）。

    快照仓布局 `<repo>/content/<collection>/<slug>.md`（export.py 定的），故传入的
    是它的 `content/` 子目录。解析复用 content_row.parse_markdown——与 M0 迁移
    同一个解析器，不写第二套 frontmatter 解析。
    """
    if not root.is_dir():
        raise ContentSyncError(f"内容根目录不存在：{root}")
    articles: list[content_row.Article] = []
    total = 0
    for collection, path in content_row.iter_markdown_paths(root):
        total += 1
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as exc:
            raise ContentSyncError(f"无法读取 {collection}/{path.name}：{exc}") from exc
        try:
            articles.append(
                content_row.parse_markdown(
                    content_row.normalize_newlines(text),
                    slug=path.stem,
                    collection=collection,
                    now=now,
                )
            )
        except content_row.ContentError as exc:
            raise ContentSyncError(f"{collection}/{path.name}：{exc}") from exc
    _reject_private_rows(
        [{"collection": a.row.collection, "id": a.row.id,
          "publish": a.row.publish, "draft": a.row.draft} for a in articles],
        origin=f"snapshot-repo:{root}",
    )
    return articles, total


# =========================================================================
# 主流程
# =========================================================================


def run_sync(
    *,
    out: Path,
    executor: Executor | None = None,
    fixture: Path | None = None,
    content_root: Path | None = None,
    source: str,
    exported_at: str | None = None,
) -> SyncReport:
    """执行一次同步并写快照，返回报告。

    三个输入互斥，恰好给一个：
      executor     —— 真实 D1（wrangler 出口或 sqlite 出口）
      fixture      —— 合成 D1 快照 JSON
      content_root —— 快照仓的 content/ 目录（fallback）
    """
    given = [executor is not None, fixture is not None, content_root is not None]
    if sum(given) != 1:
        raise ContentSyncError("内部错误：executor / fixture / content_root 必须恰好给一个")

    stamp = exported_at or _utc_now()

    if content_root is not None:
        articles, total = _articles_from_content_root(content_root, now=stamp)
        latest = _manifest_freshness(content_root.parent)
    elif fixture is not None:
        # 灌进临时库再走**同一条** PUBLIC_ROWS_SQL：全仓只有一份「哪些行可公开」。
        with fixture_executor(fixture) as executor_from_fixture:
            articles, total = _articles_from_db(executor_from_fixture)
        latest = max((article.row.updated_at for article in articles), default=None)
    else:
        assert executor is not None  # sum(given) == 1 已保证
        articles, total = _articles_from_db(executor)
        latest = max((article.row.updated_at for article in articles), default=None)

    skipped = max(total - len(articles), 0)
    payload = _build_snapshot(
        articles,
        source=source,
        exported_at=stamp,
        skipped=skipped,
        latest_updated_at=latest,
    )
    _write_snapshot(out, payload)

    return SyncReport(
        source=source,
        out=str(out),
        exported=len(articles),
        skipped_private_or_draft=skipped,
        collections=dict(payload["meta"]["collections"]),  # type: ignore[arg-type]
        slugs=[str(entry["id"]) for entry in payload["entries"]],
        latest_updated_at=latest,
    )


def _manifest_freshness(directory: Path) -> str | None:
    """读快照仓 manifest.json 的 latest_updated_at（fallback 的新鲜度信号）。

    为什么绕这一圈：content_root 模式的行没有 updated_at（parse_markdown 统一取
    now），若直接用 now 当新鲜度，check_freshness 永远说「刚导出」——那是谎话。
    快照仓自己的 manifest.json 才是权威，M0 就是为这个字段定的格式。
    """
    path = directory / "manifest.json"
    if not path.is_file():
        return None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    value = payload.get("latest_updated_at")
    return None if value is None else str(value)


def _utc_now() -> str:
    """当前 UTC 时间，ISO-8601 秒级 + Z（可字典序排序）。"""
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


# =========================================================================
# CLI
# =========================================================================


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="content_sync.py",
        description=(
            "D1 → data/content-snapshot.json（构建期内容快照）。只读 "
            "publish=1 AND draft=0 的行，隐私闸两道（SQL WHERE + 取回后断言）。"
        ),
    )
    parser.add_argument(
        "--out",
        default=str(DEFAULT_OUT),
        help=f"快照输出路径（默认 {DEFAULT_OUT}）",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--remote",
        action="store_true",
        help="打 Cloudflare 远程 D1（wrangler d1 execute --remote，默认）",
    )
    mode.add_argument(
        "--local",
        action="store_true",
        help="打 wrangler 本地 D1（--local）",
    )
    mode.add_argument(
        "--sqlite",
        metavar="PATH",
        help="本地演练/测试专用：标准库 sqlite3 直连该文件库，绕过 wrangler",
    )
    mode.add_argument(
        "--from-fixture",
        metavar="PATH",
        help=(
            "无真 D1 时的通道：从合成 D1 快照 JSON 读行（默认 "
            f"{DEFAULT_FIXTURE}）。与 --local/--remote/--sqlite 互斥。"
        ),
    )
    mode.add_argument(
        "--from-content-root",
        metavar="PATH",
        help=(
            "CI fallback 通道（§6.4）：从快照仓的 content/ 目录读 md。"
            "与其它模式互斥。"
        ),
    )
    parser.add_argument(
        "--database",
        default="DB",
        help="wrangler d1 execute 的库名或 binding（默认 DB，即 wrangler.toml 的 binding 名）",
    )
    parser.add_argument(
        "--exported-at",
        help="快照 meta 的时间戳（测试注入固定值）；缺省取当前 UTC",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """CLI 入口。返回退出码：0 成功；1 用法/解析/执行错误。"""
    args = _build_parser().parse_args(argv)

    executor: Executor | None = None
    source = "unknown"
    fixture: Path | None = None
    content_root: Path | None = None

    if args.sqlite:
        executor = SqliteExecutor(args.sqlite)
        source = "sqlite"
    elif args.local:
        executor = WranglerExecutor(database=args.database, local=True)
        source = "d1-local"
    elif args.from_fixture:
        fixture = Path(args.from_fixture)
        source = "fixture"
    elif args.from_content_root:
        content_root = Path(args.from_content_root)
        source = "snapshot-repo"
    else:
        executor = WranglerExecutor(database=args.database, local=False)
        source = "d1-remote"

    try:
        report = run_sync(
            out=Path(args.out),
            executor=executor,
            fixture=fixture,
            content_root=content_root,
            source=source,
            exported_at=args.exported_at,
        )
    except (ContentSyncError, ExecutorError, OSError) as exc:
        print(f"内容同步失败：{exc}", file=sys.stderr)
        return EXIT_ERROR
    finally:
        if isinstance(executor, SqliteExecutor):
            executor.close()

    print(report.to_json())
    breakdown = "、".join(f"{name} {count} 篇" for name, count in sorted(report.collections.items()))
    print(
        f"内容快照已生成：{report.out}（来源 {report.source}，"
        f"{report.exported} 篇公开内容[{breakdown or '空'}]；"
        f"过滤 publish=0/draft=1 共 {report.skipped_private_or_draft} 行）。",
        file=sys.stderr,
    )
    return EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
