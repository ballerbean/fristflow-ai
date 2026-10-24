"""批量导入的纯解析内核。

只做「从 Markdown 文本里识别标题 / 分类 / 图片引用」，不依赖数据库与 ORM，
接口层（api.py）负责编排落库。规则见 docs/批量导入设计.md 第四、五节。
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import yaml
from django.utils.text import slugify

CATEGORIES = frozenset({"resume", "work", "notes", "project", "ai", "english", "portfolio"})
DEFAULT_CATEGORY = "notes"

# 知识库自有分类 → 站点板块。键为 normalize_vault_category 归一化后的写法。
VAULT_CATEGORY_ALIASES: dict[str, str] = {
    "项目运维": "work",
    "sap知识": "work",
    "个人成长": "notes",
    "知识": "notes",
    "专题": "notes",
}
IMAGE_EXTENSIONS = frozenset({".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"})
MAX_TITLE_LENGTH = 255

_FENCE_PATTERN = re.compile(r"^\s*```")
_H1_PATTERN = re.compile(r"^#\s+(.*?)\s*#*\s*$")
_IMAGE_REF_PATTERN = re.compile(r"!\[\[([^\[\]]+)\]\]|!\[([^\]]*)\]\(([^)]*)\)")
_CJK_PATTERN = re.compile(r"[一-鿿]")
_WORD_PATTERN = re.compile(r"[A-Za-z0-9_]+")
_URL_TOKEN_PATTERN = re.compile(r"<[^>]*>|\S+")


@dataclass(frozen=True)
class ImageRef:
    raw: str  # 原文片段，如 ![[a.png]] 或 ![](attachments/a.png)
    name: str  # basename，用于匹配，如 a.png
    kind: str  # "wiki" | "markdown"


@dataclass(frozen=True)
class ParsedDoc:
    front_matter: dict
    content: str  # 已剥离 front matter 的正文
    title: str
    category: str
    word_count: int
    images: list[ImageRef]
    category_source: str = "default"  # override | front_matter | mapped | default


def parse_document(text: str, filename: str) -> ParsedDoc:
    front_matter, content = _read_front_matter(text)
    category, category_source = resolve_category_with_source(front_matter)
    return ParsedDoc(
        front_matter=front_matter,
        content=content,
        title=extract_title(front_matter, content, filename),
        category=category,
        word_count=_count_words(content),
        images=scan_image_refs(content),
        category_source=category_source,
    )


def extract_title(front_matter: dict, content: str, filename: str) -> str:
    value = front_matter.get("title")
    if isinstance(value, str) and value.strip():
        return value.strip()[:MAX_TITLE_LENGTH]

    heading = _first_h1(content)
    if heading:
        return heading[:MAX_TITLE_LENGTH]

    return Path(filename).stem.strip()[:MAX_TITLE_LENGTH]


def normalize_vault_category(raw: str) -> str:
    """归一化知识库分类：去掉所有空白，ASCII 部分转小写。"""
    compact = "".join(raw.split())
    return "".join(chr(ord(ch) + 32) if "A" <= ch <= "Z" else ch for ch in compact)


def resolve_category(front_matter: dict, override: str | None = None) -> str:
    return resolve_category_with_source(front_matter, override)[0]


def resolve_category_with_source(
    front_matter: dict, override: str | None = None
) -> tuple[str, str]:
    """返回 (站点板块, 来源)，来源取 override / front_matter / mapped / default。"""
    if isinstance(override, str) and override.strip():
        return _normalize_category(override.strip()), "override"

    value = front_matter.get("category")
    if isinstance(value, str) and value.strip():
        raw = value.strip()
        if raw in CATEGORIES:
            return raw, "front_matter"
        mapped = VAULT_CATEGORY_ALIASES.get(normalize_vault_category(raw))
        if mapped is not None:
            return mapped, "mapped"

    return DEFAULT_CATEGORY, "default"


def scan_image_refs(content: str) -> list[ImageRef]:
    refs: list[ImageRef] = []
    for line in _iter_outside_fence_lines(content):
        for match in _IMAGE_REF_PATTERN.finditer(line):
            ref = _build_ref(match)
            if ref is not None:
                refs.append(ref)
    return refs


def match_images(refs: list[ImageRef], image_names: list[str]) -> dict[str, list[str]]:
    """按 basename 精确匹配（大小写不敏感），同名多张记为 ambiguous。"""
    available = Counter(name.lower() for name in image_names)
    matched: list[str] = []
    missing: list[str] = []
    ambiguous: list[str] = []
    seen: set[str] = set()

    for ref in refs:
        key = ref.name.lower()
        if key in seen:
            continue
        seen.add(key)
        if key not in available:
            missing.append(ref.name)
        elif available[key] > 1:
            ambiguous.append(ref.name)
        else:
            matched.append(ref.name)

    return {"matched": matched, "missing": missing, "ambiguous": ambiguous}


def rewrite_image_refs(content: str, mapping: dict[str, str]) -> str:
    """把命中的图片引用改写为 /media/<hash>.<ext>，未命中的保持原文。"""
    lowered = {name.lower(): url for name, url in mapping.items()}
    if not lowered:
        return content

    lines: list[str] = []
    in_fence = False
    for line in content.splitlines(keepends=True):
        body = line.rstrip("\r\n")
        ending = line[len(body) :]
        if _FENCE_PATTERN.match(body):
            in_fence = not in_fence
            lines.append(line)
            continue
        if in_fence:
            lines.append(line)
            continue
        rewritten = _IMAGE_REF_PATTERN.sub(lambda m: _rewrite_match(m, lowered) or m.group(0), body)
        lines.append(rewritten + ending)
    return "".join(lines)


def slug_for_title(title: str) -> str:
    return slugify(title.strip(), allow_unicode=True)[:MAX_TITLE_LENGTH]


def _read_front_matter(text: str) -> tuple[dict, str]:
    """与 api.parse_front_matter 同语义，但解析失败时降级而不是抛错。"""
    if not text.startswith("---"):
        return {}, text
    parts = text.split("---", 2)
    if len(parts) != 3:
        return {}, text
    try:
        data = yaml.safe_load(parts[1])
    except yaml.YAMLError:
        return {}, text
    if data is None:
        data = {}
    if not isinstance(data, dict):
        return {}, text
    return data, parts[2].lstrip("\n")


def _first_h1(content: str) -> str | None:
    for line in _iter_outside_fence_lines(content):
        match = _H1_PATTERN.match(line)
        if match and match.group(1).strip():
            return match.group(1).strip()
    return None


def _iter_outside_fence_lines(content: str) -> Iterator[str]:
    """跳过 ``` 代码围栏内的行（围栏状态机与 frontend/lib/content.ts 一致）。"""
    in_fence = False
    for line in content.splitlines():
        if _FENCE_PATTERN.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        yield line


def _build_ref(match: re.Match[str]) -> ImageRef | None:
    raw = match.group(0)
    if match.group(1) is not None:
        target = match.group(1).split("|", 1)[0]
        name = _basename(target)
        if not _is_image_name(name):
            return None
        return ImageRef(raw=raw, name=name, kind="wiki")

    token = _markdown_url_token(match.group(3) or "")
    name = _basename(token)
    if not _is_image_name(name):
        return None
    return ImageRef(raw=raw, name=name, kind="markdown")


def _rewrite_match(match: re.Match[str], mapping: dict[str, str]) -> str | None:
    raw = match.group(0)
    if match.group(1) is not None:
        name = _basename(match.group(1).split("|", 1)[0])
        url = mapping.get(name.lower())
        if url is None:
            return None
        # 整段替换，Obsidian 尺寸语法（|300）一并丢弃。
        return f"![]({url})"

    url_part = match.group(3) or ""
    token = _markdown_url_token(url_part)
    if not token:
        return None
    name = _basename(token)
    url = mapping.get(name.lower())
    if url is None:
        return None
    # 只替换 URL，保留 alt 文本与原有空白。
    return raw.replace(token, url, 1)


def _markdown_url_token(url_part: str) -> str:
    stripped = url_part.strip()
    if not stripped:
        return ""
    match = _URL_TOKEN_PATTERN.match(stripped)
    return match.group(0) if match else stripped


def _basename(target: str) -> str:
    cleaned = target.strip()
    if cleaned.startswith("<") and cleaned.endswith(">"):
        cleaned = cleaned[1:-1].strip()
    cleaned = cleaned.split("?", 1)[0].split("#", 1)[0].strip()
    return Path(cleaned).name


def _is_image_name(name: str) -> bool:
    return Path(name).suffix.lower() in IMAGE_EXTENSIONS


def _normalize_category(value: str) -> str:
    return value if value in CATEGORIES else DEFAULT_CATEGORY


def _count_words(content: str) -> int:
    """中文字符按字计，其余按空白分隔的词计。"""
    return len(_CJK_PATTERN.findall(content)) + len(_WORD_PATTERN.findall(content))
