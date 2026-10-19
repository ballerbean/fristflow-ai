"""防线适配层的 Worker 形态（M1b）——`tools/admin/server/defense.py` 的 Worker 孪生。

设计依据：docs/后端重构-D1架构-v2.md §3.2（防线搬家映射）、§6.1（Pyodide 同进程
import，真复用）；威胁定位 TM-001（critical）/ TM-017（Pyodide 与 CPython 判定漂移）。

定位与 defense.py 一字不差：**只做 unpack / 调用既有函数 / pack**，不实现任何判定、
扫描或转换逻辑。两个载体的差别只在「入参形态」：

    defense.py（子进程，Node 环回）   本文件（Pyodide Worker，远程）
    ─────────────────────────────    ────────────────────────────────
    stdin JSON                        HTTP 请求体 JSON
    file: 上传文件路径（读 fs）        text: 调用方已读入的正文
    vaultRoot: 知识库根（读 fs）       —— vault 桥不进 Worker（见下）
    stdout 单行 JSON                   HTTP 响应体 JSON

为什么 Workers 侧一律数据形态
    workerd 没有文件系统（`open()` 只够到 Pyodide 的 MEMFS，够不到本机 vault）。
    上传/远程编辑的字节本就在 D1 payload 里，故「调用方传字节」不是妥协而是对齐：
    M1a 的 defense-bridge 接口已是数据形态（text / frontMatter），本模块把同一份
    数据喂给 Python 侧既有函数。sync.py 的 `_resolve_image` / `_strip_image`
    这类读字节的调用因此被替换成「字节由调用方给、exif.strip_gps 原地剥」。

vault 桥（candidates / normalize）为什么不在本文件
    这两个步骤的入参是 vaultRoot，本质是「读本机文件系统」——Workers 上不存在。
    M1b 决策（docs/后端重构-D1架构-v2.md §5.1、交付物 2 的推荐项）：**vault 桥保留
    在 Node 环回模式**（`npm run admin` 走 defense.py 子进程，真防线不变），远程
    Workers 只管已入 D1 的内容；`/api/content/import` 在 Workers 侧显式禁用并返回
    明确错误（见 workers/admin/handlers.ts）。 defense.py 原样保留，未被本任务改动。

复用边界（铁律：import 复用，禁止复制重写；与 defense.py 的孪生断言同一语义）
    - 目录默认值表在 policy.py：本文件不出现 DEFAULT_*_PREFIXES，也不 import 它；
    - 规则集在 rules.json + scanner.py：本文件不 import re、不 re.compile；
    - wikilink 语法在 convert.py：本文件不出现 WIKILINK / `[[` 字样；
    - front matter 解析在 sync.py：本文件不写解析器（远程编辑的 front matter 由
      调用方以结构化字段给出，policy 只消费 dict）。
"""

from __future__ import annotations

import base64
import json
from dataclasses import asdict
from typing import Any

# 与 defense.py 同一手法：把包内的 publish/ 目录放上 sys.path，然后 import 其中模块。
# scripts/ 下没有 __init__.py，命名空间包在部分调用方式下不可用，直接入目录最稳。
# Pyodide 的 MEMFS 里这些模块就在 /session/metadata/publish/（workerd 已注册并镜像）。
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "publish"))

import convert  # noqa: E402
import exif  # noqa: E402
import policy  # noqa: E402
import scanner  # noqa: E402

# 本 Worker 支持的步骤。前三道是三层防线；images/strip 是铁律 6（图片 EXIF 剥离）。
STEPS: tuple[str, ...] = ("policy", "scan", "convert", "images/strip")


class AdapterError(Exception):
    """适配器自身无法执行（入参非法、规则集损坏、图片无法安全剥离）。

    消息必须脱敏：只描述「哪一步、什么类别」失败，绝不嵌入正文、命中片段或
    Pyodide traceback（traceback 会带出模块路径与可能的上下文）。
    """


# 规则集在模块作用域缓存：Pyodide 冷启动时加载一次，后续请求复用（同 isolate）。
# 加载失败**不缓存异常**——下次请求再试一次，仍失败即该步骤不可用（fail-closed：
# 扫不了就不许写）。
_RULES: list[scanner.Rule] | None = None


def _rules() -> list[scanner.Rule]:
    """加载规则集（首次调用时读包内 rules.json，之后复用）。"""
    global _RULES
    if _RULES is None:
        try:
            _RULES = scanner.load_rules()
        except scanner.RuleError as exc:
            raise AdapterError(f"规则集不可用（{exc}）") from exc
    return _RULES


# ===========================================================================
# 三个防线步骤 + 一个图片步骤
# ===========================================================================


