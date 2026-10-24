"""文档转 Markdown 内核的纯函数单测（全部现场生成合成文档，不含任何真实简历内容）。"""

from __future__ import annotations

import io

import pytest
from docx import Document

from content.document_extract import (
    SUPPORTED_SUFFIXES,
    DocumentExtractError,
    _join_pdf_lines,
    extract_markdown,
)

# ===== 合成文档构造 =====


def _synthetic_docx() -> bytes:
    """标题 + 正文 + 无序/有序列表 + 引用 + 一个 2×3 表格。"""
    document = Document()
    document.add_heading("标题", level=1)
    document.add_paragraph("这是一段合成正文。")
    document.add_paragraph("列表项", style="List Bullet")
    document.add_paragraph("编号项", style="List Number")
    document.add_paragraph("引用句", style="Intense Quote")
    document.add_paragraph("")  # 空段落应被跳过
    table = document.add_table(rows=2, cols=3)
    for row_index, row in enumerate(table.rows):
        for col_index, cell in enumerate(row.cells):
            cell.text = f"{row_index}-{col_index}"
    buf = io.BytesIO()
    document.save(buf)
    return buf.getvalue()


def _pdf(pages: list[str]) -> bytes:
    """现场拼一份最小 PDF。对象编号：1 目录、2 页树、3.. 页面、接着字体、最后文本流。

    页面文本为空即模拟扫描件（有结构、无文本层）。
    """
    count = len(pages)
    font_id = 3 + count
    stream_ids = [font_id + 1 + index for index in range(count)]

    objects: list[bytes] = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids ["
        + b" ".join(f"{3 + index} 0 R".encode() for index in range(count))
        + b"] /Count "
        + str(count).encode()
        + b" >>",
    ]
    for index in range(count):
        objects.append(
            b"<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 "
            + f"{font_id} 0 R".encode()
            + b" >> >> /MediaBox [0 0 595 842] /Contents "
            + f"{stream_ids[index]} 0 R".encode()
            + b" >>"
        )
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    for text in pages:
        stream = _pdf_text_stream(text)
        objects.append(
            b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream"
        )

    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = []
    for index, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{index} 0 obj\n".encode() + body + b"\nendobj\n"
    xref_at = len(out)
    size = len(objects) + 1
    out += f"xref\n0 {size}\n".encode() + b"0000000000 65535 f \n"
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {size} /Root 1 0 R >>\nstartxref\n{xref_at}\n%%EOF\n".encode()
    return bytes(out)


def _pdf_text_stream(text: str) -> bytes:
    if not text.strip():
        return b"BT /F1 12 Tf 20 700 Td ET"
    lines = text.split("\n")
    body = b"BT /F1 12 Tf 14 TL 20 700 Td "
    for index, line in enumerate(lines):
        escaped = line.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")
        if index:
            body += b"T* "
        body += f"({escaped}) Tj ".encode()
    return body + b"ET"


# ===== 通用校验 =====


def test_supported_suffixes() -> None:
    assert SUPPORTED_SUFFIXES == {".md", ".markdown", ".txt", ".docx", ".pdf"}


def test_unknown_suffix_raises() -> None:
    with pytest.raises(DocumentExtractError) as excinfo:
        extract_markdown(b"anything", "简历.rtf")
    assert "不支持的文件类型" in str(excinfo.value)
    assert ".rtf" in str(excinfo.value)


def test_empty_file_raises() -> None:
    for name in ("a.md", "a.txt", "a.docx", "a.pdf"):
        with pytest.raises(DocumentExtractError) as excinfo:
            extract_markdown(b"   \n\t ", name)
        assert "空" in str(excinfo.value)


# ===== Markdown 原样 =====


def test_markdown_returned_verbatim() -> None:
    text = "---\ntitle: 合成\n---\n\n# 标题\n\n- 项目\n"
    result = extract_markdown(text.encode("utf-8"), "note.md")
    assert result.source_format == "md"
    assert result.markdown == text
    assert result.note == ""


def test_markdown_suffix_is_case_insensitive() -> None:
    assert extract_markdown(b"# A\n", "NOTE.Markdown").source_format == "md"


# ===== 纯文本 =====


def test_txt_splits_paragraphs_on_blank_lines() -> None:
    text = "第一段首行\r\n第一段次行\r\n\r\n\r\n第二段\r\n"
    result = extract_markdown(text.encode("utf-8"), "note.txt")
    assert result.source_format == "txt"
    assert result.markdown == "第一段首行\n第一段次行\n\n第二段"
    assert result.note == ""


def test_txt_falls_back_to_gbk() -> None:
    text = "中文段落\n\n另一段"
    result = extract_markdown(text.encode("gbk"), "note.txt")
    assert result.markdown == "中文段落\n\n另一段"
    assert "GBK" in result.note


