"""放行判定引擎（同步层主防线，deny-by-default）。

设计依据：docs/需求文档.md 9.2 分级与默认值、9.3 三层防线之「① 同步层」；
docs/设计文档.md 5.1 内容来源映射、5.2 发布判定。

威胁定位：TM-001（critical）——私有工作内容经发布流程泄露且不可撤回。
本模块是「私有内容不落盘站点目录」的第一道、也是主防线。

判定顺序（短路，命中即返回）
    ① 越界拒绝：源路径必须是主库内的相对路径。
       绝对路径、盘符、`..` 回溯、空路径一律拒绝——否则可绕过目录默认值表
       读到主库之外的任意文件。
    ② 目录默认私有：SAP知识 / 项目运维 / 7_项目 / 未知目录，
       且 front matter 未显式 `publish: true` → 拒绝。
    ③ 目录默认公开候选：个人成长 / 10_Skill，
       但 front matter 显式 `publish: false` → 拒绝。
    ④ 其余（公开候选且未被否决，或私有目录已显式放行）→ 放行。

为什么危险区域用白名单而非黑名单
    「默认公开 + 黑名单排除敏感目录」意味着**一次漏标即泄露**：新增一个工作
    目录、目录改名、大小写/全角差异，都会让私有内容静默落入公开集合。黑名单
    的失效方向是「泄露」，且不可撤回。
    改为「默认私有 + 白名单逐篇放行」后，失效方向变为「漏发」——代价是少发
    一篇，可恢复；而危险区域的目录默认值表本身就是白名单：只有明确列为公开
    候选的来源才可能放行，其余（含未来新增的未知目录）一律私有。
    这正是 deny-by-default 的含义，也是 docs/需求文档.md 9.2 的结论。

本模块为纯函数：不读文件系统、不解析 front matter（由调用方解析后传入 dict）、
不写任何输出。便于单元测试穷举判定矩阵。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping

# 目录默认值表：主库相对目录前缀 → 是否默认公开候选。
#
# 键必须以 "/" 结尾，表示「目录前缀」而非「文件」。
# 依据 docs/需求文档.md 9.2、docs/设计文档.md 5.1。
DEFAULT_PUBLIC_PREFIXES: tuple[str, ...] = (
    "2_Wiki/概念/个人成长/",  # 学习记录 → /notes
    "10_Skill/",              # 学习记录 → /notes
)

# 目录默认私有（显式列出，便于审计与可读 reason；未列出的未知路径同样私有）。
DEFAULT_PRIVATE_PREFIXES: tuple[str, ...] = (
    "2_Wiki/概念/SAP知识/",    # 工作经历 → /work
    "2_Wiki/概念/项目运维/",   # 工作经历 → /work
    "7_项目/",                # 项目记录 → /work
)

# 判定结果的可读原因前缀，供日志与发布报告使用。
REASON_SCOPE_VIOLATION = "越界"
REASON_PRIVATE_DEFAULT = "目录默认私有"
REASON_OVERRIDDEN_PRIVATE = "front matter 显式否决"
REASON_ALLOWED = "放行"

# 触发放行所需的 front matter 覆盖键。
PUBLISH_KEY = "publish"


@dataclass(frozen=True)
class Decision:
    """一次放行判定的结果。

    allowed: 是否允许发布。
    reason:  可读原因，必须能让维护者判断「为什么拒绝/为什么放行」。
    """

    allowed: bool
    reason: str


def decide(source_rel_path: str, front_matter: Mapping[str, Any] | None = None) -> Decision:
    """判定一篇源文件是否允许发布。

    source_rel_path: 相对 Obsidian 主库根的路径，使用 "/" 分隔，不含盘符。
    front_matter:    front matter 解析后的映射；缺省（None）等价于空 dict。

    返回 Decision；纯函数，不触碰文件系统。
    """
    fm: Mapping[str, Any] = front_matter if front_matter is not None else {}

    violation = _scope_violation(source_rel_path)
    if violation is not None:
        return Decision(False, f"{REASON_SCOPE_VIOLATION}：{violation}")

    normalized = _normalize(source_rel_path)

    if _matches_prefix(normalized, DEFAULT_PRIVATE_PREFIXES):
        if _is_true(fm.get(PUBLISH_KEY)):
            return Decision(
                True,
                f"{REASON_ALLOWED}：私有目录 {normalized!r} 已由 front matter 显式放行"
                f"（{PUBLISH_KEY}: true），仍须人工终审与脱敏",
            )
        return Decision(
            False,
            f"{REASON_PRIVATE_DEFAULT}：{normalized!r} 属工作/项目来源，"
            f"须在 front matter 显式声明 {PUBLISH_KEY}: true 才可发布",
        )

    if _matches_prefix(normalized, DEFAULT_PUBLIC_PREFIXES):
        if _is_false(fm.get(PUBLISH_KEY)):
            return Decision(
                False,
                f"{REASON_OVERRIDDEN_PRIVATE}：公开候选目录 {normalized!r} 被 "
                f"front matter 否决（{PUBLISH_KEY}: false）",
            )
        return Decision(
            True,
            f"{REASON_ALLOWED}：公开候选目录 {normalized!r} 且未被 front matter 否决",
        )

    return Decision(
        False,
        f"{REASON_PRIVATE_DEFAULT}：未知来源 {normalized!r} 不在公开候选目录表内"
        f"（deny-by-default）",
    )


def _scope_violation(source_rel_path: Any) -> str | None:
    """越界校验；合法返回 None，否则返回可读原因。

    拒绝：非字符串、空、盘符、以 "/" 开头的绝对路径、任何 ".." 路径段。
    """
    if not isinstance(source_rel_path, str):
        return f"源路径必须是字符串（当前类型 {type(source_rel_path).__name__}）"
    if not source_rel_path.strip():
        return "源路径为空"

    # 统一分隔符后再判定，避免 Windows 反斜杠绕过。
    raw = source_rel_path.replace("\\", "/")
    if raw.startswith("/"):
        return f"绝对路径不允许（{source_rel_path!r}）"

    segments = [seg for seg in raw.split("/") if seg not in ("", ".")]
    if any(seg == ".." for seg in segments):
        return f"包含上级回溯 '..'（{source_rel_path!r}）"
    if any(":" in seg for seg in segments):
        return f"包含盘符或非法字符 ':'（{source_rel_path!r}）"
    return None


def _normalize(source_rel_path: str) -> str:
    """归一化为 "/" 分隔、去空段、保留大小写的相对路径（仅用于展示与匹配）。"""
    return "/".join(seg for seg in source_rel_path.replace("\\", "/").split("/") if seg)


def _matches_prefix(path: str, prefixes: tuple[str, ...]) -> bool:
    """路径是否落在某个目录前缀内。

    大小写敏感：主库目录名大小写固定，不引入模糊匹配以免扩大放行面。
    """
    return any(path.startswith(prefix) for prefix in prefixes)


def _is_true(value: Any) -> bool:
    """front matter 的 publish 是否为显式真（仅接受布尔 True）。"""
    return value is True


def _is_false(value: Any) -> bool:
    """front matter 的 publish 是否为显式假（仅接受布尔 False）。"""
    return value is False
