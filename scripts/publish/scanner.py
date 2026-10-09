"""敏感信息扫描器（同步层第二道防线，兜底误放行）。

设计依据：docs/需求文档.md 9.3 三层防线之「② 扫描层」；
docs/设计文档.md 9.1 发布安全门（命中时中止，**不输出命中全文到公共日志**）。

威胁定位：
    TM-001（critical）——私有内容经发布流程泄露且不可撤回。
    TM-003（medium）——内容格式变体（编码、图片文字）绕过正则黑名单。

定位与局限（务必阅读 docs/敏感词规则.md）
    本模块是**第二道防线**，只兜底放行判定（policy.py）的误放行。它按已配置
    的模式做正则黑名单匹配，**只能覆盖已知模式**：新客户名、新内网域名、图片
    内文字、编码变体都不会被自动识别。因此它**不能替代人工终审**——发布前
    仍须逐篇人工复核。

脱敏铁律
    命中详情只输出「规则 id + 行号 + 截断上下文」，绝不输出整行原文，也绝不
    输出命中的敏感片段本身。原因：扫描日志会进入 CI 输出与发布报告，一旦把
    敏感原文写进日志，等于把泄露从站点仓库搬到了日志里，同样不可撤回。
    做法（两阶段）：
      ① 先跑完全部规则，收集该行内**所有**命中区间；
      ② 再以命中点为中心取前后各 CONTEXT_RADIUS 字符，窗口按行边界截断，
         窗口内被任何规则命中的片段一律替换为 [已屏蔽]，换行折叠为空格。
    这样即使命中行很短、或相邻字段也是敏感值，也不会把明文带进日志。

性能与安全
    正则一律避免 `(a+)+` 型嵌套量词，防止灾难性回溯（ReDoS）。
"""

from __future__ import annotations

import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

# 命中上下文每侧的字符数上限（前后各 20）。
CONTEXT_RADIUS = 20

# 窗口内被命中的敏感片段替换为此占位，绝不回显明文。
REDACTION_MASK = "[已屏蔽]"

# CLI 退出码：0 无命中；2 有命中（同步须中止）。
EXIT_CLEAN = 0
EXIT_FINDINGS = 2

# 规则文件默认位置（与本模块同目录），便于版本化与独立审查。
DEFAULT_RULES_PATH = Path(__file__).with_name("rules.json")

# 允许的严重级别，防止 rules.json 写入错别字导致分级失效。
_ALLOWED_SEVERITIES = frozenset({"critical", "high", "medium", "low"})

# 规则 flags 字符串 → re 常量。
_FLAG_MAP = {
    "IGNORECASE": re.IGNORECASE,
    "MULTILINE": re.MULTILINE,
    "DOTALL": re.DOTALL,
}


class RuleError(Exception):
    """规则集非法（格式错、正则无法编译等）。消息须含规则 id 便于定位。"""


@dataclass(frozen=True)
class Rule:
    """一条敏感规则。

    id:          稳定标识，用于日志与回归用例；改动 id 视为破坏性变更。
    pattern:     正则源码字符串。
    flags:       编译标志（由 rules.json 的字符串列表映射而来）。
    description: 人类可读说明，说明「拦什么、为什么」。
    severity:    critical / high / medium / low。
    """

    id: str
    pattern: str
    flags: int
    description: str
    severity: str


@dataclass(frozen=True)
class Finding:
    """一次命中。

    rule_id:  命中的规则 id。
    line:     行号（从 1 开始）。
    context:  脱敏上下文——命中点前后各 CONTEXT_RADIUS 字符，窗口按行截断，
              窗口内所有命中片段已替换为 [已屏蔽]，换行已折叠为空格。
              **绝不含整行原文，也绝不含敏感片段明文**。
    severity: 继承自规则。
    """

    rule_id: str
    line: int
    context: str
    severity: str


