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
    用法：python defense.py --step <policy|scan|convert|candidates|normalize> < payload.json
    输入：stdin 上的一个 JSON 对象（各步骤字段见下）
    输出：stdout 上的**一行** JSON
    退出码：0 步骤执行完毕（结果在 body 里，含 allowed=false / findings 非空）
            2 仅 scan：有命中（与 scanner.py 的 EXIT_FINDINGS 一致）
            1 无法执行（入参非法、文件读不到、模块异常）

    为什么内容走 stdin 而不走命令行参数：命令行参数在 Windows 上会出现在
    进程列表里（tasklist / wmic 可读），front matter 与正文都可能含敏感键值。
    知识库根目录（vaultRoot）同理走 stdin——**路径不进进程列表**。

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
import promote  # noqa: E402
import scanner  # noqa: E402
import sync  # noqa: E402

# 退出码契约。2 与 scripts/publish/scanner.py 的 EXIT_FINDINGS 对齐，
# 让「命中即中止」这个语义在适配器边界上同样可见。
EXIT_OK = 0
EXIT_FINDINGS = 2
EXIT_ERROR = 1

# 步骤名。前三道是 A09 的三层防线；candidates / normalize 是 B2「从知识库导入」：
# 前者只返候选元数据（不读正文），后者做入队前的正文归一（复用 promote 的映射表）。
STEPS: tuple[str, ...] = ("policy", "scan", "convert", "candidates", "normalize")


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


def step_candidates(payload: dict[str, Any]) -> dict[str, Any]:
    """扫公开候选目录，返回**只含元数据**的候选列表（B2 列表阶段）。

    入参字段：
        vaultRoot 知识库根目录（必填）。

    输出字段：
        candidates [{source, title, date, reason}]，按路径排序。

    三条纪律（对应 docs/admin融入主程序与数据填充方案.md §2.2 的 B2-2）：
        1. **扫哪些目录由 policy 决定**：复用 promote._scan_candidates，它按
           policy.DEFAULT_PUBLIC_PREFIXES 遍历——目录默认值表只有一份，
           本文件不另列一套「看起来公开」的目录（deny-by-default）。
        2. **逐篇跑放行判定**：复用 policy.decide，未放行的候选**直接不出现**
           （不枚举被拒条目，也不给出拒绝原因——那等于给攻击者一份探测回显）。
        3. **列表阶段不读正文**：只读 front matter 块（promote._read_front_matter_block，
           到闭合 `---` 为止）。私有内容连内存都不进；同理，候选的 title 取
           front matter 的 title 或文件名主干，**不取正文 H1**——H1 → title
           的归一发生在入队时的 normalize 步骤（彼时该篇已被判定放行）。
    """
    root = payload.get("vaultRoot")
    if not isinstance(root, str) or not root.strip():
        raise AdapterError("candidates 步骤缺少 vaultRoot（知识库根目录）")
    root_path = Path(root)
    if not root_path.is_dir():
        raise AdapterError("知识库根目录不存在或不是目录")

    entries: list[dict[str, Any]] = []
    for rel, path in promote._scan_candidates(root_path):
        block = promote._read_front_matter_block(path)
        if block is None:
            # 读不到 front matter（非 UTF-8 / 不可读）→ 不当候选，不报原因。
            continue
        decision = policy.decide(rel, sync._parse_front_matter(block))
        if not decision.allowed:
            continue
        entries.append(
            {
                "source": rel,
                "title": _candidate_title(rel, block),
                "date": _candidate_date(block),
                # reason 来自 policy：可读原因，含归一化后的源路径（元数据，非正文）。
                "reason": decision.reason,
            }
        )
    return {"candidates": entries}


