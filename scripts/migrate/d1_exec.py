"""D1 执行器：把 SQL 送到目标库的两个出口，外加 SQL 字面量转义。

两个出口服务两种场景，刻意不合并
    WranglerExecutor —— 真实库。`--local` 打 wrangler 的本地 D1（落在
        .wrangler/state 下的 SQLite），`--remote` 打 Cloudflare 上的库。
        **测试绝不使用本实现**（派工单硬约束：测试禁止连接远程 D1）。
    SqliteExecutor —— 本地演练与测试。用标准库 sqlite3 直连一个临时文件库，
        不依赖 wrangler、不联网、不碰任何凭据。派工单指定的「本地库演练」通道。

为什么两条出口跑的是**同一段 SQL 文本**
    若 sqlite 出口走参数绑定、wrangler 出口走字符串拼接，就会出现「本地演练通过、
    远程失败」的又一种漂移。因此统一走字符串路线，由 sql_literal() 负责转义
    （单引号翻倍、None → NULL、bool → 0/1，规则与 SQLite 一致）。代价是值必须
    全部内联进 SQL，收益是两条出口的行为逐字节相同。

执行器接口只有两个方法
    execute(sql)     —— 单条语句，返回结果行（写操作用不到返回值）。
    run_script(sql)  —— 一段可能含多条语句的脚本，不返回行。
分开是因为 sqlite3 的 Connection.execute 只接受单条语句，而 executescript
不接受参数也不返回行；wrangler 的 --command 与 --file 正好是同一种分工。
"""

from __future__ import annotations

import json
import shutil
import sqlite3
import subprocess
import tempfile
from collections.abc import Sequence
from dataclasses import dataclass
from os import name as os_name
from pathlib import Path
from typing import Any, Protocol

# 仓库根：wrangler 必须在这个目录下运行才能读到 wrangler.toml（D1 binding 与
# database_id 都在里面）。
REPO_ROOT = Path(__file__).resolve().parents[2]

# 默认迁移文件（schema）。sqlite 出口在导入前自动应用它，保证「本地演练的库」
# 与「远程的库」结构一致。
DEFAULT_SCHEMA_PATH = REPO_ROOT / "migrations" / "0001_init.sql"


class ExecutorError(RuntimeError):
    """执行器失败（wrangler 不存在/非零退出/输出不可解析、SQLite 报错）。

    消息只含命令与退出码，**不回显 SQL 正文**——SQL 里带着文章内容，
    而日志不可撤回（scripts/publish 的报告纪律同一取向）。
    """


class Executor(Protocol):
    """SQL 出口协议。写路径与读路径（快照导出）都只依赖这两个方法。"""

    def execute(self, sql: str) -> list[dict[str, Any]]:
        """执行单条 SQL，返回结果行列表（每行是 dict）。"""
        ...

    def run_script(self, sql: str) -> None:
        """执行一段可能含多条语句的 SQL 脚本；不返回行。"""
        ...


# =========================================================================
# SQL 字面量
# =========================================================================


def sql_literal(value: object) -> str:
    """把 Python 值转成 SQL 字面量（供两条出口共用）。

    支持 None / bool / int / str；其余类型抛 TypeError 而不是 str() 一把梭——
    str() 会把一个 dict 变成 "{'a': 1}" 存进 TEXT 列，下次读出来是个畸形的 JSON，
    而这种错误要到 M1 读取时才炸。

    NUL 字符（\\x00）显式拒绝：SQLite 的 TEXT 存不下它，静默截断会让正文
    在往返后少一段，且 diff 看不出来。
    """
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str):
        if "\x00" in value:
            raise ExecutorError("值含 NUL 字符（\\x00），SQLite TEXT 存不下，拒绝写入")
        return "'" + value.replace("'", "''") + "'"
    raise ExecutorError(f"不支持作为 SQL 字面量的类型：{type(value).__name__}")


# =========================================================================
# sqlite3 直连出口（本地演练 + 测试）
# =========================================================================


