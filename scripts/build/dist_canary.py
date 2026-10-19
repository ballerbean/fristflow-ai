"""dist canary 扫描：私有内容不许出现在构建产物里（TM-014 的第三道落点）。

设计依据
    docs/后端重构-D1架构-v2.md §3.3 TM-014（构建期 D1 查询写错 → 私有行泄漏进
    公开产物）的缓解：「查询收敛到单一函数 + 单测断言零输出 + **CI 构建产物
    canary 扫描**」。本脚本就是第三项。

为什么需要第三道
    前两道都在**写快照之前**：SQL WHERE 决定取哪些行，_reject_private_rows 断言
    取回来的行。若哪天有人绕过 content_sync.py 直接改了 data/content-snapshot.json
    （它是 gitignored 的派生物，手改没有代码 review 拦着），前两道一道都不生效。
    这一道看的是**最终产物**：不管快照怎么来的，dist 里出现私有内容就红。

canary 是什么
    fixture 里那些**非公开行**的正文/标题/摘要（tests/fixtures/migrate/
    d1-snapshot.json 的 publish=0 与 draft=1 两行）。它们与公开行的区别就是
    「本该被挡在外面」，所以拿它们当探测器：dist 里出现其中任何一段，
    说明隐私闸在某处失效了。

    只扫 dist，**不扫** data/ 或 tests/——fixture 本身当然在仓库里，
    扫它是自相矛盾。

报告纪律
    命中时只报「哪个文件、哪篇私有条目」，**不回显 canary 原文**。canary 原文
    就是私有内容本身，把它打进日志等于又泄露一次（logs 不可撤回）。

匹配形态
    同一段文字在产物里可能以两种形态出现：原样（JSON / RSS / 纯文本）与
    HTML 转义后（`&` → `&amp;`、`<` → `&lt;`）。两种都扫，漏一种就是漏一道门。
"""

from __future__ import annotations

import argparse
import json
import sys
from html import escape
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_FIXTURE = REPO_ROOT / "tests" / "fixtures" / "migrate" / "d1-snapshot.json"
DEFAULT_DIST = REPO_ROOT / "dist"

# 退出码：0 干净；1 命中私有内容 / 参数或 fixture 有问题。
EXIT_OK = 0
EXIT_LEAK = 1


class CanaryError(Exception):
    """fixture 读不到或形状不对（扫不了就等于没扫，必须显式失败）。"""


def private_canaries(fixture: Path) -> dict[str, tuple[str, ...]]:
    """从 fixture 的非公开行提取 canary：{条目标识: (原文, ...)}。

    标识用 `collection/id`，不含正文——它要进日志。
    """
    path = Path(fixture)
    if not path.is_file():
        raise CanaryError(f"fixture 不存在：{path}")
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise CanaryError(f"fixture 读不懂：{exc}") from exc
    rows = payload.get("articles")
    if not isinstance(rows, list):
        raise CanaryError(f"fixture {path} 缺少 articles 数组")

    canaries: dict[str, tuple[str, ...]] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        if int(row.get("publish", 1)) == 1 and int(row.get("draft", 0)) == 0:
            continue  # 公开行不当探测器：它的内容**应该**在产物里
        label = f"{row.get('collection')}/{row.get('id')}"
        texts = [
            str(row[field])
            for field in ("body", "title", "summary")
            if isinstance(row.get(field), str) and row[field].strip()
        ]
        if texts:
            canaries[label] = tuple(texts)
    if not canaries:
        raise CanaryError(
            f"fixture {path} 里没有非公开行——没有探测器，扫描就是空转。"
            f"请确认 fixture 仍含 publish=0 或 draft=1 的合成行。"
        )
    return canaries


def _variants(text: str) -> tuple[bytes, ...]:
    """同一段文字的两种产物形态：原样与 HTML 转义后。"""
    seen: list[bytes] = []
    for candidate in (text, escape(text)):
        encoded = candidate.encode("utf-8")
        if encoded not in seen:
            seen.append(encoded)
    return tuple(seen)


def scan_dist(
    dist: Path,
    canaries: dict[str, tuple[str, ...]],
    *,
    extra: tuple[str, ...] = (),
) -> list[tuple[str, str]]:
    """扫 dist 下全部文件，返回 [(文件相对路径, 私有条目标识), ...]（空 = 干净）。

    按字节扫而不是按文本扫：产物里有 png/woff 等二进制，按文本读要先猜编码，
    而猜错就是漏扫。canary 是 UTF-8 字节序列，二进制文件里不可能「碰巧」
    含有一整段中文正文。
    """
    root = Path(dist)
    if not root.is_dir():
        raise CanaryError(f"dist 目录不存在：{root}（先跑 npm run build）")

    needles: list[tuple[bytes, str]] = []
    for label, texts in canaries.items():
        for text in texts:
            for variant in _variants(text):
                needles.append((variant, label))
    for marker in extra:
        if marker.strip():
            for variant in _variants(marker):
                needles.append((variant, "命令行 --canary"))

    hits: list[tuple[str, str]] = []
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        try:
            blob = path.read_bytes()
        except OSError:
            continue
        relative = path.relative_to(root).as_posix()
        for needle, label in needles:
            if needle in blob:
                hits.append((relative, label))
                break  # 一个文件报一次就够，不用把所有命中的 canary 列全
    return hits


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="dist_canary.py",
        description=(
            "扫描构建产物 dist/，确认 fixture 里的私有行（publish=0 / draft=1）"
            "一段都没漏出去。命中即非零退出。"
        ),
    )
    parser.add_argument("--dist", default=str(DEFAULT_DIST), help="构建产物目录")
    parser.add_argument("--fixture", default=str(DEFAULT_FIXTURE), help="含私有行的 fixture JSON")
    parser.add_argument(
        "--canary",
        action="append",
        default=[],
        help="额外的字面探针，可重复；原文会出现在产物里才算命中",
    )
    args = parser.parse_args(argv)

    try:
        canaries = private_canaries(Path(args.fixture))
        hits = scan_dist(Path(args.dist), canaries, extra=tuple(args.canary))
    except CanaryError as exc:
        print(f"canary 扫描失败：{exc}", file=sys.stderr)
        return EXIT_LEAK

    if hits:
        print(
            f"隐私闸告警：dist 里出现 {len(hits)} 个文件含有私有 fixture 内容。",
            file=sys.stderr,
        )
        for relative, label in hits:
            print(f"  {relative}  ←  {label}", file=sys.stderr)
        print(
            "私有内容泄漏进公开产物。请检查 data/content-snapshot.json 是否被绕过 "
            "content_sync.py 手工改过，以及 content_sync.py 的隐私闸是否被放宽。",
            file=sys.stderr,
        )
        return EXIT_LEAK

    print(
        f"canary 扫描通过：dist/ 下 {len(list(Path(args.dist).rglob('*')))} 个条目，"
        f"{len(canaries)} 组私有探针（{'、'.join(sorted(canaries))}）零命中。"
    )
    return EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
