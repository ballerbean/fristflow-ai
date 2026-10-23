"""批量导入解析内核的纯函数单测（全部使用合成数据）。"""

from __future__ import annotations

from content.importing import (
    ImageRef,
    extract_title,
    match_images,
    normalize_vault_category,
    parse_document,
    resolve_category,
    resolve_category_with_source,
    rewrite_image_refs,
    scan_image_refs,
    slug_for_title,
)


def test_title_from_front_matter() -> None:
    doc = parse_document("---\ntitle: 前置标题\n---\n# 正文标题\n", "笔记.md")
    assert doc.front_matter == {"title": "前置标题"}
    assert doc.content == "# 正文标题\n"
    assert doc.title == "前置标题"


def test_title_from_first_h1() -> None:
    doc = parse_document("# 正文标题 #\n\n正文", "笔记.md")
    assert doc.title == "正文标题"


def test_title_from_filename_stem() -> None:
    doc = parse_document("没有标题的正文", "我的笔记.md")
    assert doc.title == "我的笔记"


def test_fenced_heading_is_not_title() -> None:
    content = "```python\n# 这是注释\n```\n\n# 真标题\n"
    assert extract_title({}, content, "x.md") == "真标题"


def test_scan_three_image_forms() -> None:
    content = "![[a.png]]\n![[b.JPG|300]]\n![图示](attachments/c.webp)\n"
    refs = scan_image_refs(content)
    assert [(ref.raw, ref.name, ref.kind) for ref in refs] == [
        ("![[a.png]]", "a.png", "wiki"),
        ("![[b.JPG|300]]", "b.JPG", "wiki"),
        ("![图示](attachments/c.webp)", "c.webp", "markdown"),
    ]


def test_non_image_and_fenced_refs_are_ignored() -> None:
    content = "![[note]]\n![[doc.pdf]]\n```\n![[fenced.png]]\n```\n![[real.png]]\n"
    assert [ref.name for ref in scan_image_refs(content)] == ["real.png"]


def test_match_images_matched_missing_ambiguous() -> None:
    refs = [
        ImageRef(raw="![[a.png]]", name="a.png", kind="wiki"),
        ImageRef(raw="![[B.png]]", name="B.png", kind="wiki"),
        ImageRef(raw="![](missing.png)", name="missing.png", kind="markdown"),
        ImageRef(raw="![[dup.png]]", name="dup.png", kind="wiki"),
    ]
    result = match_images(refs, ["A.PNG", "b.png", "dup.png", "dup.png"])
    assert result == {
        "matched": ["a.png", "B.png"],
        "missing": ["missing.png"],
        "ambiguous": ["dup.png"],
    }


def test_rewrite_wiki_drops_size_and_keeps_alt() -> None:
    content = "# 标题\n![[a.png|300]]\n![图示](attachments/b.png)\n![[c.png]]\n"
    mapping = {"a.png": "/media/hash-a.png", "b.png": "/media/hash-b.png"}
    assert rewrite_image_refs(content, mapping) == (
        "# 标题\n![](/media/hash-a.png)\n![图示](/media/hash-b.png)\n![[c.png]]\n"
    )


def test_rewrite_skips_fenced_refs() -> None:
    content = "```\n![[a.png]]\n```\n![[a.png]]\n"
    assert rewrite_image_refs(content, {"a.png": "/media/hash-a.png"}) == (
        "```\n![[a.png]]\n```\n![](/media/hash-a.png)\n"
    )


def test_invalid_front_matter_degrades_to_whole_text() -> None:
    text = "---\ntitle: [未闭合\n---\n# 标题\n"
    doc = parse_document(text, "x.md")
    assert doc.front_matter == {}
    assert doc.content == text
    assert doc.title == "标题"


def test_category_resolution() -> None:
    assert resolve_category({"category": "work"}) == "work"
    assert resolve_category({"category": "工作"}) == "notes"
    assert resolve_category({"category": "work"}, "life") == "life"
    assert resolve_category({"category": "notes"}, "  ") == "notes"
    assert resolve_category({}) == "notes"


def test_word_count_counts_cjk_and_words() -> None:
    assert parse_document("中文 abc", "x.md").word_count == 3


def test_slug_for_title() -> None:
    assert slug_for_title("Hello World") == "hello-world"
    assert slug_for_title("中文 标题") == "中文-标题"
    assert slug_for_title("!!!") == ""


# ===== P01 分类映射 =====


def _parse_with_category(value: str):
    return parse_document(f"---\ncategory: {value}\n---\n正文\n", "笔记.md")


def test_vault_category_project_ops_maps_to_work() -> None:
    doc = _parse_with_category("项目运维")
    assert doc.category == "work"
    assert doc.category_source == "mapped"


def test_vault_category_sap_with_spaces_maps_to_work() -> None:
    assert normalize_vault_category(" SAP 知识 ") == "sap知识"
    doc = _parse_with_category("SAP 知识")
    assert doc.category == "work"
    assert doc.category_source == "mapped"


def test_vault_category_growth_maps_to_notes() -> None:
    doc = _parse_with_category("个人成长")
    assert doc.category == "notes"
    assert doc.category_source == "mapped"


def test_site_category_from_front_matter_is_not_mapped() -> None:
    doc = _parse_with_category("notes")
    assert doc.category == "notes"
    assert doc.category_source == "front_matter"


def test_unknown_vault_category_falls_back_to_notes() -> None:
    doc = _parse_with_category("不存在的分类")
    assert doc.category == "notes"
    assert doc.category_source == "default"


def test_missing_front_matter_falls_back_to_notes() -> None:
    doc = parse_document("没有 front matter 的正文\n", "笔记.md")
    assert doc.category == "notes"
    assert doc.category_source == "default"


def test_override_wins_over_vault_mapping() -> None:
    assert resolve_category_with_source({"category": "个人成长"}, "work") == (
        "work",
        "override",
    )