def load_rules(path: str | Path = DEFAULT_RULES_PATH) -> list[Rule]:
    """加载并编译规则集。校验失败抛 RuleError。

    校验：顶层对象含非空 rules 数组；每条含 id/pattern/description/severity；
    pattern 能编译；flags 取值合法；severity 取值合法；id 不重复。
    """
    rules_path = Path(path)
    try:
        raw = rules_path.read_text(encoding="utf-8")
    except FileNotFoundError as exc:
        raise RuleError(f"规则文件不存在：{rules_path}") from exc

    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise RuleError(f"规则文件不是合法 JSON：{rules_path}（{exc}）") from exc

    if not isinstance(data, dict):
        raise RuleError("规则文件顶层必须是对象（含 rules 数组）")
    entries = data.get("rules")
    if not isinstance(entries, list) or not entries:
        raise RuleError("规则文件缺少非空的 rules 数组")

    seen_ids: set[str] = set()
    rules: list[Rule] = []
    for index, entry in enumerate(entries, start=1):
        rules.append(_parse_rule(entry, index, seen_ids))
    return rules


def _parse_rule(entry: object, index: int, seen_ids: set[str]) -> Rule:
    """解析并编译单条规则；index 为序号（从 1 开始）。"""
    prefix = f"第 {index} 条规则"
    if not isinstance(entry, dict):
        raise RuleError(f"{prefix}：必须是对象")

    for field in ("id", "pattern", "description", "severity"):
        if not isinstance(entry.get(field), str) or not entry[field].strip():
            raise RuleError(f"{prefix}：字段 {field} 必须是非空字符串")

    rule_id = entry["id"]
    if rule_id in seen_ids:
        raise RuleError(f"{prefix}：规则 id 重复（{rule_id}）")
    seen_ids.add(rule_id)

    severity = entry["severity"]
    if severity not in _ALLOWED_SEVERITIES:
        allowed = "、".join(sorted(_ALLOWED_SEVERITIES))
        raise RuleError(f"{prefix}（{rule_id}）：severity 非法，只能是 {allowed}")

    flags = _compile_flags(entry.get("flags", []), prefix, rule_id)

    pattern = entry["pattern"]
    try:
        re.compile(pattern, flags)
    except re.error as exc:
        raise RuleError(f"{prefix}（{rule_id}）：正则无法编译（{exc}）") from exc

    return Rule(
        id=rule_id,
        pattern=pattern,
        flags=flags,
        description=entry["description"],
        severity=severity,
    )


def _compile_flags(raw_flags: object, prefix: str, rule_id: str) -> int:
    """把 rules.json 的 flags 字符串列表映射为 re 常量位掩码。"""
    if raw_flags is None:
        return 0
    if not isinstance(raw_flags, list):
        raise RuleError(f"{prefix}（{rule_id}）：flags 必须是字符串数组")
    flags = 0
    for name in raw_flags:
        if name not in _FLAG_MAP:
            allowed = "、".join(sorted(_FLAG_MAP))
            raise RuleError(f"{prefix}（{rule_id}）：未知 flag {name!r}，只能是 {allowed}")
        flags |= _FLAG_MAP[name]
    return flags


def scan_text(text: str, rules: list[Rule] | None = None) -> list[Finding]:
    """扫描文本，返回命中列表（按行号、再按规则顺序）。

    text:  待扫描文本。
    rules: 规则集；缺省时加载默认 rules.json。显式传入便于测试与复用。

    每处命中产出一个 Finding，context 为命中点前后各 CONTEXT_RADIUS 字符的
    脱敏上下文，**不含整行原文**。
    """
    active_rules = rules if rules is not None else load_rules()

    # 阶段 ①：跑完全部规则，收集所有命中区间（start, end, rule）。
    raw_matches: list[tuple[int, int, Rule]] = []
    for rule in active_rules:
        compiled = re.compile(rule.pattern, rule.flags)
        for match in compiled.finditer(text):
            raw_matches.append((match.start(), match.end(), rule))

    line_starts = _line_starts(text)

    # 阶段 ②：每个命中产出一个 Finding，context 屏蔽窗口内全部敏感片段。
    findings: list[Finding] = []
    for start, end, rule in raw_matches:
        context = _redact(text, start, end, raw_matches, line_starts)
        findings.append(
            Finding(
                rule_id=rule.id,
                line=_line_of(start, line_starts),
                context=context,
                severity=rule.severity,
            )
        )

    findings.sort(key=lambda f: (f.line, f.rule_id))
    return findings


