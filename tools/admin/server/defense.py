"""admin 队列与既有三层防线之间的适配器（A09）。

设计依据：docs/admin-架构设计.md §6「与既有三层防线的复用关系」。
威胁定位：TM-001（critical）——私有工作内容泄露且不可撤回。

本文件的定位（务必先读这段，再决定要不要改它）
    admin server 是 Node/TypeScript，`scripts/publish/` 是 Python，
    **跨语言无法直接 import**。因此「import 复用」在本项目的落地形态是：
    本适配器以**子进程**方式被 admin 调用，内部 `import` 既有的
    `policy` / `scanner` / `convert` 模块并调用它们的既有函数。

    **本文件不实现任何判定、扫描或转换逻辑**——一行都没有。
    它只做三件事：把 JSON 入参 unpack、调用既有函数、把结果 pack 成 JSON。
    因此：
       - 改 `policy.py` 的目录默认值表 → admin 立即跟随，无需同步两处；
       - 改 `scanner.py` 的规则集 → admin 立即跟随；
       - 既有 126 项 pytest 仍是这些逻辑的唯一真相源。

    如果未来需要在这里写「如果 X 就 Y」的业务判断，那是设计走偏了：
    该判断属于 policy / scanner / convert 之一，应该加到那里去
    （并补对应的 pytest），而不是在本文件里长出一个第二份实现。

协议
    用法：python defense.py --step <policy|scan|convert> < payload.json
    输入：stdin 上的一个 JSON 对象（各步骤字段见下）
    输出：stdout 上的**一行** JSON
    退出码：0 步骤执行完毕（结果在 body 里，含 allowed=false / findings 非空）
            2 仅 scan：有命中（与 scanner.py 的 EXIT_FINDINGS 一致）
            1 无法执行（入参非法、文件读不到、模块异常）

    为什么内容走 stdin 而不走命令行参数：命令行参数在 Windows 上会出现在
    进程列表里（tasklist / wmic 可读），front matter 与正文都可能含敏感键值。

脱敏
    本文件输出的 `reason` / `context` 全部来自 Python 侧既有模块的既有输出：
      - `policy.reason`：可读原因，含归一化后的源路径（元数据，非正文）；
      - `scanner.Finding.context`：**已完成脱敏**（命中片段替换为 [已屏蔽]）。
    两者都不含文件正文。admin 的 TS 侧仍会再收敛一层：只把错误码与计数
    透给前端，`reason` 不进 ApiError.message（见 pipeline.ts 的说明）。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

# 仓库根：tools/admin/server/defense.py → parents[3] 即站点仓库根。
_REPO_ROOT = Path(__file__).resolve().parents[3]

# 与 sync.py 自己的做法一致（sync.py:43）：把 scripts/publish/ 放到 sys.path，
# 然后 import 其中的模块。scripts/ 下没有 __init__.py，namespace 包在部分
# 调用方式下不可用，直接入目录是最稳的形态。
sys.path.insert(0, str(_REPO_ROOT / "scripts" / "publish"))

import convert  # noqa: E402
import policy  # noqa: E402
import scanner  # noqa: E402
import sync  # noqa: E402

# 退出码契约。2 与 scripts/publish/scanner.py 的 EXIT_FINDINGS 对齐，
# 让「命中即中止」这个语义在适配器边界上同样可见。
EXIT_OK = 0
EXIT_FINDINGS = 2
EXIT_ERROR = 1

STEPS: tuple[str, ...] = ("policy", "scan", "convert")


class AdapterError(Exception):
    """适配器自身无法执行（入参非法、文件读不到、模块异常）。

    消息必须是脱敏的：只描述「哪一步、什么类别」失败，
    绝不嵌入文件内容或 Python  traceback（traceback 会带出本地绝对路径）。
    """


# ===========================================================================
# 三个步骤
# ===========================================================================


def step_policy(payload: dict[str, Any]) -> dict[str, Any]:
    """放行判定：复用 `policy.decide()`。

    入参字段：
        source      主库相对路径（必填）。admin 上传的文件本身不带目录信息，
                    因此这个路径必须由调用方显式给出；缺省时退回为原始文件名，
                    而「未知来源」在 policy.py 里就是 deny-by-default 拒绝——
                    这是安全的失效方向。
        frontMatter front matter 映射（选填）。A11 编辑器产出的草稿可从这里
                    传入；缺省时从 `file` 指向的上传文件解析。
        file        上传文件的绝对路径（选填，仅在需要解析 front matter 时用）。

    front matter 的解析复用 `sync._parse_front_matter`（下划线开头是因为
    sync.py 没打算把它当公共 API），而不是在本文件里再写一个解析器：
    两个解析器对 `"true"` 字符串、缩进、注释的处理只要差一点，
    deny-by-default 就会出现「Python 判私有、admin 判公开」的漂移。
    """
    source = payload.get("source")
    if not isinstance(source, str) or not source.strip():
        raise AdapterError("policy 步骤缺少 source（主库相对路径）")

    front_matter = payload.get("frontMatter")
    if front_matter is None:
        file_path = payload.get("file")
        if not isinstance(file_path, str) or not file_path.strip():
            raise AdapterError("policy 步骤需要 frontMatter 或 file 之一")
        front_matter = _parse_front_matter(Path(file_path))
    if not isinstance(front_matter, dict):
        raise AdapterError("policy 步骤的 frontMatter 必须是对象")

    decision = policy.decide(source, front_matter)
    return {"allowed": decision.allowed, "reason": decision.reason}


def step_scan(payload: dict[str, Any]) -> dict[str, Any]:
    """敏感扫描：复用 `scanner.scan_file()`。

    入参字段：
        file 待扫描文件的绝对路径（必填）。

    语义（A09 硬约束）：命中即整批中止。本步骤只负责报告命中，
    「整批中止」由调用方在收到任一命中后执行——与 sync.py 的做法一致
    （sync.py:142-148：先扫完全部，任一命中则整体不落盘）。
    """
    file_path = payload.get("file")
    if not isinstance(file_path, str) or not file_path.strip():
        raise AdapterError("scan 步骤缺少 file（待扫描文件路径）")

    findings = scanner.scan_file(Path(file_path))
    return {
        "findings": [
            {
                "ruleId": f.rule_id,
                "line": f.line,
                # context 在 scanner.py 内已完成脱敏，原样透传，不再加工。
                "context": f.context,
                "severity": f.severity,
            }
            for f in findings
        ],
        "count": len(findings),
    }


def step_convert(payload: dict[str, Any]) -> dict[str, Any]:
    """语法转换：复用 `convert.convert_text()`。

    入参字段：
        text      待转换的正文（必填）。
        routeMap  文章名 → 站点路由（必填）；**只含已放行条目**。
        imageMap  图片名 → 站点路径（选填，缺省为空表）。

    语义（A09 硬约束）：未放行的 wikilink 目标**报错而非静默降级**。
    这个判断在 convert.py 里（convert.py:76-81），本步骤只把 errors 带出来。
    """
    text = payload.get("text")
    if not isinstance(text, str):
        raise AdapterError("convert 步骤缺少 text（待转换正文）")

    route_map = payload.get("routeMap")
    if not isinstance(route_map, dict):
        raise AdapterError("convert 步骤的 routeMap 必须是对象")
    image_map = payload.get("imageMap")
    if image_map is None:
        image_map = {}
    if not isinstance(image_map, dict):
        raise AdapterError("convert 步骤的 imageMap 必须是对象")

    result = convert.convert_text(text, route_map, image_map)
    return {"text": result.text, "errors": list(result.errors), "ok": result.ok}


_STEP_HANDLERS = {
    "policy": step_policy,
    "scan": step_scan,
    "convert": step_convert,
}


def _parse_front_matter(path: Path) -> dict[str, Any]:
    """复用 sync.py 的 front matter 解析器（见 step_policy 的说明）。"""
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise AdapterError(f"无法读取上传文件（{type(exc).__name__}）") from exc
    except UnicodeDecodeError as exc:
        raise AdapterError("上传文件不是合法 UTF-8") from exc
    return sync._parse_front_matter(text)


# ===========================================================================
# CLI
# ===========================================================================


def main(argv: list[str] | None = None) -> int:
    """入口。返回退出码；结果一律以单行 JSON 写 stdout。"""
    args = list(sys.argv[1:] if argv is None else argv)
    step: str | None = None
    index = 0
    while index < len(args):
        if args[index] == "--step":
            step = args[index + 1] if index + 1 < len(args) else None
            index += 2
            continue
        index += 1

    if step is None or step not in _STEP_HANDLERS:
        _fail(f"用法：defense.py --step <{'|'.join(_STEP_HANDLERS)}> < payload.json")
        return EXIT_ERROR

    try:
        raw = sys.stdin.read()
        payload = json.loads(raw)
        if not isinstance(payload, dict):
            raise AdapterError("入参必须是 JSON 对象")
        result = _STEP_HANDLERS[step](payload)
    except AdapterError as exc:
        _fail(str(exc))
        return EXIT_ERROR
    except Exception as exc:  # noqa: BLE001 —— 绝不把 traceback 带出进程
        # 只报类型名：traceback 会带出本地绝对路径与可能的上下文。
        _fail(f"{step} 步骤执行失败（{type(exc).__name__}）")
        return EXIT_ERROR

    sys.stdout.write(json.dumps(result, ensure_ascii=False) + "\n")
    if step == "scan" and result.get("count", 0) > 0:
        return EXIT_FINDINGS
    return EXIT_OK


def _fail(message: str) -> None:
    """把脱敏后的失败原因写到 stderr（单行，便于 admin 捕获与记录）。"""
    sys.stderr.write(json.dumps({"error": message}, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    raise SystemExit(main())
