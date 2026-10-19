"""站点 Markdown ↔ D1 articles 行的双向映射（迁移与快照共用的唯一实现）。

定位
    scripts/migrate/import_content.py（md → 行）与 scripts/snapshot/export.py
    （行 → md）**共用本模块**。两条数据流必须看到同一份字段定义，否则「迁进去的
    和导出来的不是一回事」——而这种漂移的表现是快照仓内容与 D1 不一致，
    恢复演练时才会发现，届时要恢复的已经是被污染的数据。

为什么在 scripts/migrate/ 下
    受派工单的文件域约束（只允许新增 scripts/migrate/ 与 scripts/snapshot/）。
    映射规则的**权威是写入方**（迁移），故共享模块放 scripts/migrate/，
    快照脚本经 sys.path 复用（见 export.py 顶部的说明），不复制第二份。

字段映射（与 src/content/README.md「与 Obsidian 主库的字段映射」、promote.py 的
_FRONT_MATTER_FIELD_ORDER 完全一致）
    title      → articles.title
    date       → articles.date        （YYYY-MM-DD 字符串，§4 定的 TEXT）
    type       → articles.type        （note/case/life/resume 四值）
    summary    → articles.summary
    tags[]     → article_tags 每行一个（不塞回 articles 列）
    publish    → articles.publish     （0/1；缺省 true）
    draft      → articles.draft       （0/1；缺省 false）
    image      → articles.cover_key    （M0 存站点根相对路径，M1 起存 R2 key）
    （正文）    → articles.body
    （文件名）  → articles.id = slug
    （目录名）  → articles.collection
    source     → 恒为 NULL（M0 存量无 vault 来源，见 import_content.py 说明）

解析取向
    只用标准库、零 YAML 依赖（与 scripts/publish 同一纪律）。识别的是 promote.py
    会写出的那几种形态：双引号字符串、行内数组、裸标量、布尔、null。单引号标量
    也收（手写 frontmatter 常见），收不了就报错——**绝不静默按原样存下带引号的
    值**，那会让标题里多出一对引号且无人察觉。
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

# frontmatter 字段顺序：与 promote.py 的 _FRONT_MATTER_FIELD_ORDER、
# tools/admin/shared/frontmatter.ts 的 frontmatterLines 一致（改这里必须同步那两处）。
FIELD_ORDER = ("title", "date", "type", "summary", "tags", "publish", "draft", "image")

# 内容类型四值：与 src/lib/content-types.ts 的 CONTENT_TYPES、
# tools/admin/shared/types.ts 的 CONTENT_TYPES、scripts/publish/manifest.py 的
# ALLOWED_TYPES 四处一致（TS 为源）。
CONTENT_TYPES = ("note", "case", "life", "resume")

# content collection 目录名：与 src/lib/content-types.ts 的 COLLECTIONS 一致。
# 注意 collection 由**目录名**决定，不由 type 决定——`case` 落在 work/ 目录，
# 与 promote.py 的 COLLECTION_BY_TYPE 同一套非恒等映射。
COLLECTIONS = ("notes", "work", "life", "resume")

# 日期形态：§4 定的 TEXT，站点 schema 用 z.coerce.date() 收。
DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# slug 字符白名单：镜像 scripts/publish/promote.py 的 SLUG_PATTERN（那里又镜像
# tools/admin/scripts/rollback.ts）。写进 articles.id 的 slug 同时是路由末段与
# 快照文件名，字符集收紧后路径穿越在字符集层面就不可能。
SLUG_PATTERN = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$")


class ContentError(Exception):
    """frontmatter 无法解析、必填字段缺失或取值非法。

    失效方向：**报错中止**，不跳过、不猜默认值。迁移是一次性搬运，
    十条里跳过一条比十条全失败更难发现。
    """


@dataclass(frozen=True)
class ArticleRow:
    """articles 表的一行，字段与 migrations/0001_init.sql 一一对应。

    publish / draft 用 int（0/1）而非 bool：SQLite 里就是 INTEGER，
    往返时不必在两种形态间来回猜（bool 取出来还是 int，混用会让相等比较出错）。
    """

    id: str
    collection: str
    title: str
    date: str
    type: str
    summary: str
    body: str
    publish: int
    draft: int
    cover_key: str | None
    source: str | None
    created_at: str
    updated_at: str


@dataclass(frozen=True)
class Article:
    """一篇内容 = articles 行 + 它的标签列表（article_tags 的行）。"""

    row: ArticleRow
    tags: tuple[str, ...]


# =========================================================================
# Markdown → 行
# =========================================================================


def split_front_matter(text: str) -> tuple[dict[str, Any], str]:
    """切出 front matter 字段与正文；无 front matter 块时返回 ({}, 原文)。

    与 sync._parse_front_matter 同一套边界判定（首行必须是 `---`，遇到下一个
    `---` 行即闭合），但**不共用那个解析器**：它只返回标量且不去引号
    （`title: "x"` 会得到 `"x"` 带引号），站点格式的六字段需要引号/数组/布尔
    三种形态。这里是站点格式的解析器，vault 格式的解析器仍在 publish 侧，
    两者输入不同源，不构成重复实现。
    """
    lines = text.split("\n")
    if not lines or lines[0].strip() != "---":
        return {}, text
    for index in range(1, len(lines)):
        if lines[index].strip() == "---":
            return _parse_fields(lines[1:index]), "\n".join(lines[index + 1 :])
    raise ContentError("front matter 未闭合（找不到结束 `---`）")


def parse_markdown(
    text: str,
    *,
    slug: str,
    collection: str,
    now: str,
) -> Article:
    """把一篇站点格式的 Markdown 解析为 Article（created_at/updated_at 取 now）。

    slug 与 collection 由调用方从路径推导（文件名去扩展名 / 所在目录名），
    不从 frontmatter 读——站点集合的身份由目录决定，frontmatter 里没有这两个字段。
    """
    if collection not in COLLECTIONS:
        raise ContentError(f"未知集合目录：{collection!r}（只能是 {'/'.join(COLLECTIONS)}）")
    _check_slug(slug)

    fields, body = split_front_matter(text)
    row = ArticleRow(
        id=slug,
        collection=collection,
        title=_required_str(fields, "title", slug),
        date=_required_date(fields, slug),
        type=_required_type(fields, slug),
        summary=_required_str(fields, "summary", slug),
        # 正文只剥首尾空行：中间的空行、缩进、代码块一律原样保留，
        # 迁移改一个字节都是内容变更。
        body=body.strip("\n"),
        publish=1 if _optional_bool(fields, "publish", True, slug) else 0,
        draft=1 if _optional_bool(fields, "draft", False, slug) else 0,
        cover_key=_optional_str(fields, "image"),
        # source 恒为 NULL：M0 迁的是历史手迁/示例文件，没有 vault 来源路径。
        # NULL = 未知来源，§4 定为 deny-by-default 的处理对象；本模块不预设任何值。
        source=None,
        created_at=now,
        updated_at=now,
    )
    return Article(row=row, tags=_parse_tags(fields.get("tags"), slug))


def article_from_row(row: dict[str, Any], tags: Sequence[str]) -> Article:
    """把数据库行（dict）还原为 Article，供快照导出用。

    row 必须含 articles 的全部列；缺列直接 KeyError——快照导出遇到不完整的行
    应该响响亮亮地失败，而不是产出一篇缺字段的 Markdown 写进 git。
    """
    return Article(
        row=ArticleRow(
            id=str(row["id"]),
            collection=str(row["collection"]),
            title=str(row["title"]),
            date=str(row["date"]),
            type=str(row["type"]),
            summary=str(row["summary"]),
            body=str(row["body"]),
            publish=int(row["publish"]),
            draft=int(row["draft"]),
            cover_key=None if row["cover_key"] is None else str(row["cover_key"]),
            source=None if row["source"] is None else str(row["source"]),
            created_at=str(row["created_at"]),
            updated_at=str(row["updated_at"]),
        ),
        tags=tuple(str(tag) for tag in tags),
    )


# =========================================================================
# 行 → Markdown
# =========================================================================


def render_markdown(article: Article) -> str:
    """把 Article 序列化为站点格式 Markdown（frontmatter 六字段 + 正文）。

    与 promote.py 的 _render_entry / frontmatter.ts 的 serializeMarkdown 同一套
    写法（那里是权威，这里是镜像）：自由文本用 JSON 双引号——JSON 字符串是合法的
    YAML 流式标量，天然正确处理引号、反斜杠与控制字符转义，不必自己写一套 YAML 转义。

    publish / draft **恒显式写出**，不依赖站点 schema 的缺省值：schema 的缺省是
    「不写即公开」，而快照是给第二个 git 仓用的，显式写出来才不会让
    「漏一个字段」变成「多一篇公开文章」。

    与站点既有 md 的差异（有意为之，语义等价）：date 用 YYYY-MM-DD 字符串
    （schema 是 z.coerce.date()，收字符串与 Date 两种形态）；tags 输出行内数组
    （与 promote.py 产出一致）。
    """
    row = article.row
    lines = [
        f"title: {json.dumps(row.title, ensure_ascii=False)}",
        f"date: {row.date}",
        # type 是受控四值枚举、不含 YAML 元字符，裸写与站点既有 md 和 promote.py
        # 的 _yaml_value 一致（那里 type 不在 _QUOTED_FIELDS 里）。
        f"type: {row.type}",
        f"summary: {json.dumps(row.summary, ensure_ascii=False)}",
        f"tags: {json.dumps(list(article.tags), ensure_ascii=False)}",
        f"publish: {'true' if row.publish else 'false'}",
        f"draft: {'true' if row.draft else 'false'}",
    ]
    if row.cover_key is not None:
        lines.append(f"image: {json.dumps(row.cover_key, ensure_ascii=False)}")
    # frontmatter 结束符后必须空一行：Markdown 规范要求 `---` 与正文之间空一行，
    # 否则某些解析器会把首行正文并进 frontmatter（frontmatter.ts 同一处理）。
    head = "\n".join(["---", *lines, "---", ""])
    return f"{head}{row.body}\n"


def normalize_newlines(text: str) -> str:
    """把 CRLF/CR 归一为 LF。

    站点既有 md 在 Windows 上是 CRLF；D1 里统一存 LF，快照仓也统一落 LF。
    归一化是**有意的**：内容以 D1 为真相源后，行位符不该再随 checkout 机器变化，
    否则每次导出都是一次全量 diff。往返测试断言的就是归一化后的等价。
    """
    return text.replace("\r\n", "\n").replace("\r", "\n")


# =========================================================================
# frontmatter 字段解析（只认 promote.py 会写出的几种形态）
# =========================================================================


def _parse_fields(lines: Sequence[str]) -> dict[str, Any]:
    """解析 `key: value` 行；空行与 `#` 注释行跳过，无法解析的行报错。"""
    fields: dict[str, Any] = {}
    for line in lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        key, sep, raw = line.partition(":")
        if not sep:
            raise ContentError(f"front matter 行无法解析（缺冒号）：{stripped!r}")
        key = key.strip()
        if not key:
            raise ContentError(f"front matter 行缺字段名：{stripped!r}")
        if key in fields:
            raise ContentError(f"front matter 字段重复：{key!r}")
        fields[key] = _scalar(raw.strip())
    return fields


def _scalar(raw: str) -> Any:
    """把一个 frontmatter 值解析为 Python 值。

    识别顺序即优先级：行内数组 → 双引号字符串 → 单引号字符串 → 布尔 → null → 裸标量。
    裸标量原样返回（date 的 2026-01-15、type 的 note 都走这条），
    因为再往下猜（比如把 "123" 变 int）只会制造意外。
    """
    if raw == "":
        return None
    if raw.startswith("["):
        return _json_value(raw)
    if raw.startswith('"'):
        return _json_value(raw)
    if len(raw) >= 2 and raw.startswith("'") and raw.endswith("'"):
        return raw[1:-1].replace("''", "'")
    lowered = raw.lower()
    if lowered == "true":
        return True
    if lowered == "false":
        return False
    if lowered in ("null", "~"):
        return None
    return raw


def _json_value(raw: str) -> Any:
    """解析 JSON 标量/数组；失败转成 ContentError（带原文片段，不含正文）。"""
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ContentError(f"front matter 值不是合法 JSON/YAML 标量：{raw[:40]!r}（{exc.msg}）") from exc


def _required_str(fields: dict[str, Any], key: str, slug: str) -> str:
    """取必填字符串字段；缺失、空串或类型不对都报错。"""
    value = fields.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ContentError(f"{slug}：frontmatter 缺少必填字段 {key}（或为空）")
    return value


def _optional_str(fields: dict[str, Any], key: str) -> str | None:
    """取可选字符串字段；缺省/显式 null → None（NULL 列值）。"""
    value = fields.get(key)
    if value is None:
        return None
    if not isinstance(value, str):
        raise ContentError(f"{key} 必须是字符串，得到 {type(value).__name__}")
    return value if value else None


def _optional_bool(fields: dict[str, Any], key: str, default: bool, slug: str) -> bool:
    """取可选布尔字段，缺省取站点 schema 的默认值（publish=true / draft=false）。

    只认 YAML 布尔字面量；字符串 "true" 已由 _scalar 收敛为 bool，到达这里的
    非布尔值只能是数字或其他写法——那说明 frontmatter 是人手改坏的，报错而不是
    猜（policy.py 的 _is_true 同一取向：不认隐式真值）。
    """
    if key not in fields or fields[key] is None:
        return default
    value = fields[key]
    if isinstance(value, bool):
        return value
    raise ContentError(f"{slug}：{key} 必须是 true/false，得到 {value!r}")


def _required_date(fields: dict[str, Any], slug: str) -> str:
    """取 date 并校验 YYYY-MM-DD 形态（§4 定的 TEXT）。"""
    value = _required_str(fields, "date", slug)
    if not DATE_PATTERN.match(value):
        raise ContentError(f"{slug}：date 必须是 YYYY-MM-DD，得到 {value!r}")
    return value


def _required_type(fields: dict[str, Any], slug: str) -> str:
    """取 type 并校验四值枚举（不静默纠正——纠正会掩盖人为错误）。"""
    value = _required_str(fields, "type", slug)
    if value not in CONTENT_TYPES:
        raise ContentError(f"{slug}：type 只能是 {'/'.join(CONTENT_TYPES)}，得到 {value!r}")
    return value


def _parse_tags(raw: Any, slug: str) -> tuple[str, ...]:
    """tags → 去空白、去重、保序的元组；缺省为空。

    数组与逗号字符串两种写法都收（promote.py 的 _tags_of 同一取向），
    因为 sync 的解析器只出标量，历史上 `tags: a, b` 与 `tags: ["a", "b"]`
    两种形态都出现过。
    """
    if raw is None:
        return ()
    if isinstance(raw, list):
        items = [str(item) for item in raw]
    elif isinstance(raw, str):
        inner = raw.strip()
        if inner.startswith("[") and inner.endswith("]"):
            inner = inner[1:-1]
        items = [segment.strip().strip('"').strip("'") for segment in inner.split(",")]
    else:
        raise ContentError(f"{slug}：tags 必须是数组，得到 {type(raw).__name__}")
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        tag = item.strip()
        if tag and tag not in seen:
            seen.add(tag)
            out.append(tag)
    return tuple(out)


def _check_slug(slug: str) -> None:
    """校验 slug（= articles.id = 路由末段 = 快照文件名）。"""
    if not slug:
        raise ContentError("slug 不能为空")
    if not SLUG_PATTERN.match(slug):
        raise ContentError(
            f"slug 形态非法：{slug!r}（只允许字母/数字/连字符/下划线/点，且不能以点开头）"
        )


# =========================================================================
# 路径推导
# =========================================================================


def iter_markdown_paths(content_root: Path) -> Iterable[tuple[str, Path]]:
    """列出 content_root 下四个集合目录的全部 `*.md`，返回 (collection, path)。

    按 COLLECTIONS 顺序 + 目录内文件名排序，输出确定——迁移报告与生成 SQL 的
    顺序都可复现，diff 才有意义。

    不含 README.md 之类的非文章文件：四个集合目录下若出现无法解析的 md，
    本函数照样返回它，由 parse_markdown 报错中止（响亮失败 > 静默跳过）。
    """
    root = Path(content_root)
    for collection in COLLECTIONS:
        directory = root / collection
        if not directory.is_dir():
            continue
        for path in sorted(directory.glob("*.md")):
            if path.is_file():
                yield collection, path


def snapshot_path(out_root: Path, article: Article) -> Path:
    """快照仓内路径：`<out>/content/<collection>/<slug>.md`（§6.5 定的布局）。"""
    return Path(out_root) / "content" / article.row.collection / f"{article.row.id}.md"


def with_timestamps(article: Article, *, created_at: str, updated_at: str) -> Article:
    """替换时间戳（幂等重跑时沿用原 created_at / 未变更时沿用原 updated_at）。"""
    return Article(row=replace(article.row, created_at=created_at, updated_at=updated_at), tags=article.tags)
