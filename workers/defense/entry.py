"""防线 Python Worker 入口（M1b）——HTTP 形态的薄壳，判定全在 defense_worker.py。

路由（只接受 POST；**只应经 admin Worker 的 service binding 到达**，不配公网路由）：
    POST /policy        放行判定（policy.decide）
    POST /scan          敏感扫描（scanner.scan_text）
    POST /convert       语法转换（convert.convert_text）
    POST /images/strip  EXIF 剥离（exif.strip_gps，字节由调用方给）

入口形态：Pyodide Worker 的 fetch 形态是模块级 `async def on_fetch(request, env, ctx)`
（实测：WorkerEntrypoint 类形态在本版运行期不被入口助手识别，报
"Method on_fetch does not exist"，故用函数形态）。

脱敏铁律：响应体只含步骤结果与固定文案，**绝不含 traceback、模块路径、正文**。
任何未预期异常归一为 500 + 固定文案（与 defense.py 的 _fail 同一取向）。
"""

from __future__ import annotations

import json

from js import Object, Response

from defense_worker import STEPS, AdapterError, handle_step

# 请求体上限（1 MiB）：正文 + base64 图片都在体里，1 MiB 对单篇足够；
# 更大的请求在上传侧就该被 MAX_REQUEST_BODY_BYTES 拦下，这里只做纵深。
MAX_BODY_BYTES = 1024 * 1024


def _options(status: int):
    """构造 Response 初始化对象。

    必须用 `js.Object.fromEntries` 而不是直接递 Python dict：Pyodide 默认把 dict
    转成 JS **Map**，而 `new Response(body, Map)` 的第二个参数会被整体忽略——
    状态码与响应头会静默丢失（实测：405 变 200）。Object.fromEntries 产出的是
    真正的普通对象，Response 才认。
    """
    headers = Object.fromEntries([["content-type", "application/json; charset=utf-8"]])
    return Object.fromEntries([["status", status], ["headers", headers]])


def _json(body: dict, status: int = 200) -> Response:
    """JSON 响应（ensure_ascii=False：中文原样出，不进 \\u 转义）。"""
    return Response.new(json.dumps(body, ensure_ascii=False), _options(status))


def _error(status: int, message: str) -> Response:
    """脱敏错误响应：固定文案，不含任何运行期细节。"""
    return _json({"error": message}, status)


def _step_of(request) -> str:
    """取路径里的步骤名（`/policy` → `policy`；`/images/strip` → `images/strip`）。"""
    # 用 JS 的 URL 解析而不是字符串切分：路径编码（%2F 等）由它按规范处理。
    from js import URL  # noqa: PLC0415

    url = URL.new(request.url)
    return str(url.pathname).strip("/")


async def on_fetch(request, env, ctx):
    """Worker fetch 入口。"""
    if str(request.method).upper() != "POST":
        return _error(405, "防线接口只接受 POST。")

    step = _step_of(request)
    if step not in STEPS:
        return _error(404, f"未知的防线步骤（只能是 {' / '.join(STEPS)}）。")

    try:
        raw = await request.text()
    except Exception:  # noqa: BLE001
        return _error(400, "请求体不可读。")
    if len(raw) > MAX_BODY_BYTES:
        return _error(413, "请求体过大。")

    try:
        payload = json.loads(raw)
    except (ValueError, TypeError):
        return _error(400, "请求体不是合法 JSON。")
    if not isinstance(payload, dict):
        return _error(400, "请求体必须是 JSON 对象。")

    try:
        result = handle_step(step, payload)
    except AdapterError as exc:
        # 入参非法 / 规则集不可用 / 图片剥不掉：4xx，消息已由适配层脱敏。
        return _error(400, str(exc))
    except Exception:  # noqa: BLE001 —— 绝不把 traceback 带出 Worker
        return _error(500, "防线步骤执行失败，详情见 admin 侧审计日志（已脱敏）。")

    return _json(result)
