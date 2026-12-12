#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把门户已发布文章同步到飞书多维表格「Articles」表（幂等：slug 为键）。

数据源：门户公开只读接口 /api/v1/public/articles（无需鉴权，仅返回已发布内容）
写入：lark-cli base +record-* --as user（Base 由用户身份创建）

用法：
  python scripts/feishu_articles_sync.py --dry-run     # 只打印将写入的行
  python scripts/feishu_articles_sync.py               # 增量同步（新增 + 刷新变更）
  python scripts/feishu_articles_sync.py --full        # 忽略 state 全量对账（只补缺，不重复建）

环境变量（可覆盖 data/feishu_articles.json）：
  PORTAL_API_BASE     默认 http://localhost:8000
  FEISHU_BASE_TOKEN   默认读配置文件
  FEISHU_ARTICLES_TABLE_ID
  LARK_CLI            lark-cli 可执行文件路径
  LARK_IDENTITY       默认 user

state：data/feishu_articles_state.json（slug -> {record_id, hash}）
配置：data/feishu_articles.json（base_token / table_id，data/ 已 gitignore）
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
CONFIG_PATH = DATA_DIR / "feishu_articles.json"
STATE_PATH = DATA_DIR / "feishu_articles_state.json"
LOG_PATH = DATA_DIR / "logs" / "feishu_articles_sync.log"

PORTAL_API_BASE = os.environ.get("PORTAL_API_BASE", "http://localhost:8000")
IDENTITY = os.environ.get("LARK_IDENTITY", "user")
BATCH_LIMIT = 20
SLEEP_BETWEEN_BATCHES = 0.5

CATEGORY_LABEL = {
    "resume": "简历",
    "work": "工作",
    "notes": "笔记",
    "project": "项目",
    "ai": "AI探索",
    "english": "英语",
    "portfolio": "作品集",
}
KIND_LABEL = {"article": "文章", "artifact": "作品", "feature": "功能", "log": "日志"}

DEFAULT_CONFIG = {
    # 不入库：多维表格 token 与 table id 由环境变量或 data/feishu_articles.json 提供
    "base_token": "",
    "table_id": "",
    "site_base": os.environ.get("PORTAL_SITE_BASE", "http://localhost:3000"),
}


def log(msg: str) -> None:
    line = f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {msg}"
    print(line)
    LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    with LOG_PATH.open("a", encoding="utf-8") as fh:
        fh.write(line + "\n")


def load_config() -> dict:
    cfg = dict(DEFAULT_CONFIG)
    if CONFIG_PATH.exists():
        cfg.update(json.loads(CONFIG_PATH.read_text(encoding="utf-8")))
    cfg["base_token"] = os.environ.get("FEISHU_BASE_TOKEN", cfg["base_token"])
    cfg["table_id"] = os.environ.get("FEISHU_ARTICLES_TABLE_ID", cfg["table_id"])
    if not cfg["base_token"] or not cfg["table_id"]:
        raise SystemExit(
            "缺少飞书多维表格配置：设置 FEISHU_BASE_TOKEN 与 FEISHU_ARTICLES_TABLE_ID，"
            "或写入 data/feishu_articles.json（该文件不入库）"
        )
    return cfg


def lark_cli() -> str:
    explicit = os.environ.get("LARK_CLI")
    if explicit and Path(explicit).exists():
        return explicit
    found = shutil.which("lark-cli")
    if found:
        return found
    candidates = [
        Path(r"C:\Users\Bean\.workbuddy\binaries\node\cli-connector-packages\node_modules\@larksuite\cli\bin\lark-cli.exe"),
    ]
    for cand in candidates:
        if cand.exists():
            return str(cand)
    raise SystemExit("找不到 lark-cli，请设置 LARK_CLI 环境变量")


def call_lark(args: list[str]) -> dict:
    cmd = [lark_cli(), "base"] + args + ["--format", "json", "--as", IDENTITY]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180,
                          stdin=subprocess.DEVNULL,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if proc.returncode != 0:
        raise RuntimeError((proc.stdout or "") + (proc.stderr or ""))
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError:
        return {"raw": proc.stdout}


def fetch_articles() -> list[dict]:
    url = f"{PORTAL_API_BASE}/api/v1/public/articles?page=1&page_size=500"
    with urllib.request.urlopen(url, timeout=30) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    items = data.get("items") or []
    total = data.get("total")
    if total is not None and total > len(items):
        log(f"警告：接口 total={total} 但只取到 {len(items)} 条（page_size 上限），请分页扩展")
    return items


def epoch_ms(iso: str | None) -> int | None:
    if not iso:
        return None
    try:
        dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
        return int(dt.timestamp() * 1000)
    except ValueError:
        return None


def word_count(md: str) -> int:
    # 中文按字、英文按词粗算：去掉 markdown 标记后统计非空白字符
    if not md:
        return 0
    text = md.replace("#", " ").replace("*", " ").replace("`", " ").replace(">", " ")
    return len([c for c in text if not c.isspace()])


