"""文档转 Markdown 的纯函数内核。

只做「字节流 → Markdown 文本」，不读数据库、不碰上传接口，
调用方（api.py 的上传链路由 Y03 接入）负责校验大小、落库与状态机。
支持格式见 SUPPORTED_SUFFIXES；任何转换失败一律抛 DocumentExtractError。
"""

from __future__ import annotations

import io
import re
from dataclasses import dataclass
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn
from docx.table import Table, _Cell
from docx.text.paragraph import Paragraph
from pypdf import PdfReader

SUPPORTED_SUFFIXES = {".md", ".markdown", ".txt", ".docx", ".pdf"}

# Word 段落样式 → Markdown 前缀。Heading 4 及以上按普通段落处理。
_HEADING_PREFIXES = {
    "Heading 1": "# ",
    "Heading 2": "## ",
    "Heading 3": "### ",
    "Title": "# ",
}
_QUOTE_STYLES = {"Intense Quote", "Quote"}
_BULLET_STYLES = {"List Bullet", "List Bullet 2", "List Bullet 3"}
_NUMBER_STYLES = {"List Number", "List Number 2", "List Number 3"}
# 正文里已经自带「1. 」这类序号时不再补前缀，否则 Markdown 会出现双重编号。
_LITERAL_ORDINAL = re.compile(r"^\s*\d+[.、)]")
# 段落切分：一个及以上空行。
_BLOCK_SPLIT = re.compile(r"\n[ \t]*\n")
# 中日韩文字（判断 PDF 段内折行合并时要不要补空格）。
_CJK = re.compile("[　-ヿ㐀-䶿一-鿿豈-﫿]")


class DocumentExtractError(Exception):
    """无法把上传文件转成 Markdown（格式不支持、内容损坏或没有可提取的正文）。"""


@dataclass(frozen=True)
class ExtractedDocument:
    markdown: str  # 转换后的 Markdown 正文（不含 front matter）
    source_format: str  # "md" | "docx" | "pdf" | "txt"
    note: str  # 给人看的提示（前端结果里展示），如 "由 PDF 文本层提取，建议人工校对"


def extract_markdown(data: bytes, filename: str) -> ExtractedDocument:
    """把上传字节流转成 Markdown；filename 只用于判定扩展名。"""
    suffix = Path(filename).suffix.lower()
    if suffix not in SUPPORTED_SUFFIXES:
        raise DocumentExtractError(f"不支持的文件类型：{suffix or '（无扩展名）'}")
    if not data or not data.strip():
        raise DocumentExtractError(f"文件内容为空：{filename}")

    if suffix in {".md", ".markdown"}:
        text, _encoding = _decode(data, filename)
        return ExtractedDocument(markdown=text, source_format="md", note="")

    if suffix == ".txt":
        text, encoding = _decode(data, filename)
        return ExtractedDocument(
            markdown=_paragraphs(text),
            source_format="txt",
            note=_encoding_note(encoding),
        )

    if suffix == ".docx":
        return ExtractedDocument(
            markdown=_docx_markdown(data, filename),
            source_format="docx",
            note="由 Word 文档转换，样式已简化，建议人工校对",
        )

    return ExtractedDocument(
        markdown=_pdf_markdown(data, filename),
        source_format="pdf",
        note="由 PDF 文本层提取，排版已简化，建议人工校对",
    )


def _decode(data: bytes, filename: str) -> tuple[str, str]:
    """UTF-8 优先，失败按 GBK 再试一次；两者都不通则报错。返回 (文本, 实际编码)。"""
    try:
        return data.decode("utf-8"), "utf-8"
    except UnicodeDecodeError:
        try:
            return data.decode("gbk"), "gbk"
        except UnicodeDecodeError as exc:
            raise DocumentExtractError(
                f"无法识别文本编码（UTF-8 / GBK 均失败）：{filename}"
            ) from exc


