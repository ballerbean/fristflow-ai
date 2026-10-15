"""同步流水线最小闭环（三层防线的端到端串联）。

设计依据：
    docs/需求文档.md 9.3 三层防线、12.3 关键断言对象（以「站点仓库内容」为断言对象）；
    docs/设计文档.md 11 安全回归测试（私有测试文章的唯一标记不出现在 staging、
    构建产物、日志与部署预览）。

威胁定位：
    TM-001（critical）——私有工作内容经发布流程泄露且不可撤回。
    TM-010（medium）——部署预览泄露（预览产物与正式产物同源，故同样以 staging 为断言对象）。

本模块把 T08/T09/T10 三道工序串成一条流水线，串行执行、任一步失败即整体中止：

    ① 读清单（manifest.py）      deny-by-default 唯一放行入口
    ② 放行判定（policy.py）      目录默认值 + front matter 覆盖；私有内容在此被拦下
    ③ 读源文件 + 敏感扫描（scanner.py）  放行条目读入后立即扫描，命中即整体中止
    ④ 语法转换（convert.py）     只转换目标已放行的 wikilink / 图片
    ⑤ 落盘 staging              仅在全部条目通过后才写入

为什么「命中即整体中止」而不是「跳过命中篇、继续发布其余」
    若跳过命中篇继续发布，则一次同步会产出「部分发布」的产物：读者看到的是
    残缺但看似正常的站点，维护者却拿到一个退出码 0 的「成功」。中止使失效
    方向指向「本次不发布」——响亮、可恢复，与 policy.py 的 deny-by-default、
    convert.py 的「报错优于死链」同一取向。

安全约束
    - 源文件只从 `--source-root` 指向的目录读取；默认与测试均指向合成 fixture，
      绝不读真实主库（C:\\Obsidian_知识库）。
    - 报告与日志只含路径、路由、判定原因与命中计数，**绝不回显源文件内容**——
      扫描日志本身也不可撤回（见 scanner.py 脱敏铁律）。
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

# 允许作为脚本直接运行（python scripts/publish/sync.py），也可被测试 import。
sys.path.insert(0, str(Path(__file__).parent))

from convert import IMAGE_PATTERN, convert_text  # noqa: E402
from exif import ExifError, ExifReport, strip_gps  # noqa: E402
from manifest import ManifestError, ManifestItem, load_manifest  # noqa: E402
from policy import decide  # noqa: E402
from scanner import RuleError, load_rules, scan_text  # noqa: E402

# 退出码：0 全部成功；2 敏感扫描命中（同步中止）；1 用法/清单/源文件等错误。
EXIT_OK = 0
EXIT_ABORTED = 2
EXIT_ERROR = 1

# 报告文件名（写入 --out 目录，dry-run 时仅打印到 stdout）。
REPORT_NAME = "publish-report.json"

# 转换后内容在 staging 中的落地文件名。
OUTPUT_FILE_NAME = "index.md"

# 未通过放行判定 / 未审核 / 未转换 的条目，diff 状态占位。
DIFF_BLOCKED = "blocked"


class SyncError(Exception):
    """同步前置条件不满足（清单非法、源文件缺失、转换失败等）。

    敏感扫描命中**不走**本异常——它是一条独立的、带退出码 2 的中止路径。
    """


@dataclass
class ItemReport:
    """单个清单条目的处理结果。只含元数据，绝不含源文件内容。"""

    source: str
    route: str
    type: str
    reviewed: bool
    allowed: bool          # 放行判定（policy）结果
    reason: str            # 可读原因（来自 policy 或清单门）
    scan_findings: int     # 敏感扫描命中数（未放行条目恒为 0）
    output: str | None     # 相对 staging 的输出路径；未产出为 None
    diff: str              # added / modified / unchanged / removed / blocked


@dataclass
class SyncReport:
    """整次同步的结果摘要（即 publish-report.json 的内容）。"""

    mode: str                                  # "dry-run" / "write"
    aborted: bool
    abort_reason: str | None
    items: list[ItemReport] = field(default_factory=list)
    outputs: dict[str, list[str]] = field(default_factory=dict)

    def to_json(self) -> str:
        return json.dumps(asdict(self), ensure_ascii=False, indent=2, sort_keys=False)


# =========================================================================
# 主流程
# =========================================================================


def run_sync(
    manifest_path: str | Path,
    source_root: str | Path,
    out_dir: str | Path,
    dry_run: bool = False,
) -> SyncReport:
    """执行一次完整同步，返回报告。

    manifest_path: publish-manifest.json 路径。
    source_root:   源文件根目录（合成 fixture 目录；绝不指向真实主库）。
    out_dir:       staging 输出目录（须被 .gitignore 忽略）。
    dry_run:       True 时不写任何文件，报告打印到 stdout。

    抛 SyncError 表示前置条件失败（退出码 1）；敏感扫描命中不抛异常，
    而是返回 aborted=True 的报告（退出码 2）。
    """
    source_root = Path(source_root)
    out_dir = Path(out_dir)

    try:
        items = load_manifest(manifest_path)
        rules = load_rules()
    except (ManifestError, RuleError) as exc:
        raise SyncError(str(exc)) from exc

    # ---- 第 ① ② 步：逐条判定，读源文件 ----
    prepared = _prepare_items(items, source_root)

    # ---- 第 ③ 步：对已放行条目做敏感扫描（整批扫描，命中即整体中止）----
    total_findings = 0
    for entry in prepared:
        if entry.item_report.allowed:
            findings = scan_text(entry.text, rules)
            entry.item_report.scan_findings = len(findings)
            total_findings += len(findings)

    aborted = total_findings > 0
    abort_reason: str | None = None
    if aborted:
        abort_reason = (
            f"敏感扫描命中 {total_findings} 处，同步整体中止，未写入任何内容文件。"
            f"（扫描仅覆盖已配置模式，不能替代人工终审）"
        )

    # ---- 第 ④ 步：仅在未中止时做语法转换 ----
    report = SyncReport(
        mode="dry-run" if dry_run else "write",
        aborted=aborted,
        abort_reason=abort_reason,
    )

    if not aborted:
        _convert_allowed(prepared, report, out_dir, source_root, dry_run)

    report.items = [entry.item_report for entry in prepared]

    # ---- 第 ⑤ 步：写报告；内容文件已在 _convert_allowed 中按 dry_run 决定 ----
    _emit_report(report, out_dir, dry_run)

    return report


@dataclass
class _Prepared:
    """一条待处理条目的中间态：清单项 + 判定结果 + 源文本（未放行时为 None）。"""

    item: ManifestItem
    item_report: ItemReport
    text: str | None


def _prepare_items(items: list[ManifestItem], source_root: Path) -> list[_Prepared]:
    """对每条清单项跑判定，并读取已放行条目的源文件。

    未放行条目**不读源文件**——既不读，就不可能把私有内容带进内存或日志。
    """
    prepared: list[_Prepared] = []
    for item in items:
        source_file = _resolve_source(source_root, item.source)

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
            )
            prepared.append(_Prepared(item, report, None))
            continue

        text = _read_source(source_file, item.source)
        front_matter = _parse_front_matter(text)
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
        )
        prepared.append(_Prepared(item, report, text if decision.allowed else None))
    return prepared


def _convert_allowed(
    prepared: list[_Prepared],
    report: SyncReport,
    out_dir: Path,
    source_root: Path,
    dry_run: bool,
) -> None:
    """对已放行条目做语法转换并落盘（dry-run 时只算不写）。

    route_map 只含**已放行**条目：文章名（文件名主干）→ 路由。目标未放行的
    wikilink 会被 convert.py 记为 error，从而使本次同步失败——绝不静默降级。

    两阶段：先把全部条目转换完（任一条失败即抛 SyncError，此时尚未写任何文件），
    再统一落盘。避免「转换到一半失败」留下部分产物，与「命中即整体中止」同一取向。

    图片（E13）：正文 `![[...]]` 引用的图片与文章走同一条两阶段纪律——先在内存中
    完成「扫描引用 → 解析真实路径 → 剥离 GPS」，全部成功后才随文章一起落盘。
    未放行条目的图片不进收集范围（来源过滤天然保证），私有配图因此零字节产出。
    """
    route_map = {
        _article_name(entry.item.source): entry.item.route
        for entry in prepared
        if entry.item_report.allowed
    }

    # 阶段 ①：转换全部条目，收集待写文件。
    pending: list[tuple[_Prepared, str, str]] = []  # (entry, rel_output, text)
    # 待写图片：(源路径, 站点相对路径, EXIF 报告)。与文章同批落盘。
    pending_images: list[tuple[Path, str, ExifReport]] = []
    for entry in prepared:
        if not entry.item_report.allowed or entry.text is None:
            continue
        # 本条目引用的图片 → {图片名: /img/<route-slug>/<原名>}。
        # 逐条目构建而非全局一张表：同名图片被两篇引用时，各自落到自己的
        # 路由目录，避免后写者覆盖先写者的字节。
        image_map = _build_image_map(entry, source_root, report)
        result = convert_text(entry.text, route_map, image_map=image_map)
        if not result.ok:
            raise SyncError(
                f"语法转换失败（{entry.item.source}）：" + "；".join(result.errors)
            )
        pending.append((entry, _route_to_output(entry.item.route), result.text))
        # 图片字节此刻已在内存中剥好（_build_image_map 内部完成），
        # 但按两阶段纪律先攒着，等全部条目转换成功再落盘。
        pending_images.extend(_collect_image_writes(entry, image_map, source_root, report))

    # 阶段 ②：比对与落盘。
    existing = _existing_outputs(out_dir) if out_dir.exists() else {}
    produced: set[str] = set()
    added: list[str] = []
    modified: list[str] = []
    unchanged: list[str] = []

    for entry, rel_output, text in pending:
        produced.add(rel_output)
        entry.item_report.output = rel_output

        previous = existing.get(rel_output)
        if previous is None:
            entry.item_report.diff = "added"
            added.append(rel_output)
        elif previous == text:
            entry.item_report.diff = "unchanged"
            unchanged.append(rel_output)
        else:
            entry.item_report.diff = "modified"
            modified.append(rel_output)

        if not dry_run:
            target = out_dir / rel_output
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text, encoding="utf-8")

    # 清理旧产物：staging 里存在、但本次未产出的 .md（dry-run 只报告不删）。
    removed = sorted(
        rel for rel in existing if rel.endswith(OUTPUT_FILE_NAME) and rel not in produced
    )
    if removed and not dry_run:
        for rel in removed:
            (out_dir / rel).unlink(missing_ok=True)

    # 图片落盘：与文章同一批、同一 dry_run 开关。字节已在阶段 ① 剥好 GPS，
    # 这里只做拷贝，不再触碰元数据。
    image_added: list[str] = []
    image_unchanged: list[str] = []
    for source_path, site_rel, _report in pending_images:
        target = out_dir / site_rel
        stripped = _strip_image_file(source_path)
        if target.exists() and target.read_bytes() == stripped:
            image_unchanged.append(site_rel)
            continue
        image_added.append(site_rel)
        if not dry_run:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(stripped)

    report.outputs = {
        "added": sorted(added),
        "modified": sorted(modified),
        "unchanged": sorted(unchanged),
        "removed": removed,
        "images_added": sorted(image_added),
        "images_unchanged": sorted(image_unchanged),
    }


# =========================================================================
# 图片管线（E13）
# =========================================================================


def _build_image_map(
    entry: _Prepared,
    source_root: Path,
    report: SyncReport,
) -> dict[str, str]:
    """扫描本条目正文的 `![[...]]`，构建 {图片名: 站点路径} 并预剥离字节。

    两件事在这里一次做完：
      1. 建映射（供 convert_text 重写 Markdown 图片语法）；
      2. 把每张图读入内存并剥离 GPS——解析失败/格式不支持在此抛 SyncError，
         让本次同步在「还没写任何文件」时就失败（fail-closed）。

    只处理**已放行**条目：调用方已保证 entry.text 非 None 即 entry 已放行。
    私有条目的图片名根本不会出现在这里，也就不可能被解析或拷贝。
    """
    if entry.text is None:
        return {}

    names = sorted({m.group(1).strip() for m in IMAGE_PATTERN.finditer(entry.text)})
    if not names:
        return {}

    slug = _route_slug(entry.item.route)
    image_map: dict[str, str] = {}
    for name in names:
        source_path = _resolve_image(source_root, name)
        site_rel = f"img/{slug}/{_safe_image_name(name)}"
        image_map[name] = f"/{site_rel}"
        # 立即剥离一次：既验证「这张图能被安全处理」，也让失败尽早发生。
        _strip_image_file(source_path)
    return image_map


def _collect_image_writes(
    entry: _Prepared,
    image_map: dict[str, str],
    source_root: Path,
    report: SyncReport,
) -> list[tuple[Path, str, ExifReport]]:
    """把 image_map 翻成待写清单 [(源路径, 站点相对路径, EXIF 报告)]。

    与 _build_image_map 分开是因为后者在「转换前」调用（要拿映射去重写语法），
    前者在「转换成功後」调用（确认这篇文章确实要发布才攒字节）。
    """
    writes: list[tuple[Path, str, ExifReport]] = []
    for name, site_path in image_map.items():
        source_path = _resolve_image(source_root, name)
        stripped, exif_report = _strip_image(source_path)
        writes.append((source_path, site_path.lstrip("/"), exif_report))
    return writes


def _strip_image_file(source_path: Path) -> bytes:
    """读图并剥离 GPS，返回可安全落盘的字节。失败即抛 SyncError。"""
    stripped, _ = _strip_image(source_path)
    return stripped


def _strip_image(source_path: Path) -> tuple[bytes, ExifReport]:
    """读源图 → 剥离 GPS。任何不可解析都转成 SyncError（同步中止）。

    绝不静默放行：解析不出结构的元数据段，无法证明它不含定位信息；
    而这种字节一旦写进站点仓库就不可撤回（TM-001）。
    """
    try:
        return strip_gps(source_path.read_bytes(), source_path.suffix)
    except ExifError as exc:
        raise SyncError(
            f"图片元数据无法安全剥离（{source_path.name}）：{exc}。"
            f"无法证明该图不含定位信息，本次同步中止"
        ) from exc
    except OSError as exc:
        raise SyncError(f"图片读取失败（{source_path.name}）：{exc}") from exc


def _resolve_image(source_root: Path, name: str) -> Path:
    """把 Obsidian 图片名解析为 source_root 下的真实路径。

    优先按「 vault 相对路径」精确命中（Obsidian 的 `![[folder/img.png]]` 写法），
    退化按文件名在整树搜索（`![[img.png]]` 短写法）。两条路都找不到即失败——
    不猜、不兜底，与 convert.py「报错优于死链」同一取向。
    """
    candidate = _reject_unsafe_image_name(name)
    direct = source_root / candidate
    if direct.is_file():
        return direct

    # 短写法：按文件名在全树找。同名多个时取排序后第一个，保证构建可复现。
    matches = sorted(
        p for p in source_root.rglob(candidate.name) if p.is_file()
    )
    if matches:
        return matches[0]

    raise SyncError(
        f"图片未找到：{name!r} 在源目录 {source_root} 下不存在"
        f"（既非相对路径也非可检索的文件名）"
    )


def _reject_unsafe_image_name(name: str) -> Path:
    """规范化图片名并阻止目录穿越。拒绝 `..`、绝对路径与盘符。"""
    normalized = name.replace("\\", "/")
    if not normalized or normalized.startswith("/") or ":" in normalized:
        raise SyncError(f"图片名非法（绝对路径或含盘符）：{name!r}")
    parts = [seg for seg in normalized.split("/") if seg not in ("", ".")]
    if any(seg == ".." for seg in parts):
        raise SyncError(f"图片名非法（含上级回溯）：{name!r}")
    if not parts:
        raise SyncError(f"图片名非法（空）：{name!r}")
    return Path(*parts)


def _safe_image_name(name: str) -> str:
    """取图片名的文件名部分作为落盘名（去掉 vault 目录前缀）。

    不做转写/替换：Obsidian 图片名常含中文与空格，原样保留最利于作者对账；
    URL 编码由浏览器与 Astro 在请求侧处理。此处只防目录穿越。
    """
    return _reject_unsafe_image_name(name).name


def _route_slug(route: str) -> str:
    """路由 → 图片目录名。`/notes/sample-note-a/` → `notes-sample-note-a`。

    用连字符而非斜杠：图片目录与文章目录同级会更浅，也避免与
    `notes/sample-note-a/index.md` 的层级混淆。
    """
    segments = [seg for seg in route.replace("\\", "/").split("/") if seg not in ("", ".")]
    if any(seg == ".." for seg in segments):
        raise SyncError(f"路由非法（含上级回溯）：{route!r}")
    return "-".join(segments) if segments else "root"


def _emit_report(report: SyncReport, out_dir: Path, dry_run: bool) -> None:
    """输出报告：dry-run 打印到 stdout；否则写 publish-report.json。"""
    payload = report.to_json()
    if dry_run:
        print(payload)
        return
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / REPORT_NAME).write_text(payload, encoding="utf-8")


# =========================================================================
# 辅助函数
# =========================================================================


def _resolve_source(source_root: Path, source: str) -> Path:
    """把主库相对路径解析为 source_root 下的绝对路径，并阻止目录越界。

    source 已在 manifest 层校验过格式，但此处仍显式拒绝 `..` 与绝对路径，
    避免拼接出 source_root 之外的文件（纵深防御）。
    """
    normalized = source.replace("\\", "/")
    if normalized.startswith("/") or ":" in normalized:
        raise SyncError(f"源路径非法（绝对路径或盘符）：{source!r}")
    segments = [seg for seg in normalized.split("/") if seg not in ("", ".")]
    if any(seg == ".." for seg in segments):
        raise SyncError(f"源路径非法（含上级回溯）：{source!r}")
    return source_root.joinpath(*segments)


def _read_source(path: Path, source: str) -> str:
    """读取源文件；缺失或非 UTF-8 抛 SyncError（附清单里的 source 便于定位）。"""
    try:
        return path.read_text(encoding="utf-8")
    except FileNotFoundError as exc:
        raise SyncError(f"源文件不存在：{source}（期望路径 {path}）") from exc
    except UnicodeDecodeError as exc:
        raise SyncError(f"源文件不是合法 UTF-8：{source}（{exc}）") from exc


def _parse_front_matter(text: str) -> dict[str, Any]:
    """极简 front matter 解析：仅取 `---` 块内的 `key: value` 标量。

    只服务 policy.decide 对 `publish` 布尔键的读取，故仅识别 true/false 布尔
    与其余字符串；不引入 YAML（零依赖铁律）。字符串 "true" 不视为真，避免
    YAML 式隐式真值陷阱（与 policy 的 _is_true 一致，只认布尔 True）。
    """
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}
    fm: dict[str, Any] = {}
    for line in lines[1:]:
        if line.strip() == "---":
            break
        key, sep, value = line.partition(":")
        if not sep:
            continue
        key = key.strip()
        value = value.strip()
        if value.lower() == "true":
            fm[key] = True
        elif value.lower() == "false":
            fm[key] = False
        else:
            fm[key] = value
    return fm


def _article_name(source: str) -> str:
    """文章名 = 源文件主干名，供 wikilink 目标解析（`[[文章名]]`）。"""
    return Path(source).stem


def _route_to_output(route: str) -> str:
    """路由 → staging 内的相对输出路径。

    `/notes/sample-note-a/` → `notes/sample-note-a/index.md`。
    拒绝 `..` 与盘符，防止路由把产物写到 staging 之外。
    """
    normalized = route.replace("\\", "/")
    if ":" in normalized:
        raise SyncError(f"路由非法（含盘符或 ':'）：{route!r}")
    segments = [seg for seg in normalized.split("/") if seg not in ("", ".")]
    if any(seg == ".." for seg in segments):
        raise SyncError(f"路由非法（含上级回溯）：{route!r}")
    return "/".join([*segments, OUTPUT_FILE_NAME])


def _existing_outputs(out_dir: Path) -> dict[str, str]:
    """读取 staging 中已存在的 index.md 内容，供 diff 摘要比对。

    读取失败（如非 UTF-8）时跳过该文件，不阻断同步。
    """
    found: dict[str, str] = {}
    for path in out_dir.rglob(OUTPUT_FILE_NAME):
        try:
            found[path.relative_to(out_dir).as_posix()] = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
    return found


# =========================================================================
# CLI
# =========================================================================


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="sync.py",
        description="my-site 发布同步流水线（三层防线闭环）。默认以 dry-run 报告变更。",
    )
    parser.add_argument("--manifest", required=True, help="发布清单路径（publish-manifest.json）")
    parser.add_argument("--source-root", required=True, help="源文件根目录（合成 fixture 目录）")
    parser.add_argument("--out", required=True, help="staging 输出目录（须被 .gitignore 忽略）")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="只计算并打印报告，不写入任何文件",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI 入口。返回退出码：0 成功；2 敏感命中中止；1 其他错误。"""
    args = _build_parser().parse_args(argv)

    try:
        report = run_sync(
            manifest_path=args.manifest,
            source_root=args.source_root,
            out_dir=args.out,
            dry_run=args.dry_run,
        )
    except SyncError as exc:
        print(f"同步失败：{exc}", file=sys.stderr)
        return EXIT_ERROR

    if report.aborted:
        # 报告已由 run_sync 输出（dry-run 到 stdout / 否则写文件）；
        # 这里把中止原因补到 stderr，确保 CI 日志可见。
        print(f"同步中止：{report.abort_reason}", file=sys.stderr)
        return EXIT_ABORTED

    summary = report.outputs
    print(
        f"同步完成（{report.mode}）："
        f"新增 {len(summary.get('added', []))}、"
        f"修改 {len(summary.get('modified', []))}、"
        f"未变 {len(summary.get('unchanged', []))}、"
        f"移除 {len(summary.get('removed', []))}。",
        file=sys.stderr,
    )
    return EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