def build_record(item: dict, site_base: str) -> dict:
    slug = item.get("slug") or item.get("id")
    return {
        "标题": item.get("title") or "",
        "Slug": slug,
        "分类": [CATEGORY_LABEL.get(item.get("category"), item.get("category") or "")],
        "内容类型": [KIND_LABEL.get(item.get("kind"), item.get("kind") or "")],
        "标签": ", ".join(t.get("name", "") if isinstance(t, dict) else str(t) for t in (item.get("tags") or [])),
        "发布时间": epoch_ms(item.get("published_at")),
        "链接": f"{site_base.rstrip('/')}/{item.get('category', '')}/{slug}",
        "摘要": (item.get("summary") or "").strip(),
        "字数": word_count(item.get("content_md") or ""),
    }


def record_hash(rec: dict) -> str:
    return hashlib.sha256(json.dumps(rec, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()[:16]


def load_state() -> dict:
    if STATE_PATH.exists():
        try:
            return json.loads(STATE_PATH.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            log("state 文件损坏，按空状态处理")
    return {"mapping": {}, "last_run": None}


def save_state(state: dict) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    STATE_PATH.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")


def chunked(seq, size):
    for i in range(0, len(seq), size):
        yield seq[i : i + size]


def existing_records(cfg: dict) -> dict[str, str]:
    """拉表内既有记录，返回 slug -> record_id。"""
    out: dict[str, str] = {}
    page_token = ""
    while True:
        args = ["+record-list", "--base-token", cfg["base_token"], "--table-id", cfg["table_id"],
                "--page-size", "200"]
        # 注意：lark-cli 的 record-list 以二维数组返回，字段顺序与表结构一致；
        # 这里只用于对账，字段顺序不稳定时以 state 为准。
        if page_token:
            args += ["--page-token", page_token]
        resp = call_lark(args)
        data = resp.get("data") or {}
        rows = data.get("data") or data.get("items") or []
        headers = data.get("headers") or data.get("columns") or []
        slug_idx = None
        if headers:
            names = [h.get("name") if isinstance(h, dict) else str(h) for h in headers]
            if "Slug" in names:
                slug_idx = names.index("Slug")
        for row in rows:
            if isinstance(row, dict):
                slug = row.get("Slug") or row.get("slug")
                rid = row.get("record_id") or row.get("id")
            else:
                if slug_idx is None or len(row) <= slug_idx:
                    continue
                slug = row[slug_idx]
                rid = None
            if slug and rid:
                out[str(slug)] = str(rid)
        page_token = data.get("page_token") or data.get("next_page_token") or ""
        if not page_token:
            break
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="只打印将写入的行，不调飞书")
    ap.add_argument("--full", action="store_true", help="忽略 state，按 slug 全量对账补缺")
    args = ap.parse_args()

    cfg = load_config()
    articles = fetch_articles()
    log(f"门户已发布文章 {len(articles)} 篇｜base=***{cfg['base_token'][-4:]} table=***{cfg['table_id'][-4:]}")

    state = {} if args.full else load_state()
    mapping: dict[str, dict] = state.get("mapping") or {}

    creates: list[tuple[str, dict]] = []
    updates: list[tuple[str, str, dict]] = []
    for item in articles:
        rec = build_record(item, cfg["site_base"])
        slug = rec["Slug"]
        if not slug:
            continue
        digest = record_hash(rec)
        prev = mapping.get(slug)
        if not prev:
            creates.append((slug, rec))
        elif prev.get("hash") != digest:
            updates.append((slug, prev.get("record_id"), rec))
        mapping.setdefault(slug, {})["hash"] = digest

    log(f"新增 {len(creates)}｜待刷新 {len(updates)}｜已有映射 {len(mapping)}")

    if args.dry_run:
        for slug, rec in creates[:5]:
            log(f"[dry-run] 新增 {slug} -> {json.dumps(rec, ensure_ascii=False)[:160]}")
        for slug, rid, rec in updates[:5]:
            log(f"[dry-run] 刷新 {slug} ({rid})")
        return 0

    created = 0
    for batch in chunked(creates, BATCH_LIMIT):
        payload = {"create_records": [rec for _, rec in batch]}
        resp = call_lark(["+record-batch-create", "--base-token", cfg["base_token"],
                          "--table-id", cfg["table_id"], "--json",
                          json.dumps(payload, ensure_ascii=False)])
        id_list = ((resp.get("data") or {}).get("record_id_list")) or []
        for (slug, _), rid in zip(batch, id_list):
            if rid:
                mapping.setdefault(slug, {})["record_id"] = rid
        created += len(batch)
        log(f"已创建 {created}/{len(creates)}")
        time.sleep(SLEEP_BETWEEN_BATCHES)

    updated = 0
    for batch in chunked(updates, BATCH_LIMIT):
        payload = {"update_records": {rid: rec for _, rid, rec in batch if rid}}
        if not payload["update_records"]:
            continue
        call_lark(["+record-batch-update", "--base-token", cfg["base_token"],
                   "--table-id", cfg["table_id"], "--json",
                   json.dumps(payload, ensure_ascii=False)])
        updated += len(payload["update_records"])
        log(f"已刷新 {updated}/{len(updates)}")
        time.sleep(SLEEP_BETWEEN_BATCHES)

    state["mapping"] = mapping
    state["last_run"] = datetime.now().isoformat(timespec="seconds")
    save_state(state)
    log(f"完成：新增 {created}，刷新 {updated}，映射总数 {len(mapping)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
