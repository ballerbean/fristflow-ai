"""发布清单加载器（deny-by-default 唯一放行入口）。

设计依据：docs/设计文档.md 5.2 发布判定、9.1 发布安全门。

铁律：只有显式列入清单、且 reviewed 为 true 的条目才允许发布。
本模块只负责「读清单 + 校验格式」，不做敏感词扫描、不读主库内容。
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

# 允许的内容类型（与设计文档 5.1 内容来源映射对齐）
ALLOWED_TYPES: frozenset[str] = frozenset({"note", "case", "life", "resume"})

# 清单条目必需字段
_REQUIRED_FIELDS: tuple[str, ...] = ("source", "route", "type", "reviewed")


class ManifestError(Exception):
    """发布清单非法。消息中必须包含条目序号，便于定位。"""


@dataclass(frozen=True)
class ManifestItem:
    """一条发布清单条目。

    source:   主库相对路径（相对 Obsidian 主库根，不含盘符）
    route:    站点目标路由，必须以 / 开头
    type:     内容类型，取 note / case / life / resume
    reviewed: 是否已人工审核；只有 True 才允许发布
    """

    source: str
    route: str
    type: str
    reviewed: bool


def load_manifest(path: str | Path) -> list[ManifestItem]:
    """加载并校验发布清单。

    采用 JSON 格式（零依赖，标准库 json 即可解析）。校验失败抛 ManifestError，
    消息中带条目序号（从 1 开始）。

    校验规则：
    - 顶层必须是对象，且含 items 数组
    - 每条条目必须是对象，且 source/route/type/reviewed 四字段齐全
    - source 非空字符串
    - type 必须属于 ALLOWED_TYPES
    - route 必须是以 / 开头的字符串
    - reviewed 必须是布尔值
    - 清单为空（items 缺失或为空数组）视为错误
    """
    manifest_path = Path(path)
    try:
        raw_text = manifest_path.read_text(encoding="utf-8")
    except FileNotFoundError as exc:
        raise ManifestError(f"发布清单不存在：{manifest_path}") from exc

    try:
        data: Any = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise ManifestError(f"发布清单不是合法 JSON：{manifest_path}（{exc}）") from exc

    if not isinstance(data, dict):
        raise ManifestError("发布清单顶层必须是对象（含 items 数组）")

    items = data.get("items")
    if items is None:
        raise ManifestError("发布清单缺少 items 字段")
    if not isinstance(items, list):
        raise ManifestError("items 字段必须是数组")
    if len(items) == 0:
        raise ManifestError("发布清单为空：至少需要一条显式放行条目")

    parsed: list[ManifestItem] = []
    for index, entry in enumerate(items, start=1):
        parsed.append(_parse_item(entry, index))
    return parsed


def _parse_item(entry: Any, index: int) -> ManifestItem:
    """解析并校验单条清单条目；index 为条目序号（从 1 开始）。"""
    prefix = f"第 {index} 条"
    if not isinstance(entry, dict):
        raise ManifestError(f"{prefix}：条目必须是对象")

    missing = [field for field in _REQUIRED_FIELDS if field not in entry]
    if missing:
        raise ManifestError(f"{prefix}：缺少字段 {'、'.join(missing)}")

    source = entry["source"]
    route = entry["route"]
    content_type = entry["type"]
    reviewed = entry["reviewed"]

    if not isinstance(source, str) or not source.strip():
        raise ManifestError(f"{prefix}：source 必须是非空字符串")

    if not isinstance(content_type, str) or content_type not in ALLOWED_TYPES:
        allowed = "、".join(sorted(ALLOWED_TYPES))
        raise ManifestError(
            f"{prefix}：type 非法（{content_type!r}），只能是 {allowed}"
        )

    if not isinstance(route, str) or not route.startswith("/"):
        raise ManifestError(f"{prefix}：route 必须以 / 开头（当前 {route!r}）")

    if not isinstance(reviewed, bool):
        raise ManifestError(f"{prefix}：reviewed 必须是布尔值（true/false）")

    return ManifestItem(
        source=source,
        route=route,
        type=content_type,
        reviewed=reviewed,
    )
