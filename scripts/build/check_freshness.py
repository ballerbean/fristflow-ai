"""快照新鲜度校验：CI fallback 的门槛（§6.4）。

设计依据
    docs/后端重构-D1架构-v2.md §6.4「构建对外部服务的依赖」：D1 导出失败则用
    快照仓最近一次导出，构建不中断但审计告警。docs/后端重构-迁移与运维.md §6
    明确「check_freshness.py 是 M2 的活」。

为什么需要它
    fallback 的意思是「D1 挂了也发出版」。但拿一份**三个月前**的快照发出去，
    访客看到的是陈旧内容，而作业显示绿色——那比构建失败更糟。故 fallback 之后
    必须过一道新鲜度门槛：太旧就失败，让「D1 挂了」这件事以红色出现。

新鲜度信号为什么是 `latest_updated_at`
    它是内容的事实属性（最近一次改动的时间），不随文件搬运变化。文件 mtime
    不行：git checkout 会重置 mtime，而 git 也不保存它——同一份快照在不同机器上
    mtime 差几天到几个月。

读的是哪个文件
    快照仓的 `manifest.json`（export.py 写的），**不是** data/content-snapshot.json。
    后者在 fallback 路径上的 latest_updated_at 来自前者（见 content_sync.py 的
    _manifest_freshness），读源头比读副本可靠。

--max-age 的写法
    `<天数>d` / `<小时>h` / `<分钟>m`，可组合（如 `36h`、`1d12h`）。不引入
    dateutil：三种单位手写解析不到 20 行，而为一个 CI 门槛加依赖不值。
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

# 退出码：0 够新；1 太旧/读不到/格式不对。
EXIT_OK = 0
EXIT_STALE = 1

_UNITS = {"m": ("分钟", 60), "h": ("小时", 3600), "d": ("天", 86400)}


class FreshnessError(Exception):
    """manifest 读不到、缺字段或时间形态不认识。"""


def parse_duration(text: str) -> timedelta:
    """解析 `<数量><单位>` 组合，如 `7d`、`36h`、`1d12h`。

    单位大小写不敏感；纯数字按天（`--max-age 7` 等价 `7d`）。解析不出来就抛错，
    不猜——把 `7x` 当成 7 天会让门槛静默失效。
    """
    raw = text.strip().lower()
    if not raw:
        raise FreshnessError("--max-age 不能为空")
    total = 0
    number = ""
    matched = False
    for char in raw:
        if char.isdigit():
            number += char
            continue
        if char in _UNITS and number:
            total += int(number) * _UNITS[char][1]
            number = ""
            matched = True
            continue
        raise FreshnessError(f"--max-age 无法解析：{text!r}（示例：7d、36h、1d12h）")
    if number:
        # 结尾没有单位的纯数字按天计。
        total += int(number) * _UNITS["d"][1]
        matched = True
    if not matched:
        raise FreshnessError(f"--max-age 无法解析：{text!r}")
    return timedelta(seconds=total)


def parse_timestamp(value: Any, *, field: str) -> datetime:
    """解析 ISO-8601 时间戳为 aware datetime。

    只认带时区的形态（export.py 写的就是 ...Z）。认不出本地时间的时区，
    而构建机时区未知——把 `2026-10-01T00:00:00` 当本地时间会让同一份 manifest
    在北京与 UTC 两台机器上得出不同结论。
    """
    if not isinstance(value, str) or not value.strip():
        raise FreshnessError(f"{field} 缺失或不是字符串")
    text = value.strip()
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError as exc:
        raise FreshnessError(f"{field} 不是合法 ISO-8601 时间戳：{text!r}") from exc
    if parsed.tzinfo is None:
        raise FreshnessError(f"{field} 缺时区（export.py 写的是 ...Z）：{text!r}")
    return parsed


def check_freshness(
    manifest_path: Path,
    *,
    max_age: timedelta,
    now: datetime | None = None,
) -> tuple[datetime, timedelta]:
    """读 manifest 并算出年龄，返回 (latest_updated_at, 距今多久)。够不够新由调用方判。

    `latest_updated_at` 缺失或不是带时区的 ISO-8601 时**直接抛错**（退出码 1）：
    空库里没有「最近一次改动」，拿空内容发出版与拿陈旧内容发出版是同一类事故。
    """
    path = Path(manifest_path)
    if not path.is_file():
        raise FreshnessError(f"manifest 不存在：{path}")
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise FreshnessError(f"manifest 读不懂：{exc}") from exc
    if not isinstance(payload, dict):
        raise FreshnessError("manifest 顶层不是对象")

    latest = parse_timestamp(payload.get("latest_updated_at"), field="latest_updated_at")
    reference = now or datetime.now(timezone.utc)
    if reference.tzinfo is None:
        reference = reference.replace(tzinfo=timezone.utc)
    return latest, reference - latest


def _humanize(delta: timedelta) -> str:
    seconds = int(delta.total_seconds())
    if seconds < 0:
        return "未来时间（时钟不一致？）"
    days, remainder = divmod(seconds, 86400)
    hours, remainder = divmod(remainder, 3600)
    minutes = remainder // 60
    parts: list[str] = []
    if days:
        parts.append(f"{days} 天")
    if hours:
        parts.append(f"{hours} 小时")
    if minutes and not days:
        parts.append(f"{minutes} 分钟")
    return "".join(parts) or "不到 1 分钟"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="check_freshness.py",
        description=(
            "校验快照 manifest 的新鲜度（§6.4 fallback 门槛）。太旧即非零退出，"
            "让「D1 挂了」以红色出现而不是静默发布陈旧内容。"
        ),
    )
    parser.add_argument("manifest", help="manifest.json 路径（快照仓根目录下那份）")
    parser.add_argument(
        "--max-age",
        default="7d",
        help="允许的最大年龄（默认 7d；支持 30m / 36h / 1d12h）",
    )
    args = parser.parse_args(argv)

    try:
        max_age = parse_duration(args.max_age)
        latest, age = check_freshness(Path(args.manifest), max_age=max_age)
    except FreshnessError as exc:
        print(f"新鲜度校验失败：{exc}", file=sys.stderr)
        return EXIT_STALE

    if age > max_age:
        print(
            f"快照太旧：latest_updated_at={latest.isoformat()}，"
            f"距今 {_humanize(age)}，超过上限 {args.max_age}。"
            f"D1 导出失败时可以用旧快照兜底，但太旧就不能发——"
            f"请先恢复 D1 或更新快照仓。",
            file=sys.stderr,
        )
        return EXIT_STALE

    print(
        f"快照够新：latest_updated_at={latest.isoformat()}，"
        f"距今 {_humanize(age)}（上限 {args.max_age}）。"
    )
    return EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