def _encoding_note(encoding: str) -> str:
    """UTF-8 之外的解码都要提示人工核对乱码。"""
    if encoding == "utf-8":
        return ""
    return f"原文按 {encoding.upper()} 编码解码，建议核对是否有乱码"


def _paragraphs(text: str) -> str:
    """按空行切段，段内换行保留；统一成 LF 并去掉段间多余空行。"""
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    blocks = (block.strip() for block in _BLOCK_SPLIT.split(normalized))
    return "\n\n".join(block for block in blocks if block)


def _docx_markdown(data: bytes, filename: str) -> str:
    """按 body 真实顺序遍历段落与表格，逐块映射成 Markdown。"""
    try:
        document = Document(io.BytesIO(data))
    except Exception as exc:
        raise DocumentExtractError(f"Word 文档无法解析：{filename}") from exc

    chunks: list[str] = []
    for child in document.element.body.iterchildren():
        if child.tag == qn("w:p"):
            chunk = _docx_paragraph(Paragraph(child, document))
        elif child.tag == qn("w:tbl"):
            chunk = _docx_table(Table(child, document))
        else:  # sectPr 等元数据
            continue
        if chunk:
            chunks.append(chunk)

    if not chunks:
        raise DocumentExtractError(f"Word 文档没有可提取的正文：{filename}")
    return "\n\n".join(chunks)


def _docx_paragraph(paragraph: Paragraph) -> str:
    text = " ".join(paragraph.text.split())
    if not text:
        return ""
    style = paragraph.style.name if paragraph.style is not None else ""
    if style in _HEADING_PREFIXES:
        return _HEADING_PREFIXES[style] + text
    if style in _QUOTE_STYLES:
        return f"> {text}"
    if style in _BULLET_STYLES:
        return f"- {text}"
    if style in _NUMBER_STYLES:
        # 自带序号的条目降级成无序列表，避免「1. 1. xxx」。
        return f"- {text}" if _LITERAL_ORDINAL.match(text) else f"1. {text}"
    return text


def _docx_table(table: Table) -> str:
    rows = [[_cell_text(cell) for cell in row.cells] for row in table.rows]
    rows = [row for row in rows if any(cell for cell in row)]
    if not rows:
        return ""
    width = max(len(row) for row in rows)
    padded = [row + [""] * (width - len(row)) for row in rows]
    lines = [_table_row(padded[0]), _table_row(["---"] * width)]
    lines += [_table_row(row) for row in padded[1:]]
    return "\n".join(lines)


def _table_row(cells: list[str]) -> str:
    return "| " + " | ".join(cells) + " |"


def _cell_text(cell: _Cell) -> str:
    parts = [" ".join(paragraph.text.split()) for paragraph in cell.paragraphs]
    return " ".join(part for part in parts if part).replace("|", "\\|")


def _pdf_markdown(data: bytes, filename: str) -> str:
    """逐页取文本层；整份取不到一个字就当作扫描件报错。"""
    try:
        reader = PdfReader(io.BytesIO(data))
        pages = [page.extract_text() or "" for page in reader.pages]
    except Exception as exc:
        raise DocumentExtractError(f"PDF 无法解析：{filename}") from exc

    blocks: list[str] = []
    for page in pages:
        for block in _BLOCK_SPLIT.split(page.strip()):
            line = _join_pdf_lines(block)
            if line:
                blocks.append(line)
    if not blocks:
        raise DocumentExtractError("PDF 没有文本层（可能是扫描件），请提供文字版或 docx")
    return "\n\n".join(blocks)


def _join_pdf_lines(block: str) -> str:
    """PDF 的换行多是排版折行，段内合并成一行；中日韩字符之间补行不插空格。"""
    lines = [line.strip() for line in block.replace("\r", "\n").split("\n")]
    merged = ""
    for line in (line for line in lines if line):
        if not merged:
            merged = line
        elif _CJK.search(merged[-1]) or _CJK.search(line[0]):
            merged += line
        else:
            merged += " " + line
    return merged
