#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""飞书一期试点：晨报索引半自动同步进站（只同步索引元数据）。

口径（见飞书云文档接口方案 §6）：
- 白名单字段只有 日期 / 标题 / 链接；真实项目资料不进白名单、不读正文。
- 同步结果默认草稿未公开：is_public=False、desensitized=False，
  双标记都人工打开前不算可公开。
- 标题与链接只存 data/briefing_index.private.json（data/ 已 gitignore，
  不进公开仓库）；绝不再写前端数据文件——标题静态进前端 bundle 会随
  公开仓库/构建产物泄漏。页面在服务端请求时读私有文件（鉴权后），
  解析时剥离链接；文件缺失时页面显示空提示、不崩。
- 敏感扫描命中（项目名/单号形态/手机号/token 形态等）直接隔离，
  只留在私有文件的 quarantined 里，不进页面。

数据源（--source auto 默认）：
1. lark：用已有 lark-cli（用户身份）读晨报多维表索引，
   base_token 从晨报状态文件读（不打印、不写日志）；
2. local：lark 不可用时回退本地晨报目录的 issue.json + publish_result.json，
   仍只取日期/标题/链接三字段。

用法：
  python scripts/sync_briefing_index.py            # 自动选源，写数据文件
  python scripts/sync_briefing_index.py --dry-run  # 只报告，不写文件
  python scripts/sync_briefing_index.py --source local
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HOME = Path.home()
PRIVATE_OUT = ROOT / "data" / "briefing_index.private.json"
# 旧前端数据文件（已废弃）：标题不得进前端 bundle；同步时顺手清掉残留，
# 且该路径已加入 .gitignore / frontend/.dockerignore 双重拦截。
LEGACY_FRONTEND_OUT = ROOT / "frontend" / "lib" / "briefing-index-data.json"
LARK_CLI = HOME / "workspace" / "tools" / "lark" / "node_modules" / ".bin" / "lark-cli"
CHENBAO = HOME / "workspace" / "goals" / "gregory" / "hidden_files" / "chenbao"

# 敏感模式：命中即隔离。只写通用形态，不写真实客户/单号清单。
SENSITIVE = [
    re.compile(r"龙旗|OPPO|Motherson|SMR", re.I),
    re.compile(r"1[3-9]\d{9}"),                       # 手机号形态
    re.compile(r"\b[A-Za-z0-9_-]{32,}\b"),            # token 形态长串
    re.compile(r"(password|secret|api[_-]?key)\s*[:=]", re.I),
    re.compile(r"\b(?:INC|RLSE)\d{6,}\b"),            # 工单号形态
]


def scan(text: str) -> list[str]:
    return [p.pattern for p in SENSITIVE if p.search(text or "")]


def entry(date: str, title: str, link: str) -> dict:
    """统一条目：默认草稿、双标记关闭；标题与链接只进私有文件。"""
    return {
        "date": date,
        "title": title,
        "link": link,
        "link_hash": hashlib.sha256(link.encode()).hexdigest()[:16] if link else "",
        "status": "draft",
        "is_public": False,
        "desensitized": False,
    }