def step_normalize(payload: dict[str, Any]) -> dict[str, Any]:
    """入队前的正文归一（B2-4：按 promote 的字段映射表生成站点 schema）。

    入参字段：
        vaultRoot 知识库根目录（必填）。
        source    主库相对路径（必填）。
        route     站点路由（必填，如 /notes/sample-a）；slug 取其末段。
        type      内容类型（必填，note/case/life/resume）。
        routeMap  本批条目的 文章名 → 路由（必填）；**只含本批**，未列入的
                  wikilink 目标按「未放行」报错（与 promote/sync 同向：
                  绝不静默降级成死链）。

    输出字段：
        ok        False 时 kind/reason 给出脱敏原因（只含路径与规则，不含正文）。
        markdown  最终文本：站点 schema front matter + 转换后正文。
        title/date/summary/tags  字段映射结果（供 admin 构造队列项草稿）。
        images    [{name, path}]：正文引用的图片名与库内绝对路径。
        slug/collection  落盘路径推导（与 admin 的 rollback.ts 同一套规则）。

    **映射逻辑一行不重写**：全部复用 promote 的既有实现（_strip_front_matter /
    _extract_title / _date_of / _tags_of / _extract_summary / _build_image_map /
    _render_entry）与 convert.convert_text。本步骤只做 unpack / 编排 / pack，
    与前三道防线同一身份——否则 B1 与 B2 会出现两份字段映射漂移。

    调用方必须**先**跑过 policy 放行判定再调本步骤：本步骤会读正文，
    而「未放行不读源文件」是 sync.py 与 promote.py 共同的纪律。
    """
    root = _require_text(payload, "vaultRoot")
    source = _require_text(payload, "source")
    route = _require_text(payload, "route")
    content_type = _require_text(payload, "type")
    route_map = payload.get("routeMap")
    if not isinstance(route_map, dict):
        raise AdapterError("normalize 步骤的 routeMap 必须是对象")
    root_path = Path(root)

    source_file = sync._resolve_source(root_path, source)
    text = sync._read_source(source_file, source)
    front_matter = sync._parse_front_matter(text)

    # ---- 字段映射（复用 promote；映射失败按「该篇不入队」返回，不抛）----
    body = promote._strip_front_matter(text)
    title, body = promote._extract_title(body, source)
    slug = promote._slug_of_route(route)
    collection = promote._collection_of_type(content_type)
    try:
        date = promote._date_of(front_matter, source)
        tags = promote._tags_of(front_matter)
        # 图片映射同时承担「这张图能被安全剥离」的前置验证（失败即本次不入队）。
        image_map, _images = promote._build_image_map(body, root_path, slug)
    except promote.PromoteError as exc:
        return {"ok": False, "kind": "mapping", "reason": str(exc)}

    first_image = promote.IMAGE_PATTERN.search(body)
    image_field = image_map.get(first_image.group(1).strip()) if first_image else None

    # ---- 语法转换（复用 convert；未放行目标报错而非静默降级）----
    result = convert.convert_text(body, route_map, image_map)
    if not result.ok:
        # 只报计数不报目标名：目标名是正文内容，回显它等于把内容带上屏幕。
        return {
            "ok": False,
            "kind": "convert",
            "reason": f"存在未放行的引用目标 {len(result.errors)} 处",
        }
    converted = result.text

    try:
        summary = promote._extract_summary(converted, source)
        markdown = promote._render_entry(
            title=title,
            date=date,
            content_type=content_type,
            summary=summary,
            tags=tags,
            image=image_field,
            body=converted,
        )
    except promote.PromoteError as exc:
        return {"ok": False, "kind": "mapping", "reason": str(exc)}

    return {
        "ok": True,
        "markdown": markdown,
        "title": title,
        "date": date,
        "summary": summary,
        "tags": tags,
        "slug": slug,
        "collection": collection,
        # 路径由 sync._resolve_image 复算一次（与 promote._collect_image_writes
        # 同一做法）：admin 侧要按路径把图片字节搬进临时区。
        "images": [
            {"name": name, "path": str(sync._resolve_image(root_path, name))}
            for name in image_map
        ],
    }


def _candidate_title(source: str, front_matter_text: str) -> str:
    """候选标题：front matter 的 title 元数据，缺省取文件名主干。

    不读正文（见 step_candidates 的纪律 3）：正文 H1 留给入队时的 normalize。
    """
    front_matter = sync._parse_front_matter(front_matter_text)
    raw = front_matter.get("title")
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return Path(source).stem


def _candidate_date(front_matter_text: str) -> str:
    """候选日期：取 front matter `created` 的日期部分；取不到返回空串。

    空串是合法值（该篇仍可入队，届时 normalize 的 _date_of 会因缺 created
    而明确失败）——列表阶段不因为「元数据不全」就把候选藏掉。
    """
    raw = sync._parse_front_matter(front_matter_text).get("created")
    if not isinstance(raw, str):
        return ""
    return raw.strip().split("T")[0].split(" ")[0]


def _require_text(payload: dict[str, Any], key: str) -> str:
    """取一个非空字符串入参；缺失/非字符串/空白抛 AdapterError（脱敏）。"""
    value = payload.get(key)
    if not isinstance(value, str) or not value.strip():
        raise AdapterError(f"normalize 步骤缺少 {key}")
    return value


_STEP_HANDLERS = {
    "policy": step_policy,
    "scan": step_scan,
    "convert": step_convert,
    "candidates": step_candidates,
    "normalize": step_normalize,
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
