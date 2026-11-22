"""把《新概念英语》课件 JSON（courseband 格式）解包成课文原文 + 译文。

输入：课件 JSON 目录（每讲一个，content.html_structure 是 base64 HTML）
输出：JSONL，一行一课：{"lesson_no": 1, "lesson_end": 2, "unit_no": 1, "text_en": "...", "text_zh": "..."}

用法：python scripts/extract_nce_scripts.py --src <课件目录> --out data/nce1-scripts.jsonl

HTML 结构：<p>英文</p> 后面跟 <div class="chinese">中文</div>，逐句成对。
"""

from __future__ import annotations

import argparse
import base64
import html as html_lib
import json
import pathlib
import re
import sys

DEFAULT_SRC = pathlib.Path("C:/Users/Bean/Desktop/nce1")
DEFAULT_OUT = pathlib.Path("data/nce1-scripts.jsonl")

TOKEN_RE = re.compile(
    r"<p[^>]*>(?P<en>.*?)</p>"
    r"|<div[^>]*class=\"[^\"]*chinese[^\"]*\"[^>]*>(?P<zh>.*?)</div>",
    re.DOTALL | re.IGNORECASE,
)
TAG_RE = re.compile(r"<[^>]+>")
BR_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
WS_RE = re.compile(r"[ \t\u00a0]+")


def clean(fragment: str) -> str:
    """去标签、还原实体、把 <br> 变成换行，压掉多余空白。"""
    text = BR_RE.sub("\n", fragment)
    text = TAG_RE.sub("", text)
    text = html_lib.unescape(text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = [WS_RE.sub(" ", line).strip() for line in text.split("\n")]
    return "\n".join(line for line in lines if line)


def extract(html: str) -> list[tuple[str, str]]:
    """按顺序配对：累积英文段，遇到中文块时合并成一个对照单元。

    课件里一句话可能被拆成两个 <p> 却只给一个中文块；不合并就会中英错位。
    """
    pairs: list[tuple[str, str]] = []
    buffer: list[str] = []
    for match in TOKEN_RE.finditer(html):
        if match.group("en") is not None:
            en = clean(match.group("en"))
            if en:
                buffer.append(en)
            continue
        zh = clean(match.group("zh") or "")
        if buffer:
            pairs.append((" ".join(buffer), zh))
            buffer = []
        elif zh:
            pairs.append(("", zh))
    if buffer:
        pairs.append((" ".join(buffer), ""))
    return pairs


def main() -> int:
    parser = argparse.ArgumentParser(description="解包 NCE 课件 JSON，导出课文原文与译文 JSONL")
    parser.add_argument("--src", type=pathlib.Path, default=DEFAULT_SRC, help="课件 JSON 目录")
    parser.add_argument("--out", type=pathlib.Path, default=DEFAULT_OUT, help="输出 JSONL 路径")
    args = parser.parse_args()
    src_dir: pathlib.Path = args.src
    out_path: pathlib.Path = args.out
    if not src_dir.is_dir():
        print(f"课件目录不存在：{src_dir}", file=sys.stderr)
        return 1
    files = sorted(src_dir.glob("*.json"))
    rows: list[dict] = []
    report: list[str] = []
    for path in files:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            report.append(f"跳过 {path.name}：{exc}")
            continue
        meta = data.get("metadata") or {}
        lesson_id = meta.get("lesson_id")
        structure = (data.get("content") or {}).get("html_structure") or {}
        if not lesson_id or structure.get("encoding") != "base64":
            report.append(f"跳过 {path.name}：缺 lesson_id 或非 base64")
            continue
        html = base64.b64decode(structure.get("content") or "").decode("utf-8", "replace")
        pairs = extract(html)
        ens = [en for en, _ in pairs if en]
        zhs = [zh for _, zh in pairs if zh]
        if not ens:
            report.append(f"跳过 {path.name}：解不出英文段落")
            continue
        # 课件里的 lesson_id 与教材站课时页一致：一讲两课，课次号 = id - 1，首课号 = 2*unit-1
        unit = int(lesson_id) - 1
        lesson_no = unit * 2 - 1
        rows.append(
            {
                "lesson_no": lesson_no,
                "lesson_end": lesson_no + 1,
                "unit_no": unit,
                "title": meta.get("title", ""),
                "text_en": "\n\n".join(ens),
                "text_zh": "\n\n".join(zhs),
            }
        )
        flag = "" if len(ens) == len(zhs) else f"  ⚠ 行数不齐 en={len(ens)} zh={len(zhs)}"
        report.append(f"{path.name}: unit {unit:>2} 段对 {len(ens)}/{len(zhs)}{flag}")

    rows.sort(key=lambda row: row["lesson_no"])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")

    print(f"解出 {len(rows)} 讲 → {out_path}")
    odd = [line for line in report if "⚠" in line or "跳过" in line]
    print(f"异常 {len(odd)} 条；样例 6 条：")
    for line in report[:6]:
        print("  " + line)
    if odd:
        print("异常清单：")
        for line in odd:
            print("  " + line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
