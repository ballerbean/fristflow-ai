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

from convert import convert_text  # noqa: E402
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
        _convert_allowed(prepared, report, out_dir, dry_run)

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
    dry_run: bool,
) -> None:
    """对已放行条目做语法转换并落盘（dry-run 时只算不写）。

    route_map 只含**已放行**条目：文章名（文件名主干）→ 路由。目标未放行的
    wikilink 会被 convert.py 记为 error，从而使本次同步失败——绝不静默降级。

    两阶段：先把全部条目转换完（任一条失败即抛 SyncError，此时尚未写任何文件），
    再统一落盘。避免「转换到一半失败」留下部分产物，与「命中即整体中止」同一取向。
    """
    route_map = {
        _article_name(entry.item.source): entry.item.route
        for entry in prepared
        if entry.item_report.allowed
    }

    # 阶段 ①：转换全部条目，收集待写文件。
    pending: list[tuple[_Prepared, str, str]] = []  # (entry, rel_output, text)
    for entry in prepared:
        if not entry.item_report.allowed or entry.text is None:
            continue
        result = convert_text(entry.text, route_map, image_map={})
        if not result.ok:
            raise SyncError(
                f"语法转换失败（{entry.item.source}）：" + "；".join(result.errors)
            )
        pending.append((entry, _route_to_output(entry.item.route), result.text))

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

    report.outputs = {
        "added": sorted(added),
        "modified": sorted(modified),
        "unchanged": sorted(unchanged),
        "removed": removed,
    }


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
