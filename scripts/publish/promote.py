"""存量导入最后一跳：vault → src/content（拍平落盘 + 字段映射 + 冲突保护）。

设计依据：
    docs/admin融入主程序与数据填充方案.md §2.1 通路 B1；
    src/content/README.md「与 Obsidian 主库的字段映射」——本模块落地那张表。

威胁定位：
    TM-001（critical）——私有工作内容经发布流程意外泄露且不可撤回。
    TM-008（medium）——照片 GPS 坐标与设备信息随图片公开发布。

与 sync.py 的分工（为什么需要本模块）
    sync.py 把 vault 文章转换到 `.staging/`（隔离导出目录，被 .gitignore 忽略），
    产物结构是 `route/index.md`；而本站内容集合是 `<slug>.md` 拍平结构
    （Astro glob loader 的 id 规则），两者不匹配——于是「staging → src/content」
    这一跳一直是断的，存量文章只能手工拷文件、手改 frontmatter。本模块补上它。

纪律：**只做字段映射 + 拍平落盘 + 冲突保护 + 报告**。
清单加载（manifest）、放行判定（policy）、敏感扫描（scanner）、语法转换
（convert）、EXIF 剥离（exif）、front matter 解析（sync._parse_front_matter）
全部 import 复用，一行不重写——防线只有一份实现，才不会出现第二套漂移
    （A09 教训：两个 front matter 解析器对 "true" 字符串/缩进/注释的处理差一点，
      deny-by-default 就会漂移。故 policy 的入参必须走 sync 的解析器。）

为什么默认 dry-run（与 sync.py 的 `--dry-run` flag 方向相反）
    sync.py 的产物落在 .staging/：git 忽略、跑错可重跑。本模块的产物直接写进
    **git 跟踪目录** src/content/ 与 public/，一旦进历史即不可撤回。因此默认
    只出报告，必须显式 `--write` 才落盘——失效方向指向「忘了写」，而忘了写的
    代价只是再跑一次命令。

落盘路径（与 admin 发布通道、撤回工具同一套推导，见 tools/admin/server/publish.ts）
    正文 → src/content/<collection>/<slug>.md
    图片 → public/img/<slug>/<原名>
    collection = COLLECTION_BY_TYPE[type]，镜像 tools/admin/shared/types.ts
                 （TS 为源；改那里必须同步改这里）
    slug       = route 末段，字符白名单校验镜像 tools/admin/scripts/rollback.ts
                 （同上，TS 为源）
    写在这两条路径上的内容，rollback.ts 都能一键撤回——「能发布的必须能撤回」。

安全约束
    - `reviewed: false` 的条目**不读源文件**（与 sync.py 同一纪律）。
    - 敏感扫描任一命中 → 整批中止、零写入（退出码 2）。
    - 两阶段落盘：全部条目转换/映射/冲突判定完成后才写第一个字节。
    - 图片只收正文已放行引用，且必经 exif.strip_gps 剥离（铁律 6）。
    - 目标 md 已存在且内容不同 → 拒绝覆盖，保护 src/content 里的手写内容。
    - 报告只含路径/路由/判定原因/计数，**绝不回显源文件内容**（日志不可撤回）。
    - 本模块不删任何文件：撤稿是 rollback.ts 的职责，与发布通道分离。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

# 允许作为脚本直接运行（python scripts/publish/promote.py），也可被测试 import。
sys.path.insert(0, str(Path(__file__).parent))

import convert  # noqa: E402
import sync  # noqa: E402
from exif import ExifReport  # noqa: E402
from manifest import ManifestError, ManifestItem, load_manifest  # noqa: E402
from policy import DEFAULT_PUBLIC_PREFIXES, decide  # noqa: E402
from scanner import RuleError, load_rules, scan_text  # noqa: E402

# 图片嵌入语法（`![[...]]`）与普通 wikilink 语法，直接复用 convert 的正则定义。
IMAGE_PATTERN = convert.IMAGE_PATTERN

# 退出码：0 成功；2 敏感扫描命中（整批中止）；1 用法/清单/源文件等错误。
EXIT_OK = 0
EXIT_ABORTED = 2
EXIT_ERROR = 1

# 报告文件名（--write 时写入 --report 指向的路径；dry-run 仅打印到 stdout）。
REPORT_NAME = "promote-report.json"

# 报告默认落点：data/ 为本地数据目录（.gitignore 忽略），不进 git。
DEFAULT_REPORT_PATH = Path(__file__).resolve().parents[2] / "data" / REPORT_NAME

# 站点仓库内的两个写入根（默认值；测试注入临时目录以隔离文件系统）。
REPO_ROOT = Path(__file__).resolve().parents[2]
CONTENT_ROOT = REPO_ROOT / "src" / "content"
# public/ 根：图片落盘路径为 `img/<slug>/<原名>`（与 admin 发布通道一致）。
PUBLIC_ROOT = REPO_ROOT / "public"

# 内容类型 → content collection 目录。
# 镜像 tools/admin/shared/types.ts 的 COLLECTION_BY_TYPE（TS 为源）。
# 注意这不是恒等映射：`case`（工作项目案例）落在 work/ 目录。
COLLECTION_BY_TYPE: dict[str, str] = {
    "note": "notes",
    "case": "work",
    "life": "life",
    "resume": "resume",
}

# slug 字符白名单：镜像 tools/admin/scripts/rollback.ts 的 SLUG_PATTERN。
# 只允许字母/数字/连字符/下划线/点，且首字符不能是点（防隐藏文件）。
SLUG_PATTERN = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$")

# slug 最大长度：与 rollback.ts 的 MAX_SLUG_LENGTH 一致。
MAX_SLUG_LENGTH = 100

# 站点 schema 的 frontmatter 字段顺序（与手迁样板 src/content/notes/covey-seven-habits.md 对齐）。
_FRONT_MATTER_FIELD_ORDER = (
    "title",
    "date",
    "type",
    "summary",
    "tags",
    "publish",
    "draft",
    "image",
)

# 需要加引号的自由文本字段（title/summary/image 的内容不可控）。
# 其余字段（date/type/publish/draft/tags）是受控字面量、布尔或数组，原样输出。
_QUOTED_FIELDS = frozenset({"title", "summary", "image"})

# 摘要截断长度（字符数）。列表页与 SEO 摘要，超长截断加省略号。
SUMMARY_MAX_CHARS = 120

# 「摘要」节的标题写法（大小写不敏感），供 summary 提取定位。
_SUMMARY_HEADING = re.compile(r"^#{1,6}\s*(摘要|summary)\s*$", re.IGNORECASE)

# 任意级别的 Markdown 标题行。
_ANY_HEADING = re.compile(r"^#{1,6}\s")

# H1 标题行（详情页自行渲染 h1，故正文里的 H1 要剥掉）。
_H1_HEADING = re.compile(r"^#\s+(.+?)\s*$")

# 日期部分（created 可能是 `2026-04-02` 或 `2026-04-02T09:30:00`）。
_DATE_PART = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# diff 状态占位（未过判定/未审核的条目不落盘）。
DIFF_BLOCKED = "blocked"

# diff 状态：目标已存在且内容不同，拒绝覆盖（E_CONFLICT）。
DIFF_CONFLICT = "conflict"


class PromoteError(Exception):
    """导入前置条件不满足（清单非法、源文件缺失、转换失败、slug 非法等）。

    敏感扫描命中**不走**本异常——它是一条独立的、带退出码 2 的中止路径。
    """


@dataclass
class ItemReport:
    """单个清单条目的处理结果。只含元数据，绝不含源文件内容。"""

    source: str
    route: str
    type: str
    reviewed: bool
    allowed: bool           # 放行判定（policy）结果
    reason: str             # 可读原因（来自 policy、清单门或冲突判定）
    scan_findings: int      # 敏感扫描命中数（未放行条目恒为 0）
    output: str | None      # 相对 content_root 的输出路径；未产出为 None
    diff: str               # added / unchanged / conflict / blocked
    slug: str | None        # route 末段归一化后的 slug；未落盘为 None
    collection: str | None  # 目标 collection 目录；未落盘为 None
    images: list[str] = field(default_factory=list)  # 相对 image_root 的图片路径
    image: str | None = None  # 写入 frontmatter 的封面图路径（/img/...）；无图为 None


@dataclass
class PromoteReport:
    """整次导入的结果摘要（即 promote-report.json 的内容）。"""

    mode: str                                # "dry-run" / "write"
    aborted: bool
    abort_reason: str | None
    items: list[ItemReport] = field(default_factory=list)
    outputs: dict[str, list[str]] = field(default_factory=dict)

    def to_json(self) -> str:
        return json.dumps(asdict(self), ensure_ascii=False, indent=2, sort_keys=False)


# =========================================================================
# 主流程
# =========================================================================


def run_promote(
    manifest_path: str | Path,
    source_root: str | Path,
    content_root: str | Path = CONTENT_ROOT,
    public_root: str | Path = PUBLIC_ROOT,
    dry_run: bool = True,
) -> PromoteReport:
    """执行一次存量导入，返回报告。

    manifest_path: 发布清单路径（publish-manifest.json）。
    source_root:   vault 根目录（合成 fixture 目录；绝不指向真实主库）。
    content_root:  正文写入根（默认 src/content/）。
    public_root:   静态资源写入根（默认 public/，图片落其下 img/<slug>/）。
    dry_run:       True 时不写任何文件，报告打印到 stdout。

    抛 PromoteError 表示前置条件失败（退出码 1）；敏感扫描命中不抛异常，
    而是返回 aborted=True 的报告（退出码 2）。
    """
    source_root = Path(source_root)
    content_root = Path(content_root)
    public_root = Path(public_root)

    try:
        items = load_manifest(manifest_path)
        rules = load_rules()
    except (ManifestError, RuleError) as exc:
        raise PromoteError(str(exc)) from exc

    # ---- 第 ① ② 步：逐条判定，读已放行条目的源文件 ----
    prepared = _prepare_items(items, source_root)

    # ---- 第 ③ 步：对已放行条目做敏感扫描（整批扫描，命中即整体中止）----
    total_findings = 0
    for entry in prepared:
        if entry.report.allowed and entry.text is not None:
            findings = scan_text(entry.text, rules)
            entry.report.scan_findings = len(findings)
            total_findings += len(findings)

    aborted = total_findings > 0
    abort_reason: str | None = None
    if aborted:
        abort_reason = (
            f"敏感扫描命中 {total_findings} 处，导入整体中止，未写入任何内容文件。"
            f"（扫描仅覆盖已配置模式，不能替代人工终审）"
        )

    report = PromoteReport(
        mode="dry-run" if dry_run else "write",
        aborted=aborted,
        abort_reason=abort_reason,
    )

    # ---- 第 ④⑤⑥ 步：仅在未中止时做转换、字段映射与落盘 ----
    if not aborted:
        _promote_allowed(prepared, report, content_root, public_root, source_root, dry_run)

    report.items = [entry.report for entry in prepared]
    return report


@dataclass
class _Prepared:
    """一条待处理条目的中间态：清单项 + 判定结果 + 源文本（未放行时为 None）。"""

    item: ManifestItem
    report: ItemReport
    text: str | None


@dataclass
class _Staged:
    """一条已通过全部前置检查、等待落盘的条目（两阶段之间的载体）。"""

    entry: _Prepared
    target: Path
    text: str
    # (源路径, 相对 image_root 的路径, 已剥离 GPS 的字节)。
    images: list[tuple[Path, str, bytes]]


def _prepare_items(items: list[ManifestItem], source_root: Path) -> list[_Prepared]:
    """对每条清单项跑判定，并读取已放行条目的源文件。

    未放行条目**不读源文件**——既不读，就不可能把私有内容带进内存或日志。
    front matter 必须走 `sync._parse_front_matter`：policy 的入参解析器只能有一份。
    """
    prepared: list[_Prepared] = []
    for item in items:
        try:
            source_file = sync._resolve_source(source_root, item.source)
        except sync.SyncError as exc:
            raise PromoteError(str(exc)) from exc

        if not item.reviewed:
            report = ItemReport(
                source=item.source,
                route=item.route,
                type=item.type,
                reviewed=False,
                allowed=False,
                reason="清单未审核（reviewed: false），不得发布",
                scan_findings=0,
                output=None,
                diff=DIFF_BLOCKED,
                slug=None,
                collection=None,
            )
            prepared.append(_Prepared(item, report, None))
            continue

        try:
            text = sync._read_source(source_file, item.source)
        except sync.SyncError as exc:
            raise PromoteError(str(exc)) from exc
        front_matter = sync._parse_front_matter(text)
        decision = decide(item.source, front_matter)

        report = ItemReport(
            source=item.source,
            route=item.route,
            type=item.type,
            reviewed=True,
            allowed=decision.allowed,
            reason=decision.reason,
            scan_findings=0,
            output=None,
            diff=DIFF_BLOCKED if not decision.allowed else "pending",
            slug=None,
            collection=None,
        )
        prepared.append(_Prepared(item, report, text if decision.allowed else None))
    return prepared


def _promote_allowed(
    prepared: list[_Prepared],
    report: PromoteReport,
    content_root: Path,
    public_root: Path,
    source_root: Path,
    dry_run: bool,
) -> None:
    """对已放行条目做语法转换、字段映射与落盘（dry-run 时只算不写）。

    route_map 只含**已放行**条目：文章名（文件名主干）→ 路由。目标未放行的
    wikilink 会被 convert.py 记为 error，从而使本次导入失败——绝不静默降级。

    两阶段：先把全部条目转换/映射/冲突判定完（任一条失败即抛 PromoteError，
    此时尚未写任何文件），再统一落盘。避免「导入到一半失败」留下部分产物，
    与「命中即整体中止」同一取向。

    与 sync.py 的差异（有意为之）
        slug 取 route 末段而非整条 route 连字符化：本站集合是 `<slug>.md` 拍平
        结构，图片目录也要与 rollback.ts 的 `public/img/<slug>/` 对齐；
        sync.py 的 staging 是 `route/index.md` 层级结构，故用连字符化目录名。
    """
    route_map = {
        sync._article_name(entry.item.source): entry.item.route
        for entry in prepared
        if entry.report.allowed
    }

    # 阶段 ①：转换全部条目，收集待写文件。
    staged: list[_Staged] = []
    # 批内目标 → 源路径：slug 撞车时后者会覆盖前者，必须先拦下。
    claimed: dict[str, str] = {}
    conflicts: list[str] = []

    for entry in prepared:
        if not entry.report.allowed or entry.text is None:
            continue

        slug = _slug_of_route(entry.item.route)
        collection = _collection_of_type(entry.item.type)
        output_rel = f"{collection}/{slug}.md"

        if output_rel in claimed:
            raise PromoteError(
                f"本批目标重复：{output_rel}（{claimed[output_rel]!r} 与 "
                f"{entry.item.source!r} 的 route 末段相同，slug 撞车）"
            )
        claimed[output_rel] = entry.item.source

        # 剥掉 vault front matter 与正文 H1（详情页自行渲染 h1）。
        body = _strip_front_matter(entry.text)
        title, body = _extract_title(body, entry.item.source)

        # 图片：只收**本条目正文已放行引用**的图（铁律 6）。
        # 逐条目构建映射与字节：同名图片被两篇引用时各自落到自己的 slug 目录，
        # 避免后写者覆盖先写者的字节。
        image_map, images = _build_image_map(body, source_root, slug)
        first_image = IMAGE_PATTERN.search(body)
        image_field = image_map.get(first_image.group(1).strip()) if first_image else None

        result = convert.convert_text(body, route_map, image_map)
        if not result.ok:
            raise PromoteError(
                f"语法转换失败（{entry.item.source}）：" + "；".join(result.errors)
            )
        converted = result.text

        front_matter = sync._parse_front_matter(entry.text)
        text = _render_entry(
            title=title,
            date=_date_of(front_matter, entry.item.source),
            content_type=entry.item.type,
            summary=_extract_summary(converted, entry.item.source),
            tags=_tags_of(front_matter),
            image=image_field,
            body=converted,
        )

        entry.report.slug = slug
        entry.report.collection = collection
        entry.report.images = [site_rel for _src, site_rel, _bytes in images]
        entry.report.image = image_field

        # 冲突判定：目标已存在且内容不同 → 拒绝覆盖（保护手写内容）。
        target = content_root / collection / f"{slug}.md"
        existing = _read_existing(target)
        if existing is not None and existing != text:
            entry.report.diff = DIFF_CONFLICT
            entry.report.reason = (
                f"{entry.report.reason}；目标已存在且内容不同，拒绝覆盖"
                f"（E_CONFLICT，保护 src/content 内的手写内容）"
            )
            entry.report.slug = None
            entry.report.collection = None
            entry.report.images = []
            entry.report.image = None
            conflicts.append(output_rel)
            continue

        entry.report.output = output_rel
        entry.report.diff = "unchanged" if existing is not None else "added"
        staged.append(_Staged(entry, target, text, images))

    # 阶段 ②：比对与落盘（dry-run 时只报告不写）。
    added: list[str] = []
    unchanged: list[str] = []
    images_added: list[str] = []
    images_unchanged: list[str] = []

    for item in staged:
        if item.entry.report.diff == "unchanged":
            unchanged.append(item.entry.report.output or "")
        else:
            added.append(item.entry.report.output or "")

        if not dry_run:
            item.target.parent.mkdir(parents=True, exist_ok=True)
            item.target.write_text(item.text, encoding="utf-8")

    for item in staged:
        for _source_path, site_rel, stripped in item.images:
            target = public_root / site_rel
            if target.exists() and target.read_bytes() == stripped:
                images_unchanged.append(site_rel)
                continue
            images_added.append(site_rel)
            if not dry_run:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(stripped)

    report.outputs = {
        "added": sorted(added),
        "unchanged": sorted(unchanged),
        "conflict": sorted(conflicts),
        "images_added": sorted(images_added),
        "images_unchanged": sorted(images_unchanged),
    }


# =========================================================================
# 字段映射（vault front matter 四字段 → 站点 schema 六字段）
# =========================================================================


def _render_entry(
    title: str,
    date: str,
    content_type: str,
    summary: str,
    tags: list[str],
    image: str | None,
    body: str,
) -> str:
    """拼出最终落盘的 Markdown：front matter + 转换后正文。

    字符串用 JSON 双引号形式输出——JSON 字符串是合法的 YAML 流式标量，
    与手迁样板（covey-seven-habits.md）的 `title: "..."` 写法一致，
    且天然正确处理引号、反斜杠与控制字符转义。
    """
    values: dict[str, Any] = {
        "title": title,
        "date": date,
        "type": content_type,
        "summary": summary,
        "tags": tags,
        "publish": True,
        "draft": False,
    }
    if image is not None:
        values["image"] = image

    lines = ["---"]
    for key in _FRONT_MATTER_FIELD_ORDER:
        if key not in values:
            continue
        lines.append(f"{key}: {_yaml_value(key, values[key])}")
    lines.append("---")
    return "\n".join(lines) + "\n\n" + body.lstrip("\n")


def _yaml_value(key: str, value: Any) -> str:
    """按字段语义把 Python 值序列化为 YAML（零依赖）。

    自由文本（title/summary/image）加引号：内容含引号、反斜杠、冒号或前导空格时
    引号是必需的，转义借 json 的规则——JSON 字符串是合法的 YAML 流式标量，
    与手迁样板（covey-seven-habits.md）的 `title: "..."` 一致，不必自己写一套
    YAML 转义。date 是已校验的 YYYY-MM-DD，type 是受控枚举，二者原样输出。
    """
    if key in _QUOTED_FIELDS:
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, list):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def _date_of(front_matter: dict[str, Any], source: str) -> str:
    """`created` → `date`：原样保留日期部分（`2026-04-02T09:30:00` → `2026-04-02`）。

    站点 schema 的 date 为 z.coerce.date() 必填，取不到就报错而不是猜一个值——
    「猜一个发布日期」会静默改变文章排序与 RSS，比导入失败更难发现。
    """
    raw = front_matter.get("created")
    if not isinstance(raw, str) or not raw.strip():
        raise PromoteError(
            f"字段映射失败（{source}）：front matter 缺少 created，"
            f"无法生成站点 schema 必填的 date"
        )
    date_part = re.split(r"[T ]", raw.strip(), maxsplit=1)[0]
    if not _DATE_PART.match(date_part):
        raise PromoteError(
            f"字段映射失败（{source}）：created 的日期部分 {date_part!r} "
            f"不是 YYYY-MM-DD 形式"
        )
    return date_part


def _tags_of(front_matter: dict[str, Any]) -> list[str]:
    """vault `tags`（数组或逗号字符串）→ 站点 tags 数组。

    sync 的 front matter 解析器只识别标量，故 `tags: ["a", "b"]` 会以字符串形式
    到达这里；两种写法都要能收敛成同一份数组，缺省为空数组。
    """
    raw = front_matter.get("tags")
    if raw is None:
        return []
    if isinstance(raw, list):
        items = [str(item) for item in raw]
    elif isinstance(raw, str):
        inner = raw.strip()
        if inner.startswith("[") and inner.endswith("]"):
            inner = inner[1:-1]
        items = [segment.strip().strip('"').strip("'") for segment in inner.split(",")]
    else:
        items = [str(raw)]
    return [tag for tag in (item.strip() for item in items) if tag]


def _extract_summary(body: str, source: str) -> str:
    """正文 → `summary`：优先「摘要」节首段，否则首个非空非标题段；截断约 120 字。

    列表页与 SEO 都用这个字段，故必须非空——取不到就报错，让维护者补一节
    「摘要」或人工填 front matter，而不是悄悄产出一条空摘要。
    """
    paragraph = _first_paragraph(_summary_section(body)) or _first_prose_paragraph(body)
    if not paragraph:
        raise PromoteError(
            f"字段映射失败（{source}）：正文既无「摘要」节首段，"
            f"也无可用正文段落，无法生成必填的 summary"
        )
    return _truncate(paragraph)


def _summary_section(body: str) -> str:
    """取出「摘要」节（`## 摘要`）到下一个标题之间的文本；无该节返回空串。"""
    lines = body.split("\n")
    start: int | None = None
    for index, line in enumerate(lines):
        if _SUMMARY_HEADING.match(line.strip()):
            start = index + 1
            break
    if start is None:
        return ""
    collected: list[str] = []
    for line in lines[start:]:
        if _ANY_HEADING.match(line):
            break
        collected.append(line)
    return "\n".join(collected)


def _first_prose_paragraph(body: str) -> str:
    """首个非空、非标题、非图片的段落（跳过开头的标题与配图）。"""
    block: list[str] = []
    for line in body.split("\n"):
        stripped = line.strip()
        if not stripped:
            if block:
                break
            continue
        if _ANY_HEADING.match(stripped) or stripped.startswith("!["):
            if block:
                break
            continue
        block.append(line)
    return _first_paragraph("\n".join(block))


def _first_paragraph(text: str) -> str:
    """取文本的第一个段落（以空行分隔），折叠为单行。"""
    block: list[str] = []
    for line in text.split("\n"):
        if not line.strip():
            if block:
                break
            continue
        block.append(line.strip())
    return " ".join(block).strip()


def _truncate(text: str) -> str:
    """折叠空白并按字符数截断，超长加省略号。"""
    collapsed = re.sub(r"\s+", " ", text).strip()
    if len(collapsed) <= SUMMARY_MAX_CHARS:
        return collapsed
    return collapsed[:SUMMARY_MAX_CHARS].rstrip() + "…"


def _extract_title(body: str, source: str) -> tuple[str, str]:
    """正文首个 `# H1` → title，并把该行从正文剥掉；无 H1 则取文件名主干。

    剥掉 H1 是因为详情页自行渲染 h1（手迁样板 src/content/notes/covey-seven-habits.md
    即如此：正文从 `## 摘要` 开始，标题在 front matter）。留着会渲染出两个 H1。
    """
    lines = body.split("\n")
    for index, line in enumerate(lines):
        match = _H1_HEADING.match(line)
        if match:
            title = match.group(1).strip()
            remaining = "\n".join(lines[:index] + lines[index + 1 :])
            return title, remaining
    return Path(source).stem, body


def _strip_front_matter(text: str) -> str:
    """去掉开头的 `--- ... ---` 块，返回正文。

    与 sync._parse_front_matter 同一套边界判定（首行必须是 `---`，遇到下一个
    `---` 行即闭合），保证「policy 看到的 front matter」与「这里剥掉的块」
    永远是同一段字节。未闭合时视为整篇都是 front matter、无正文。
    """
    lines = text.split("\n")
    if not lines or lines[0].strip() != "---":
        return text
    for index in range(1, len(lines)):
        if lines[index].strip() == "---":
            return "\n".join(lines[index + 1 :])
    return ""


# =========================================================================
# 路径推导（镜像 tools/admin：rollback.ts 的 slug 白名单 + shared/types.ts 的映射）
# =========================================================================


def _slug_of_route(route: str) -> str:
    """路由 → slug：取末段（`/notes/sample-note-a/` → `sample-note-a`）。

    拒绝 `..` 与空段，防止路由把产物写到 content_root 之外。
    """
    segments = [seg for seg in route.replace("\\", "/").split("/") if seg not in ("", ".")]
    if any(seg == ".." for seg in segments):
        raise PromoteError(f"路由非法（含上级回溯）：{route!r}")
    if not segments:
        raise PromoteError(f"路由非法（无路径段）：{route!r}")
    return _normalize_slug(segments[-1])


def _normalize_slug(slug: str) -> str:
    """校验并归一化 slug；非法抛 PromoteError。

    字符白名单与长度上限镜像 tools/admin/scripts/rollback.ts 的 normalizeSlug
    （TS 为源）。写进 src/content/<collection>/<slug>.md 的名字必须同时满足
    「发布端能写」与「撤回端能删」——两端各一份规则就会漂移。
    """
    if not slug:
        raise PromoteError("slug 不能为空（route 末段缺失）")
    if len(slug) > MAX_SLUG_LENGTH:
        raise PromoteError(f"slug 超长（> {MAX_SLUG_LENGTH}）：{slug[:20]}…")
    if not SLUG_PATTERN.match(slug):
        raise PromoteError(
            f"slug 形态非法：{slug!r}"
            f"（只允许字母/数字/连字符/下划线/点，且不能以点开头）"
        )
    return slug


def _collection_of_type(content_type: str) -> str:
    """内容类型 → collection 目录；未知类型抛 PromoteError。

    manifest.load_manifest 已校验 type ∈ ALLOWED_TYPES，这里再拦一次是纵深：
    run_promote 也可被测试或其它调用方以手工构造的 ManifestItem 直接调用。
    """
    collection = COLLECTION_BY_TYPE.get(content_type)
    if collection is None:
        allowed = "、".join(COLLECTION_BY_TYPE)
        raise PromoteError(f"未知内容类型：{content_type!r}（只能是 {allowed}）")
    return collection


def _read_existing(target: Path) -> str | None:
    """读取已存在的目标文件内容；不存在返回 None，读不到按冲突处理。

    读不到（权限/编码）时返回哨兵空串而非 None——「无法证明相同」就不能覆盖，
    与 tools/admin/server/publish.ts 的 hasConflict 同一取向。
    """
    if not target.exists():
        return None
    try:
        return target.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return ""


# =========================================================================
# 图片管线（铁律 6：只收正文已放行引用，且必经 EXIF 剥离）
# =========================================================================


def _build_image_map(
    body: str,
    source_root: Path,
    slug: str,
) -> tuple[dict[str, str], list[tuple[Path, str, bytes]]]:
    """扫描正文 `![[...]]`，构建 {图片名: /img/<slug>/<原名>} 并预剥离字节。

    两件事在这里一次做完：
      1. 建映射（供 convert_text 重写 Markdown 图片语法）；
      2. 把每张图读入内存并剥离 GPS——解析失败/格式不支持在此抛 PromoteError，
         让本次导入在「还没写任何文件」时就失败（fail-closed）。

    图片名取原名（不去目录前缀）：与 admin 发布通道的 `public/img/<slug>/<原名>`
    约定对齐，作者对账最直观；目录穿越由 sync._safe_image_name 拦下。
    """
    names = sorted({match.group(1).strip() for match in IMAGE_PATTERN.finditer(body)})
    image_map: dict[str, str] = {}
    images: list[tuple[Path, str, bytes]] = []
    for name in names:
        source_path = sync._resolve_image(source_root, name)
        site_rel = f"img/{slug}/{sync._safe_image_name(name)}"
        image_map[name] = f"/{site_rel}"
        stripped, _report = _strip_image(source_path)
        images.append((source_path, site_rel, stripped))
    return image_map, images


def _strip_image(source_path: Path) -> tuple[bytes, ExifReport]:
    """读源图 → 剥离 GPS。任何不可解析都转成 PromoteError（导入中止）。

    绝不静默放行：解析不出结构的元数据段，无法证明它不含定位信息；
    而这种字节一旦写进站点仓库就不可撤回（TM-008）。
    """
    try:
        return sync._strip_image(source_path)
    except sync.SyncError as exc:
        raise PromoteError(str(exc)) from exc


# =========================================================================
# 候选扫描（--propose：草稿清单，供人工勾选）
# =========================================================================


def run_propose(source_root: str | Path) -> dict[str, Any]:
    """扫公开候选目录，输出草稿清单（reviewed 全 false）+ wikilink 候选清单。

    不写任何文件。纪律：先 decide，**放行才读正文**——未放行的候选只读
    front matter 块，正文连内存都不进（与 sync.py「未放行不读源文件」同向）。

    wikilink_candidates 的用途：convert.py 对「目标未放行」的 wikilink 是报错
    而非静默降级（E_CONVERT），因此批量导入前须知道每篇引用了哪些**同为候选**
    的文章，人工一并勾选，避免整批被一条链挡下。
    """
    root = Path(source_root)
    if not root.is_dir():
        raise PromoteError(f"源目录不存在：{root}")

    candidates = _scan_candidates(root)
    stems = {Path(rel).stem for rel, _path in candidates}

    entries: list[dict[str, Any]] = []
    blocked: list[dict[str, Any]] = []
    for rel, path in candidates:
        front_matter_text = _read_front_matter_block(path)
        if front_matter_text is None:
            blocked.append({"source": rel, "reason": "front matter 无法读取（非 UTF-8 或不可读）"})
            continue
        decision = decide(rel, sync._parse_front_matter(front_matter_text))
        if not decision.allowed:
            blocked.append({"source": rel, "reason": decision.reason})
            continue

        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as exc:
            blocked.append({"source": rel, "reason": f"正文无法读取：{exc}"})
            continue

        targets = sorted(
            {match.group(1).strip() for match in convert.WIKILINK_PATTERN.finditer(text)}
        )
        title, _body = _extract_title(_strip_front_matter(text), rel)
        entries.append(
            {
                "source": rel,
                "reason": decision.reason,
                "title": title,
                "wikilink_candidates": [target for target in targets if target in stems],
                "draft": {"source": rel, "route": "", "type": "note", "reviewed": False},
            }
        )

    return {
        "mode": "propose",
        "candidates": entries,
        "blocked": blocked,
        "draft_manifest": {"items": [entry["draft"] for entry in entries]},
        "note": (
            "草稿清单：route 待人工填写（须以 / 开头，末段即 slug），"
            "reviewed 恒为 false——逐篇人工终审后才可置 true 并并入 publish-manifest.json。"
            "空 route 使本清单无法被 load_manifest 加载，这是有意的：草稿不是放行入口。"
        ),
    }


def _scan_candidates(source_root: Path) -> list[tuple[str, Path]]:
    """列出公开候选目录下的全部 Markdown，返回 (相对路径, 绝对路径)，按路径排序。

    复用 policy.DEFAULT_PUBLIC_PREFIXES：目录默认值表只有一份，propose 不会
    另列一套「看起来公开」的目录。未知目录一律不扫（deny-by-default）。
    """
    found: list[tuple[str, Path]] = []
    for prefix in DEFAULT_PUBLIC_PREFIXES:
        base = source_root / Path(*prefix.split("/"))
        if not base.is_dir():
            continue
        for path in base.rglob("*.md"):
            if path.is_file():
                found.append((path.relative_to(source_root).as_posix(), path))
    return sorted(found, key=lambda pair: pair[0])


def _read_front_matter_block(path: Path) -> str | None:
    """只读 front matter 块（到闭合 `---` 为止），**不读正文**。

    返回 None 表示无法读取（不存在/非 UTF-8）——调用方必须按拒绝处理，
    不能因为读不到就默认放行。
    """
    try:
        with path.open("r", encoding="utf-8") as handle:
            first = handle.readline()
            if first.strip() != "---":
                return ""
            block = [first]
            for line in handle:
                block.append(line)
                if line.strip() == "---":
                    break
            return "".join(block)
    except (OSError, UnicodeDecodeError):
        return None


# =========================================================================
# 报告输出
# =========================================================================


def _emit_report(report: PromoteReport, report_path: Path, dry_run: bool) -> None:
    """输出报告：dry-run 打印到 stdout；否则写 promote-report.json。"""
    payload = report.to_json()
    if dry_run:
        print(payload)
        return
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(payload, encoding="utf-8")


# =========================================================================
# CLI
# =========================================================================


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="promote.py",
        description=(
            "存量导入最后一跳：vault → src/content（字段映射 + 拍平落盘 + 冲突保护）。"
            "判定/扫描/转换全部复用 sync 流水线的既有模块。默认 dry-run 只出报告。"
        ),
    )
    parser.add_argument("--manifest", help="发布清单路径（publish-manifest.json）；--propose 时不需要")
    parser.add_argument("--source-root", required=True, help="vault 根目录（合成 fixture 目录）")
    parser.add_argument(
        "--report",
        default=str(DEFAULT_REPORT_PATH),
        help=f"报告文件路径（--write 时写入；默认 {DEFAULT_REPORT_PATH.name} 于 data/）",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--dry-run",
        action="store_true",
        help="只计算并打印报告，不写入任何文件（默认）",
    )
    mode.add_argument(
        "--write",
        action="store_true",
        help="真实落盘 src/content/<collection>/<slug>.md 与 public/img/<slug>/",
    )
    parser.add_argument(
        "--propose",
        action="store_true",
        help=(
            "扫公开候选目录并输出草稿清单（reviewed 全 false）与 wikilink 候选，"
            "不写任何文件；此时忽略 --manifest"
        ),
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI 入口。返回退出码：0 成功；2 敏感命中整批中止；1 其他错误。"""
    args = _build_parser().parse_args(argv)
    dry_run = not args.write

    if args.propose:
        try:
            payload = run_propose(args.source_root)
        except PromoteError as exc:
            print(f"候选扫描失败：{exc}", file=sys.stderr)
            return EXIT_ERROR
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return EXIT_OK

    if not args.manifest:
        print("导入失败：缺少 --manifest（发布清单是 deny-by-default 唯一放行入口）", file=sys.stderr)
        return EXIT_ERROR

    try:
        report = run_promote(
            manifest_path=args.manifest,
            source_root=args.source_root,
            content_root=CONTENT_ROOT,
            public_root=PUBLIC_ROOT,
            dry_run=dry_run,
        )
    except PromoteError as exc:
        print(f"导入失败：{exc}", file=sys.stderr)
        return EXIT_ERROR

    _emit_report(report, Path(args.report), dry_run)

    if report.aborted:
        print(f"导入中止：{report.abort_reason}", file=sys.stderr)
        return EXIT_ABORTED

    summary = report.outputs
    print(
        f"导入完成（{report.mode}）："
        f"新增 {len(summary.get('added', []))}、"
        f"未变 {len(summary.get('unchanged', []))}、"
        f"冲突未覆盖 {len(summary.get('conflict', []))}；"
        f"图片新增 {len(summary.get('images_added', []))}、"
        f"图片未变 {len(summary.get('images_unchanged', []))}。"
        f"报告：{args.report if not dry_run else 'stdout'}",
        file=sys.stderr,
    )
    return EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