class SqliteExecutor:
    """直连一个 SQLite 文件库；schema 由调用方先应用（apply_schema）。"""

    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)
        self._conn: sqlite3.Connection | None = None

    def _connect(self) -> sqlite3.Connection:
        if self._conn is None:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(self.path)
            conn.row_factory = sqlite3.Row
            self._conn = conn
        return self._conn

    def execute(self, sql: str) -> list[dict[str, Any]]:
        conn = self._connect()
        try:
            cursor = conn.execute(sql)
        except sqlite3.Error as exc:
            raise ExecutorError(f"SQLite 执行失败：{exc}") from exc
        if cursor.description is None:
            conn.commit()
            return []
        return [dict(row) for row in cursor.fetchall()]

    def run_script(self, sql: str) -> None:
        conn = self._connect()
        try:
            # executescript 会先提交挂起的事务再整段执行，正适合 DDL 与批量写。
            conn.executescript(sql)
        except sqlite3.Error as exc:
            raise ExecutorError(f"SQLite 脚本执行失败：{exc}") from exc

    def close(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None

    def __enter__(self) -> SqliteExecutor:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()


# =========================================================================
# wrangler 出口（真实库）
# =========================================================================


@dataclass(frozen=True)
class WranglerExecutor:
    """经 `npx wrangler d1 execute` 操作 D1。

    database: 库名或 binding（wrangler d1 execute 的位置参数两种都认）。
              默认 "DB"——wrangler.toml 里 [[d1_databases]] 的 binding 名。
    local:    True → --local（wrangler 本地 D1）；False → --remote（线上库）。
    cwd:      wrangler 的工作目录，必须含 wrangler.toml。
    """

    database: str = "DB"
    local: bool = False
    cwd: Path = REPO_ROOT

    @property
    def label(self) -> str:
        return f"wrangler-{'local' if self.local else 'remote'}"

    def execute(self, sql: str) -> list[dict[str, Any]]:
        return self._run(["--command", sql])

    def run_script(self, sql: str) -> None:
        # 走临时文件而不是 --command：批量写动辄几十条语句，wrangler 对
        # --command 的多语句支持不如 --file 确定；文件路径也避免把整段 SQL
        # 摊在进程命令行里（`ps` / 任务管理器可见）。
        # 临时文件用完即删——里面是文章正文，多留一秒都是多一秒暴露面。
        handle = tempfile.NamedTemporaryFile(
            "w", suffix=".sql", prefix="d1-", encoding="utf-8", delete=False, newline="\n"
        )
        try:
            with handle:
                handle.write(sql)
            self._run(["--file", handle.name])
        finally:
            Path(handle.name).unlink(missing_ok=True)

    def _run(self, extra: Sequence[str]) -> list[dict[str, Any]]:
        argv = [
            *_wrangler_prefix(),
            "d1",
            "execute",
            self.database,
            "--local" if self.local else "--remote",
            "--json",
            *extra,
        ]
        try:
            proc = subprocess.run(
                argv,
                cwd=str(self.cwd),
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=False,
            )
        except OSError as exc:
            raise ExecutorError(
                f"无法启动 wrangler（{argv[0]}）：{exc}。请确认已安装 Node 与 wrangler"
                f"（npm install 后 npx --no-install wrangler --version 应能出版本号）"
            ) from exc
        if proc.returncode != 0:
            raise ExecutorError(
                f"wrangler d1 execute 失败（退出码 {proc.returncode}，库 {self.database}）。"
                f"stderr 摘要：{_tail(proc.stderr)}"
            )
        return _parse_rows(proc.stdout)


def _wrangler_prefix() -> list[str]:
    """拼出 wrangler 的启动命令。

    为什么不是裸 ["npx", ...]：Windows 上 npx 是 npx.cmd，而 CreateProcess 不会
    按 PATHEXT 补扩展名，直接 exec 会 FileNotFoundError（本机已实测）。
    故 Windows 走 `cmd /c npx`，POSIX 直接 exec npx。两条分支的**参数表完全一致**
    （只有前缀不同），不存在「Windows 和 Linux 跑不同 wrangler 参数」的漂移。

    用 --no-install：wrangler 已是 devDependency，装好了就直接用；没装好就立刻
    失败并指向 npm install，而不是默默去 registry 拉一个版本不可控的 wrangler。
    """
    if os_name == "nt":
        shell = shutil.which("cmd") or "cmd"
        return [shell, "/c", "npx", "--no-install", "wrangler"]
    return ["npx", "--no-install", "wrangler"]


def _parse_rows(stdout: str) -> list[dict[str, Any]]:
    """解析 `wrangler d1 execute --json` 的输出，摊平出全部结果行。

    输出形如 [{"results": [{...}], "success": true, "meta": {...}}, ...]，
    一段脚本有几个语句就有几个元素。用 raw_decode 从第一个 `[`/`{` 开始解析，
    容忍 wrangler 在 JSON 前打印的横幅/告警（它确实会）。
    """
    text = stdout.strip()
    starts = [index for index in (text.find("["), text.find("{")) if index != -1]
    if not starts:
        raise ExecutorError("wrangler 输出里找不到 JSON（--json 未生效或命令未真正执行）")
    try:
        payload, _ = json.JSONDecoder().raw_decode(text[min(starts) :])
    except json.JSONDecodeError as exc:
        raise ExecutorError(f"wrangler 输出不是合法 JSON：{exc.msg}") from exc

    if isinstance(payload, dict):
        payload = [payload]
    rows: list[dict[str, Any]] = []
    for item in payload:
        if isinstance(item, dict) and isinstance(item.get("results"), list):
            rows.extend(dict(row) for row in item["results"])
    return rows


def _tail(text: str, limit: int = 400) -> str:
    """取 stderr 末尾一段（报错信息通常在最后）；不含换行的空白折叠成单行。"""
    collapsed = " ".join(text.split())
    if not collapsed:
        return "(空)"
    return collapsed[-limit:]


# =========================================================================
# schema 应用
# =========================================================================


def apply_schema(executor: Executor, schema_path: Path = DEFAULT_SCHEMA_PATH) -> None:
    """把 migrations/0001_init.sql 应用到目标库。

    sqlite 出口在导入前必须调一次（保证本地演练的库结构与线上一致）；
    wrangler 出口**不调**——线上 schema 由 `wrangler d1 migrations apply` 单独
    管理并记录在 d1_migrations 表里，迁移脚本再执行一遍 DDL 会绕过那本账。
    """
    path = Path(schema_path)
    if not path.is_file():
        raise ExecutorError(f"schema 文件不存在：{path}")
    executor.run_script(path.read_text(encoding="utf-8"))