def scan_file(path: str | Path, rules: list[Rule] | None = None) -> list[Finding]:
    """扫描单个文件；按 UTF-8 读取。文件不存在或解码失败向上抛。"""
    text = Path(path).read_text(encoding="utf-8")
    return scan_text(text, rules)


def _line_starts(text: str) -> list[int]:
    """每行起始偏移列表，供偏移量 → 行号换算。"""
    starts = [0]
    for i, ch in enumerate(text):
        if ch == "\n":
            starts.append(i + 1)
    return starts


def _line_of(offset: int, line_starts: list[int]) -> int:
    """二分查找偏移量所在行号（从 1 开始）。"""
    lo, hi = 0, len(line_starts) - 1
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if line_starts[mid] <= offset:
            lo = mid
        else:
            hi = mid - 1
    return lo + 1


def _redact(
    text: str,
    start: int,
    end: int,
    all_matches: list[tuple[int, int, "Rule"]],
    line_starts: list[int],
) -> str:
    """构造脱敏上下文：命中点前后各 CONTEXT_RADIUS 字符，窗口按行截断。

    窗口内所有命中区间（不止当前命中）一律替换为 REDACTION_MASK，因此
    即使相邻字段也是敏感值、或命中行本身很短，也不会泄露明文。
    换行折叠为空格，避免带出相邻行的原文结构。
    """
    line = _line_of(start, line_starts)
    line_start = line_starts[line - 1]
    line_end = line_starts[line] if line < len(line_starts) else len(text)

    win_start = max(line_start, start - CONTEXT_RADIUS)
    win_end = min(line_end, end + CONTEXT_RADIUS)

    # 窗口内命中的区间，按起点排序，逐段拼接：非命中段保留，命中段屏蔽。
    spans = sorted(
        (s, e) for s, e, _ in all_matches if s < win_end and e > win_start
    )

    parts: list[str] = []
    cursor = win_start
    for s, e in spans:
        s, e = max(s, win_start), min(e, win_end)
        if s > cursor:
            parts.append(text[cursor:s])
        parts.append(REDACTION_MASK)
        cursor = max(cursor, e)
    parts.append(text[cursor:win_end])

    snippet = "".join(parts).replace("\r", " ").replace("\n", " ")
    lead = "…" if win_start > line_start else ""
    tail = "…" if win_end < line_end else ""
    return f"{lead}{snippet}{tail}"


def format_findings(findings: list[Finding], source: str) -> str:
    """把命中列表格式化为脱敏摘要（供 CLI 与发布报告使用）。"""
    lines = [f"[命中] {source}：{len(findings)} 处"]
    for f in findings:
        lines.append(f"  - {f.severity} {f.rule_id} @ 第{f.line}行: {f.context}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    """CLI：扫描给定文件列表。

    有命中 → 打印脱敏摘要（不含整行原文），返回退出码 2（同步须中止）。
    无命中 → 返回 0。用法错误 → 返回 1。
    """
    args = list(sys.argv[1:] if argv is None else argv)
    if not args:
        print("用法：scanner.py <文件> [<文件> ...]", file=sys.stderr)
        return 1

    try:
        rules = load_rules()
    except RuleError as exc:
        print(f"规则集错误：{exc}", file=sys.stderr)
        return 1

    total = 0
    for arg in args:
        path = Path(arg)
        try:
            findings = scan_file(path, rules)
        except OSError as exc:
            print(f"[跳过] 无法读取 {arg}：{exc}", file=sys.stderr)
            continue
        if findings:
            total += len(findings)
            print(format_findings(findings, arg))

    if total:
        print(
            f"\n扫描中止：共 {total} 处命中。同步已阻止。"
            f"请注意：扫描仅覆盖已配置模式，不能替代人工终审。",
            file=sys.stderr,
        )
        return EXIT_FINDINGS
    return EXIT_CLEAN


if __name__ == "__main__":
    raise SystemExit(main())
