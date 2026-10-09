"""Obsidian 语法转换器（同步层第 ② 步：语法转换）。

设计依据：docs/需求文档.md 11.2「两个必须解决的坑」；docs/设计文档.md 5.4 格式转换。

威胁定位：死链。`[[概念名]]` 在站点上没有对应路由，照抄即产出 404。
本模块只把「目标已放行」的 wikilink 转成站内链接；目标不在路由表内时
**不静默降级为纯文字**，而是记入 errors 让构建/同步失败，逼维护者及时修链
（docs/设计文档.md 5.4 推荐策略：构建失败优于死链）。

为什么不做静默降级
    静默把 `[[未放行文章]]` 变成纯文字，会让「本该存在的链接」无声消失：读者
    看到的是排版正常但断掉的导航，维护者收不到任何信号。反过来，构建失败是
    **响亮的、可恢复的**——它阻止一次不完整的发布，代价只是修一条链。这与
    policy.py 的 deny-by-default 同一取向：失效方向必须指向「漏发/报错」，
    而不是「悄悄产出错误产物」。

支持的语法
    `[[文章名]]`              → `[文章名](/notes/xxx/)`
    `[[文章名|显示文字]]`      → `[显示文字](/notes/xxx/)`
    `[[文章名#锚点]]`          → `[文章名#锚点](/notes/xxx/#锚点-slug)`
    `[[文章名#锚点|显示文字]]`  → `[显示文字](/notes/xxx/#锚点-slug)`
    `![[图片名.png]]`          → `![](/img/图片名.png)`
    标准 Markdown `[text](https://…)` / `![alt](…)` 原样保留（本模块不触碰）。

本模块为纯字符串处理：不读文件系统、不解析 front matter。映射表（route_map /
image_map）由上层构建后传入，便于单元测试穷举语法矩阵。
"""

from __future__ import annotations

import re
from dataclasses import dataclass

# 图片嵌入：`![[...]]`。
IMAGE_PATTERN = re.compile(r"!\[\[([^\[\]]+?)\]\]")

# 普通 wikilink：`[[...]]`，但前面不能紧跟 `!`（那是嵌入而非链接）。
# 该负向后顾让「未收集的图片」不会被误当作 wikilink 二次处理。
WIKILINK_PATTERN = re.compile(r"(?<!!)\[\[([^\[\]]+?)\]\]")

# 别名分隔符 `|` 与锚点分隔符 `#`（Obsidian 语法）。
ALIAS_SEP = "|"
ANCHOR_SEP = "#"


@dataclass(frozen=True)
class ConvertResult:
    """一次转换的结果。

    text:   转换后的文本（未放行目标保留原语法，不做降级替换）。
    errors: 可读错误列表；非空即代表本次转换失败，上层应中止发布。
    """

    text: str
    errors: tuple[str, ...] = ()

    @property
    def ok(self) -> bool:
        """是否全部转换成功（无任何未放行/未收集目标）。"""
        return not self.errors


def convert_wikilinks(text: str, route_map: dict[str, str]) -> ConvertResult:
    """把已放行的 wikilink 转成站内 Markdown 链接。

    route_map: 文章名 → 站点路由（如 {"示例学习笔记A": "/notes/sample-note-a/"}）。
               仅包含**已放行**文章；不在表中的目标即未放行。

    未放行的目标不替换、原样保留 `[[...]]`，并记入 errors（不静默降级）。
    """
    errors: list[str] = []

    def _replace(match: re.Match[str]) -> str:
        target, display, anchor = _parse_wikilink(match.group(1))
        route = route_map.get(target)
        if route is None:
            errors.append(
                f"wikilink 目标未放行：{target!r} 不在发布路由表中，"
                f"无法转换为站内链接（保留原语法，发布中止）"
            )
            return match.group(0)

        url = _with_anchor(route, anchor)
        return f"[{display}]({url})"

    converted = WIKILINK_PATTERN.sub(_replace, text)
    return ConvertResult(converted, tuple(errors))


def convert_images(text: str, image_map: dict[str, str]) -> ConvertResult:
    """把已收集的图片嵌入转成站点路径的 Markdown 图片。

    image_map: 图片名 → 站点路径（如 {"示意图.png": "/img/示意图.png"}）。
               仅包含**已放行文章所引用**的图片。

    未在表中的图片不替换、原样保留 `![[...]]`，并记入 errors。
    """
    errors: list[str] = []

    def _replace(match: re.Match[str]) -> str:
        name = match.group(1).strip()
        site_path = image_map.get(name)
        if site_path is None:
            errors.append(
                f"图片未收集：{name!r} 不在图片映射表中，"
                f"可能未被任何已放行文章引用（保留原语法，发布中止）"
            )
            return match.group(0)
        return f"![]({site_path})"

    converted = IMAGE_PATTERN.sub(_replace, text)
    return ConvertResult(converted, tuple(errors))


def convert_text(
    text: str,
    route_map: dict[str, str],
    image_map: dict[str, str],
) -> ConvertResult:
    """串联图片与 wikilink 转换，返回转换后文本与合并的错误列表。

    先转图片：图片嵌入语法 `![[...]]` 含 `[[...]]` 子串，先消费掉可避免
    被 wikilink 规则重复扫描（WIKILINK_PATTERN 的负向后顾是第二道保险）。
    """
    images = convert_images(text, image_map)
    links = convert_wikilinks(images.text, route_map)
    return ConvertResult(links.text, images.errors + links.errors)


def _parse_wikilink(inner: str) -> tuple[str, str, str]:
    """拆解 `[[...]]` 内部文本，返回 (目标, 显示文字, 锚点)。

    处理 `目标#锚点|显示文字`：先按 `|` 取显示文字，再按 `#` 取锚点。
    显示文字缺省时回退为「目标#锚点」原文，保持链接可读。
    """
    target_part, _, display = inner.partition(ALIAS_SEP)
    target, _, anchor = target_part.partition(ANCHOR_SEP)
    target = target.strip()
    anchor = anchor.strip()
    display = display.strip() if display.strip() else _default_display(target, anchor)
    return target, display, anchor


def _default_display(target: str, anchor: str) -> str:
    """无别名时的显示文字：`目标` 或 `目标#锚点`。"""
    return f"{target}{ANCHOR_SEP}{anchor}" if anchor else target


def _with_anchor(route: str, anchor: str) -> str:
    """把锚点拼到路由尾部并 slug 化；无锚点则原样返回路由。"""
    return f"{route}{ANCHOR_SEP}{_slugify(anchor)}" if anchor else route


def _slugify(anchor: str) -> str:
    """锚点转 slug：小写、空白转连字符、去掉标点，保留中日韩字符与数字。

    与站点标题生成规则（后续任务）对齐，保证 `#锚点` 能命中对应标题 id。
    """
    slug = re.sub(r"\s+", "-", anchor.strip().lower())
    return re.sub(r"[^\w\-]", "", slug)