def from_local() -> list[dict]:
    out: list[dict] = []
    for day in sorted(CHENBAO.glob("2026*")):
        issue_file, result_file = day / "issue.json", day / "publish_result.json"
        if not issue_file.exists():
            continue
        try:
            issue = json.loads(issue_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        date = str(issue.get("date") or f"{day.name[:4]}-{day.name[4:6]}-{day.name[6:]}")
        title = str((issue.get("lead") or {}).get("headline") or issue.get("title") or "")
        link = ""
        if result_file.exists():
            try:
                link = str(json.loads(result_file.read_text(encoding="utf-8")).get("doc_url") or "")
            except (OSError, json.JSONDecodeError):
                link = ""
        if title:
            out.append(entry(date, title, link))
    return out


def from_lark() -> list[dict] | None:
    """读多维表索引；任何失败返回 None 由调用方回退，绝不打印凭证。"""
    state = None
    for cand in sorted(CHENBAO.glob("2026*/.feishu_state.json"), reverse=True):
        try:
            state = json.loads(cand.read_text(encoding="utf-8"))
            break
        except (OSError, json.JSONDecodeError):
            continue
    if not state or not state.get("base_token") or not LARK_CLI.exists():
        return None
    cmd = [
        str(LARK_CLI), "base", "+record-list", "--as", "user",
        "--base-token", str(state["base_token"]),
        "--table-id", str(state.get("table_id") or "晨报"),
        "--field-id", "日期", "--field-id", "头条标题", "--field-id", "云文档链接",
        "--limit", "100", "--format", "json",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if proc.returncode != 0:
        return None
    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return None
    data = payload.get("data") or {}
    records = data.get("records") or data.get("items") or payload.get("records") or []
    out: list[dict] = []
    if not records and isinstance(data.get("data"), list):
        # lark-cli json 格式为矩阵：data.fields 给列名，data.data 给行。
        fields = data.get("fields") or []
        idx = {name: i for i, name in enumerate(fields)}
        for row in data["data"]:
            def cell(name: str) -> str:
                i = idx.get(name)
                return str(row[i]) if i is not None and i < len(row) and row[i] is not None else ""
            date, title, link = cell("日期")[:10], cell("头条标题"), cell("云文档链接")
            m = re.search(r"\((https?://[^)]+)\)", link)
            if m:
                link = m.group(1)
            if date and title:
                out.append(entry(date, title, link))
        return out or None
    for rec in records:
        fields = rec.get("fields") or rec
        date = str(fields.get("日期") or "")[:10]
        title = str(fields.get("头条标题") or "")
        raw_link = fields.get("云文档链接") or ""
        link = raw_link.get("link", "") if isinstance(raw_link, dict) else str(raw_link)
        m = re.search(r"\((https?://[^)]+)\)", link)
        if m:
            link = m.group(1)
        if date and title:
            out.append(entry(date, title, link))
    return out or None


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--source", choices=["auto", "lark", "local"], default="auto")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    source, rows = "local", None
    if args.source in ("auto", "lark"):
        rows = from_lark()
        if rows:
            source = "lark"
        elif args.source == "lark":
            print("lark 源不可用（授权/表结构/网络），未写任何文件。")
            return 2
    if not rows:
        rows = from_local()

    # 幂等：按日期+标题去重，保留最新一条；敏感命中隔离。
    by_key: dict[str, dict] = {}
    quarantined: list[dict] = []
    for row in rows:
        hits = scan(f"{row['title']} {row['link']}")
        if hits:
            quarantined.append({"date": row["date"], "title": row["title"], "hits": hits})
            continue
        by_key[f"{row['date']}|{row['title']}"] = row
    clean = sorted(by_key.values(), key=lambda r: r["date"], reverse=True)

    report = {
        "source": source,
        "total": len(rows),
        "synced_draft": len(clean),
        "quarantined": len(quarantined),
        "publishable": sum(1 for r in clean if r["is_public"] and r["desensitized"]),
        "note": "默认草稿未公开；双标记人工打开前 publishable 恒为 0。",
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if quarantined:
        print("隔离条目（只进私有文件，不进页面）:", json.dumps(quarantined, ensure_ascii=False))
    if args.dry_run:
        return 0

    PRIVATE_OUT.parent.mkdir(parents=True, exist_ok=True)
    PRIVATE_OUT.write_text(
        json.dumps({"source": source, "entries": clean, "quarantined": quarantined},
                   ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    # 不再写任何前端数据文件：标题只留在私有文件，页面服务端运行时读取。
    removed_legacy = False
    if LEGACY_FRONTEND_OUT.exists():
        LEGACY_FRONTEND_OUT.unlink()
        removed_legacy = True
    print(f"已写 {PRIVATE_OUT.relative_to(ROOT)}（私有，含标题与链接，不入库）"
          + ("；已删除旧前端数据文件" if removed_legacy else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