def step_policy(payload: dict[str, Any]) -> dict[str, Any]:
    """放行判定：复用 `policy.decide()`。

    入参：source（主库相对路径，必填）、frontMatter（选填，缺省为空 dict）。

    与 defense.py 的同名步骤语义一致（deny-by-default：未知来源即拒）；差别仅在于
    front matter 由调用方以结构化字段给出，不再从上传文件解析——远程编辑的 front
    matter 本就在 D1 行里，回环一次文本反而多一次解析器语义漂移的风险。
    """
    source = payload.get("source")
    if not isinstance(source, str) or not source.strip():
        raise AdapterError("policy 步骤缺少 source（主库相对路径）")

    front_matter = payload.get("frontMatter")
    if front_matter is None:
        front_matter = {}
    if not isinstance(front_matter, dict):
        raise AdapterError("policy 步骤的 frontMatter 必须是对象")

    decision = policy.decide(source, front_matter)
    return {"allowed": decision.allowed, "reason": decision.reason}


def step_scan(payload: dict[str, Any]) -> dict[str, Any]:
    """敏感扫描：复用 `scanner.scan_text()`（数据形态，不读文件）。

    入参：text（待扫描正文，必填）。

    语义（A09 硬约束）：命中即拒该篇（远程编辑是单篇操作，不连坐其它篇）。
    本步骤只报告命中，「拒写」由调用方执行——与 sync.py 一致（先扫完，任一命中
    则整体不落盘）。context 在 scanner.py 内已完成脱敏，原样透传不再加工。
    """
    text = payload.get("text")
    if not isinstance(text, str):
        raise AdapterError("scan 步骤缺少 text（待扫描正文）")

    findings = scanner.scan_text(text, _rules())
    return {
        "findings": [
            {
                "ruleId": finding.rule_id,
                "line": finding.line,
                "context": finding.context,
                "severity": finding.severity,
            }
            for finding in findings
        ],
        "count": len(findings),
    }


def step_convert(payload: dict[str, Any]) -> dict[str, Any]:
    """语法转换：复用 `convert.convert_text()`。

    入参：text（必填）、routeMap（必填，**只含已放行条目**）、imageMap（选填）。

    语义（A09 硬约束）：未放行的 wikilink 目标**报错而非静默降级**——这个判断在
    convert.py 里，本步骤只把 errors 带出来。routeMap 缺省即报错（「没有任何条目
    已放行」是危险默认，与 defense.py 同）。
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


def step_images_strip(payload: dict[str, Any]) -> dict[str, Any]:
    """EXIF 剥离：复用 `exif.strip_gps()`，**字节由调用方给**。

    入参：name（图片原名，用于取扩展名）、bytesBase64（原始字节的 base64）。

    对应 sync.py 的 `_strip_image(source_path)`：后者读文件系统，本步骤改吃调用方
    传进来的字节——上传/远程编辑的图片字节本就在 D1 payload（base64）里。
    剥离逻辑一行不重写：`exif.strip_gps` 对无法解析的容器直接抛 ExifError，
    本步骤把它转成 AdapterError（fail-closed：剥不掉就不许写 R2/D1）。
    """
    name = payload.get("name")
    if not isinstance(name, str) or not name.strip():
        raise AdapterError("images/strip 步骤缺少 name（图片原名）")
    encoded = payload.get("bytesBase64")
    if not isinstance(encoded, str):
        raise AdapterError("images/strip 步骤缺少 bytesBase64（图片字节）")

    try:
        data = base64.b64decode(encoded, validate=True)
    except (ValueError, TypeError) as exc:
        raise AdapterError("images/strip 步骤的 bytesBase64 不是合法 base64") from exc

    suffix = Path(name).suffix
    try:
        stripped, report = exif.strip_gps(data, suffix)
    except exif.ExifError as exc:
        # 只报类别与扩展名，不回显字节内容与内部结构细节。
        raise AdapterError(f"图片元数据无法安全剥离（{suffix or '无扩展名'}）：{exc}") from exc

    return {
        "bytesBase64": base64.b64encode(stripped).decode("ascii"),
        "report": asdict(report),
    }


_STEP_HANDLERS = {
    "policy": step_policy,
    "scan": step_scan,
    "convert": step_convert,
    "images/strip": step_images_strip,
}


def handle_step(step: str, payload: dict[str, Any]) -> dict[str, Any]:
    """执行一个步骤，返回可 JSON 序列化的结果。

    未知步骤 / 入参非法 → AdapterError（调用方转 4xx）；
    既有模块自身抛出的异常 → 同样收敛为 AdapterError，**绝不把 traceback 带出**
    （traceback 会带出 Pyodide 模块路径，属于本地细节）。
    """
    handler = _STEP_HANDLERS.get(step)
    if handler is None:
        raise AdapterError(f"未知防线步骤：{step}（只能是 {' / '.join(STEPS)}）")
    if not isinstance(payload, dict):
        raise AdapterError("入参必须是 JSON 对象")
    try:
        return handler(payload)
    except AdapterError:
        raise
    except Exception as exc:  # noqa: BLE001 —— 只报类型名，不回显堆栈
        raise AdapterError(f"{step} 步骤执行失败（{type(exc).__name__}）") from exc


def steps_json() -> str:
    """支持的步骤清单（供对等测试与运维自检使用）。"""
    return json.dumps({"steps": list(STEPS)}, ensure_ascii=False)
