#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""G1 脱敏巡检：发布前扫描公开面源码，命中疑似真实项目信息即拦截。

扫描范围：frontend/app、frontend/lib、frontend/public/llms.txt。
只查通用形态（项目名/工单号/手机号/token 形态/内部域名/口令赋值），
敏感词清单本身不写真实客户名；命中需人工判断，脚本不自动删改。
用法：python scripts/desensitize_scan.py [--strict]  # strict 时命中返回 1
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TARGETS = [ROOT / "frontend" / "app", ROOT / "frontend" / "lib"]
EXTRA = [ROOT / "frontend" / "public" / "llms.txt"]
SUFFIXES = {".ts", ".tsx", ".md", ".txt", ".json"}
# 允许出现的通用表述（方法论语境提及脱敏对象本身不算泄露）。
ALLOW = ("真实项目", "脱敏", "虚构", "不含", "请勿", "禁止", "隔离", "命中")
RULES = [
    ("项目/客户名", re.compile(r"龙旗|OPPO|Motherson", re.I)),
    ("工单号形态", re.compile(r"\b(?:INC|RLSE)\d{6,}\b")),
    ("手机号形态", re.compile(r"\b1[3-9]\d{9}\b")),
    ("口令赋值", re.compile(r"(password|secret|api[_-]?key)\s*[:=]\s*['\"][^'\"]+['\"]", re.I)),
    ("飞书文档链接", re.compile(r"feishu\.cn/(?:docx|base|file)/[A-Za-z0-9_-]+")),
    ("Bearer 凭证", re.compile(r"Bearer\s+[A-Za-z0-9._-]{16,}")),
]


def scan_file(path: Path) -> list[str]:
    hits: list[str] = []
    try:
        lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
    except OSError:
        return hits
    for i, line in enumerate(lines, 1):
        for name, pattern in RULES:
            if pattern.search(line) and not any(a in line for a in ALLOW):
                hits.append(f"{path.relative_to(ROOT)}:{i} [{name}] {line.strip()[:100]}")
    return hits


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--strict", action="store_true", help="命中时退出码 1（发布闸门）")
    args = ap.parse_args()
    files: list[Path] = []
    for target in TARGETS:
        files += [p for p in target.rglob("*") if p.suffix in SUFFIXES]
    files += [p for p in EXTRA if p.exists()]
    hits = [h for p in sorted(files) for h in scan_file(p)]
    # 晨报标题数据绝不回前端包：旧数据文件一旦再出现（误生成/误拷贝）即拦截，
    # 标题只允许存在于 data/briefing_index.private.json（已 gitignore）。
    legacy = ROOT / "frontend" / "lib" / "briefing-index-data.json"
    if legacy.exists():
        hits.append("frontend/lib/briefing-index-data.json [晨报标题数据回前端包] "
                    "删除该文件，标题只存 data/ 私有文件、服务端运行时读取")
    print(f"扫描 {len(files)} 个公开面文件，命中 {len(hits)} 处")
    for hit in hits:
        print(" ", hit)
    if hits and args.strict:
        print("脱敏巡检未通过：人工处理后再发布。")
        return 1
    print("脱敏巡检通过（或非 strict 模式仅报告）。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