def test_txt_undecodable_raises() -> None:
    with pytest.raises(DocumentExtractError) as excinfo:
        extract_markdown(b"\xff\xfe\xab\xcd\x00\x01\x02", "note.txt")
    assert "编码" in str(excinfo.value)


# ===== Word =====


def test_docx_maps_paragraph_styles() -> None:
    result = extract_markdown(_synthetic_docx(), "合成简历.docx")
    assert result.source_format == "docx"
    assert "建议人工校对" in result.note

    lines = result.markdown.splitlines()
    assert "# 标题" in lines
    assert "这是一段合成正文。" in lines
    assert "- 列表项" in lines
    assert "1. 编号项" in lines
    assert "> 引用句" in lines


def test_docx_keeps_paragraph_and_table_order() -> None:
    document = Document()
    document.add_heading("前段", level=2)
    table = document.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "甲"
    table.cell(0, 1).text = "乙"
    table.cell(1, 0).text = "丙"
    table.cell(1, 1).text = "丁"
    document.add_heading("后段", level=2)
    buf = io.BytesIO()
    document.save(buf)

    markdown = extract_markdown(buf.getvalue(), "顺序.docx").markdown
    assert markdown.index("## 前段") < markdown.index("| 甲 | 乙 |") < markdown.index("## 后段")


def test_docx_table_becomes_markdown_table() -> None:
    markdown = extract_markdown(_synthetic_docx(), "合成简历.docx").markdown
    table_lines = [line for line in markdown.splitlines() if line.startswith("|")]
    assert table_lines[0] == "| 0-0 | 0-1 | 0-2 |"
    assert table_lines[1] == "| --- | --- | --- |"
    assert table_lines[2] == "| 1-0 | 1-1 | 1-2 |"


def test_docx_pads_ragged_rows_and_escapes_pipes() -> None:
    document = Document()
    table = document.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "含|竖线"
    table.cell(1, 0).text = "短行"
    buf = io.BytesIO()
    document.save(buf)

    markdown = extract_markdown(buf.getvalue(), "表格.docx").markdown
    assert "| 含\\|竖线 |  |" in markdown
    assert "| 短行 |  |" in markdown
    assert "| --- | --- |" in markdown


def test_docx_drops_leading_ordinal_from_numbered_item() -> None:
    document = Document()
    document.add_paragraph("1. 自带序号", style="List Number")
    buf = io.BytesIO()
    document.save(buf)

    markdown = extract_markdown(buf.getvalue(), "编号.docx").markdown
    assert "- 1. 自带序号" in markdown.splitlines()


def test_docx_without_body_raises() -> None:
    document = Document()
    buf = io.BytesIO()
    document.save(buf)
    with pytest.raises(DocumentExtractError) as excinfo:
        extract_markdown(buf.getvalue(), "空白.docx")
    assert "没有可提取的正文" in str(excinfo.value)


def test_corrupted_docx_raises() -> None:
    with pytest.raises(DocumentExtractError) as excinfo:
        extract_markdown(b"PK not really a zip", "坏文件.docx")
    assert "无法解析" in str(excinfo.value)


# ===== PDF =====


def test_pdf_extracts_text_layer() -> None:
    # 合成 PDF 只有内建 Helvetica 字体，能放 ASCII；中文换行合并规则单测 _join_pdf_lines。
    data = _pdf(["Page one line one\nPage one line two", "Page two"])
    result = extract_markdown(data, "synthetic.pdf")
    assert result.source_format == "pdf"
    assert result.note == "由 PDF 文本层提取，排版已简化，建议人工校对"
    assert result.markdown == "Page one line one Page one line two\n\nPage two"


def test_pdf_joins_latin_wrapped_lines_with_space() -> None:
    assert extract_markdown(_pdf(["hello\nworld"]), "a.pdf").markdown == "hello world"


def test_pdf_wrapped_cjk_lines_join_without_space() -> None:
    assert _join_pdf_lines("中文首行\n中文次行") == "中文首行中文次行"
    assert _join_pdf_lines("中文 mixed english\n继续") == "中文 mixed english继续"


def test_pdf_without_text_layer_raises() -> None:
    with pytest.raises(DocumentExtractError) as excinfo:
        extract_markdown(_pdf(["", ""]), "扫描件.pdf")
    assert "文本层" in str(excinfo.value)


def test_unparseable_pdf_raises() -> None:
    with pytest.raises(DocumentExtractError) as excinfo:
        extract_markdown(b"%PDF-1.4\ntrailer\n%%EOF\n", "坏.pdf")
    assert "无法解析" in str(excinfo.value)
