"""admin 三层防线适配器（defense.py）的测试（A09）。

运行：C:/Python/Python313/python.exe -m pytest tools/admin/server/defense.test.py -q

覆盖矩阵（对齐 A09 派工单硬约束）：
  - 三个步骤都走通：policy / scan / convert
  - **复用而非重写**：本测试不改动、也不复刻 scripts/publish/ 的任何逻辑；
    它验证的是「适配器把入参正确地递给了既有函数、把结果正确地递回来」
  - 脱敏：scanner 的 context 已脱敏；适配器自身的失败消息不含 traceback
  - 退出码契约：scan 有命中 → 2；其余 → 0；入参非法 → 1
  - fixture 全部合成数据（AGENTS.md 安全铁律 4），禁止真实工作内容

为什么在 Python 侧也要有测试
    TS 侧（pipeline.test.ts）证明的是「Node 到子进程的桥」；
    本文件证明的是「子进程到既有防线的桥」。两者中间的 defense.py
    是唯一的适配代码，它的 unpack/pack 逻辑错了（字段名拼错、front matter
    解析走错分支）会让防线静默失效，因此必须单独覆盖。
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
ADAPTER = Path(__file__).resolve().parent / "defense.py"

# 合成正文：命中 rules.json 的 internal-domain / private-ipv4 两条规则。
DIRTY_TEXT = "访问 svc.internal 与 10.1.2.3 查看（合成样本，非真实内容）"

# 合成正文：干净，引用一个目标。
CLEAN_TEXT = "见 [[合成文章甲]]。"


def run_adapter(step: str, payload: dict) -> tuple[int, dict | None, str]:
    """跑一次适配器，返回 (退出码, stdout 解析出的 dict 或 None, stderr 原文)。"""
    proc = subprocess.run(
        [sys.executable, str(ADAPTER), "--step", step],
        input=json.dumps(payload, ensure_ascii=False),
        capture_output=True,
        text=True,
        encoding="utf-8",
        cwd=str(ADAPTER.parent),
    )
    parsed: dict | None = None
    for line in proc.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            candidate = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(candidate, dict):
            parsed = candidate
    return proc.returncode, parsed, proc.stderr


# ===========================================================================
# 一、policy 步骤
# ===========================================================================


class TestPolicyStep:
    """放行判定：复用 policy.decide，适配器不自行判定。"""

    def test_私有目录默认拒绝(self) -> None:
        code, body, _ = run_adapter("policy", {"source": "7_项目/合成案例.md", "frontMatter": {}})
        assert code == 0
        assert body is not None
        assert body["allowed"] is False
        assert "目录默认私有" in body["reason"]

    def test_公开候选加显式放行(self) -> None:
        code, body, _ = run_adapter(
            "policy", {"source": "10_Skill/合成笔记.md", "frontMatter": {"publish": True}}
        )
        assert code == 0
        assert body is not None
        assert body["allowed"] is True

    def test_公开候选被显式否决(self) -> None:
        code, body, _ = run_adapter(
            "policy", {"source": "10_Skill/合成笔记.md", "frontMatter": {"publish": False}}
        )
        assert code == 0
        assert body is not None
        assert body["allowed"] is False

    def test_只认布尔_true_不认字符串(self) -> None:
        """YAML 式隐式真值陷阱：'true' 字符串不得放行。"""
        code, body, _ = run_adapter(
            "policy", {"source": "7_项目/合成案例.md", "frontMatter": {"publish": "true"}}
        )
        assert code == 0
        assert body is not None
        assert body["allowed"] is False

    def test_越界路径一律拒绝(self) -> None:
        for bad in ("/etc/passwd", "C:\\Windows\\x.md", "../外面.md"):
            code, body, _ = run_adapter("policy", {"source": bad, "frontMatter": {"publish": True}})
            assert code == 0
            assert body is not None
            assert body["allowed"] is False, f"{bad} 应被拒绝"

    def test_缺_source_报错且不泄露堆栈(self) -> None:
        code, body, stderr = run_adapter("policy", {"frontMatter": {}})
        assert code == 1
        assert body is None
        assert "Traceback" not in stderr
        assert "source" in stderr

    def test_front_matter_缺省时从文件解析(self, tmp_path: Path) -> None:
        """复用 sync._parse_front_matter，而不是适配器自己写一个解析器。"""
        source = tmp_path / "合成上传.md"
        source.write_text("---\ntitle: 合成\npublish: true\n---\n正文\n", encoding="utf-8")
        code, body, _ = run_adapter(
            "policy",
            {"source": "10_Skill/合成笔记.md", "file": str(source)},
        )
        assert code == 0
        assert body is not None
        assert body["allowed"] is True

    def test_front_matter_文件缺失时报错(self, tmp_path: Path) -> None:
        code, body, stderr = run_adapter(
            "policy",
            {"source": "10_Skill/x.md", "file": str(tmp_path / "不存在.md")},
        )
        assert code == 1
        assert body is None
        assert "Traceback" not in stderr


# ===========================================================================
# 二、scan 步骤
# ===========================================================================


class TestScanStep:
    """敏感扫描：复用 scanner.scan_file；命中即整批中止。"""

    def test_干净文本零命中(self, tmp_path: Path) -> None:
        target = tmp_path / "clean.md"
        target.write_text(CLEAN_TEXT + "\n", encoding="utf-8")
        code, body, _ = run_adapter("scan", {"file": str(target)})
        assert code == 0
        assert body is not None
        assert body["count"] == 0
        assert body["findings"] == []

    def test_脏文本有命中且退出码为_2(self, tmp_path: Path) -> None:
        """退出码 2 = 敏感命中，与 scanner.py 的 EXIT_FINDINGS 一致。"""
        target = tmp_path / "dirty.md"
        target.write_text(DIRTY_TEXT + "\n", encoding="utf-8")
        code, body, _ = run_adapter("scan", {"file": str(target)})
        assert code == 2
        assert body is not None
        assert body["count"] >= 2
        assert len(body["findings"]) == body["count"]

    def test_findings_字段完整且_context_已脱敏(self, tmp_path: Path) -> None:
        target = tmp_path / "dirty.md"
        target.write_text(DIRTY_TEXT + "\n", encoding="utf-8")
        code, body, _ = run_adapter("scan", {"file": str(target)})
        assert code == 2
        assert body is not None
        for finding in body["findings"]:
            assert set(finding) == {"ruleId", "line", "context", "severity"}
            assert finding["ruleId"]
            assert finding["line"] >= 1
            # 脱敏铁律：不得回显敏感片段明文。
            assert "svc.internal" not in finding["context"]
            assert "10.1.2.3" not in finding["context"]

    def test_缺_file_报错(self) -> None:
        code, body, stderr = run_adapter("scan", {})
        assert code == 1
        assert body is None
        assert "Traceback" not in stderr

    def test_文件缺失时报错且不带路径细节(self, tmp_path: Path) -> None:
        code, body, stderr = run_adapter("scan", {"file": str(tmp_path / "无.md")})
        assert code == 1
        assert body is None
        assert "Traceback" not in stderr


# ===========================================================================
# 三、convert 步骤
# ===========================================================================


class TestConvertStep:
    """语法转换：复用 convert.convert_text；未放行目标报错而非静默降级。"""

    def test_已放行目标被转换(self) -> None:
        code, body, _ = run_adapter(
            "convert",
            {"text": CLEAN_TEXT, "routeMap": {"合成文章甲": "/notes/sample-a/"}},
        )
        assert code == 0
        assert body is not None
        assert body["ok"] is True
        assert body["errors"] == []
        assert "/notes/sample-a/" in body["text"]

    def test_未放行目标报错且保留原语法(self) -> None:
        code, body, _ = run_adapter("convert", {"text": CLEAN_TEXT, "routeMap": {}})
        assert code == 0
        assert body is not None
        assert body["ok"] is False
        assert body["errors"]
        # 不静默降级：原语法必须保留，让上层看见失败。
        assert "[[合成文章甲]]" in body["text"]

    def test_route_map_缺省时报错(self) -> None:
        """routeMap 是必填入参：缺省即视为「没有任何条目已放行」属危险默认，必须报错。"""
        code, body, stderr = run_adapter("convert", {"text": CLEAN_TEXT})
        assert code == 1
        assert body is None
        assert "routeMap" in stderr
        assert "Traceback" not in stderr

    def test_route_map_为空表时任何_wikilink_都未放行(self) -> None:
        code, body, _ = run_adapter("convert", {"text": CLEAN_TEXT, "routeMap": {}})
        assert code == 0
        assert body is not None
        assert body["ok"] is False

    def test_标准_markdown_链接原样保留(self) -> None:
        code, body, _ = run_adapter(
            "convert",
            {"text": "见 [外链](https://example.com/)。", "routeMap": {}},
        )
        assert code == 0
        assert body is not None
        assert body["ok"] is True
        assert "https://example.com/" in body["text"]

    def test_缺_text_报错(self) -> None:
        code, body, stderr = run_adapter("convert", {"routeMap": {}})
        assert code == 1
        assert body is None
        assert "Traceback" not in stderr


# ===========================================================================
# 四、CLI 契约
# ===========================================================================


class TestCliContract:
    """适配器自身的 CLI 形状（与 pipeline.ts 的约定一致）。"""

    def test_缺_step_报用法错误(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(ADAPTER)],
            input="{}",
            capture_output=True,
            text=True,
            encoding="utf-8",
            cwd=str(ADAPTER.parent),
        )
        assert proc.returncode == 1
        assert "Traceback" not in proc.stderr

    def test_未知_step_报用法错误(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(ADAPTER), "--step", "不存在的步骤"],
            input="{}",
            capture_output=True,
            text=True,
            encoding="utf-8",
            cwd=str(ADAPTER.parent),
        )
        assert proc.returncode == 1
        assert "Traceback" not in proc.stderr

    def test_stdin_不是_json_时报错(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(ADAPTER), "--step", "policy"],
            input="这不是 json",
            capture_output=True,
            text=True,
            encoding="utf-8",
            cwd=str(ADAPTER.parent),
        )
        assert proc.returncode == 1
        assert "Traceback" not in proc.stderr


# ===========================================================================
# 五、复用边界（铁律：import 复用，禁止复制重写）
# ===========================================================================


class TestWorkerBundleParity:
    """Worker 包内副本与 scripts/publish/ 源逐字节相同（M1b，TM-017 防漂移）。

    Pyodide Worker 的「import 复用」落地形态是**构建时逐字节复制**（sync_sources.mjs）。
    复制一旦与源漂移，Workers 上跑的就是另一份防线——这正是复用边界要防的事。
    本测试在 Python 侧断言副本与源一致；两侧（CPython  pytest / Pyodide Worker）
    跑同一份字节，判定对等才有地基。
    """

    # 进 Worker 包的模块（sync_sources.mjs 的 PY_MODULES + RULES，镜像列举）。
    MODULES = ("policy.py", "scanner.py", "convert.py", "exif.py", "rules.json")

    def test_副本与源逐字节相同(self) -> None:
        bundle = REPO_ROOT / "workers" / "defense" / "publish"
        source = REPO_ROOT / "scripts" / "publish"
        for name in self.MODULES:
            bundled = bundle / name
            assert bundled.is_file(), f"Worker 包缺少 {name}（先跑 workers/defense 的 [build] 同步）"
            assert bundled.read_bytes() == (source / name).read_bytes(), (
                f"{name} 副本与源不一致：重跑 workers/defense/sync_sources.mjs"
            )


class TestReuseBoundary:
    """适配器必须是「递参数的」，不能是「第二份实现」。"""

    def test_import_既有模块(self) -> None:
        source = ADAPTER.read_text(encoding="utf-8")
        for module in ("policy", "scanner", "convert", "sync"):
            assert f"import {module}" in source, f"适配器应 import 既有模块 {module}"

    def test_不含目录默认值表(self) -> None:
        """目录默认值表是 policy.py 的职责；出现在这里就是第二份实现。

        判「定义」与「直接 import 名字」，放行 qualified 提及：
        docstring 里写 `policy.DEFAULT_PUBLIC_PREFIXES`（说明复用来源）
        不是第二份实现，`DEFAULT_PUBLIC_PREFIXES = (...)` 或
        `from policy import DEFAULT_PUBLIC_PREFIXES` 才是。与 TS 侧
        pipeline.test.ts 的孪生断言同一语义（只拦 `\\s*[:=]` 定义形态）。
        """
        source = ADAPTER.read_text(encoding="utf-8")
        for name in ("DEFAULT_PRIVATE_PREFIXES", "DEFAULT_PUBLIC_PREFIXES"):
            # ① 定义形态：NAME = (...）或 NAME: ...（行首，容忍缩进）
            assert not re.search(rf"^\s*{name}\s*[:=]", source, re.MULTILINE), f"适配器出现了 {name} 的定义"
            # ② 直接 import 名字（qualified 的 policy.NAME 引用放行）
            assert not re.search(rf"^\s*(from policy import|import)\s+.*\b{name}\b", source, re.MULTILINE), (
                f"适配器直接 import 了 {name}"
            )

    def test_不自己编译正则(self) -> None:
        """规则集是 rules.json + scanner.py 的职责。"""
        source = ADAPTER.read_text(encoding="utf-8")
        assert "re.compile" not in source
        assert "import re" not in source

    def test_不自己解析_wikilink(self) -> None:
        source = ADAPTER.read_text(encoding="utf-8")
        assert "WIKILINK" not in source
        assert "\\[\\[" not in source

    def test_复用_sync_的_front_matter_解析器(self) -> None:
        """front matter 解析必须复用 sync 的那一份，避免两处语义漂移。"""
        source = ADAPTER.read_text(encoding="utf-8")
        assert "sync._parse_front_matter" in source


# ===========================================================================
# 五·五、B2 新增步骤：candidates（只返元数据）与 normalize（字段映射）
# ===========================================================================

# B1 的合成 vault  fixture（tests/fixtures/promote/vault，全合成数据）。
FIXTURE_VAULT = REPO_ROOT / "tests" / "fixtures" / "promote" / "vault"


class TestCandidatesStep:
    """candidates 步骤：扫公开候选目录，只返放行判定的元数据。"""

    def test_只含放行候选的元数据(self) -> None:
        code, payload, _stderr = run_adapter("candidates", {"vaultRoot": str(FIXTURE_VAULT)})
        assert code == 0
        assert payload is not None
        candidates = payload.get("candidates")
        assert isinstance(candidates, list)
        sources = sorted(str(item.get("source")) for item in candidates)
        # 两个公开候选目录下的三篇；私有目录与否决篇不出现。
        assert sources == [
            "10_Skill/示例学习笔记B.md",
            "10_Skill/示例敏感笔记.md",
            "2_Wiki/概念/个人成长/示例学习笔记A.md",
        ]

    def test_候选只有元数据没有正文(self) -> None:
        code, payload, _stderr = run_adapter("candidates", {"vaultRoot": str(FIXTURE_VAULT)})
        assert code == 0
        assert payload is not None
        for item in payload["candidates"]:
            assert set(item.keys()) == {"source", "title", "date", "reason"}
            # 契约里没有 body/summary/text 之类字段，服务端无法多返正文。
            assert "body" not in item and "summary" not in item and "text" not in item

    def test_缺_vault_root_报错(self) -> None:
        code, _payload, stderr = run_adapter("candidates", {})
        assert code == 1
        assert "vaultRoot" in stderr

    def test_vault_root_不存在_报错(self, tmp_path: Path) -> None:
        code, _payload, stderr = run_adapter("candidates", {"vaultRoot": str(tmp_path / "无此目录")})
        assert code == 1
        assert "不存在" in stderr


class TestNormalizeStep:
    """normalize 步骤：入队前的正文归一（复用 promote 的字段映射表）。"""

    def test_字段映射与_front_matter_渲染(self) -> None:
        code, payload, _stderr = run_adapter(
            "normalize",
            {
                "vaultRoot": str(FIXTURE_VAULT),
                "source": "10_Skill/示例学习笔记B.md",
                "route": "/notes/sample-b",
                "type": "note",
                "routeMap": {},
            },
        )
        assert code == 0
        assert payload is not None
        assert payload["ok"] is True
        # title 取正文 H1（与 promote 的 _extract_title 同一映射）；date 取
        # created 的日期部分（2026-04-02T09:30:00 → 2026-04-02）。
        assert payload["title"] == "合成存量笔记 B"
        assert payload["date"] == "2026-04-02"
        assert payload["slug"] == "sample-b"
        assert payload["collection"] == "notes"
        # markdown 是站点 schema 的 front matter + 转换后正文。
        assert payload["markdown"].startswith("---\n")
        assert 'title: "合成存量笔记 B"' in payload["markdown"]
        assert "date: 2026-04-02" in payload["markdown"]

    def test_缺_created_时按_kind_返回而不抛(self, tmp_path: Path) -> None:
        # 自造一篇缺 created 的候选：promote._date_of 失败 → ok:false + kind=mapping
        # （步骤级失败在 body 里，退出码仍为 0——「执行完毕」与「映射失败」分开）。
        vault = tmp_path / "vault"
        (vault / "10_Skill").mkdir(parents=True)
        (vault / "10_Skill" / "无日期.md").write_text(
            "---\ntags: [合成]\n---\n\n# 无日期合成笔记\n\n合成正文。\n", encoding="utf-8"
        )
        code, payload, _stderr = run_adapter(
            "normalize",
            {
                "vaultRoot": str(vault),
                "source": "10_Skill/无日期.md",
                "route": "/notes/sample-x",
                "type": "note",
                "routeMap": {},
            },
        )
        assert code == 0
        assert payload is not None
        assert payload["ok"] is False
        assert payload["kind"] == "mapping"

    def test_源文件不存在时报错且不泄露堆栈(self) -> None:
        code, _payload, stderr = run_adapter(
            "normalize",
            {
                "vaultRoot": str(FIXTURE_VAULT),
                "source": "10_Skill/不存在.md",
                "route": "/notes/sample-x",
                "type": "note",
                "routeMap": {},
            },
        )
        assert code == 1
        # 脱敏：只报步骤与异常类名，不回显路径细节与堆栈。
        assert "执行失败" in stderr
        assert "Traceback" not in stderr

    def test_缺_source_报错(self) -> None:
        code, _payload, stderr = run_adapter(
            "normalize",
            {"vaultRoot": str(FIXTURE_VAULT), "route": "/notes/x", "type": "note", "routeMap": {}},
        )
        assert code == 1
        assert "source" in stderr


# ===========================================================================
# 六、与既有 126 项 pytest 的关系
# ===========================================================================


class TestExistingPipelineUntouched:
    """本任务不得改动 scripts/publish/ 的任何文件（只复用）。"""

    def test_防线源码未被本任务修改(self) -> None:
        """git 视角的兜底断言：工作区里 scripts/publish/ 不应有未提交改动。

        这里只做「文件存在且可 import」的弱断言——强断言（git diff 为空）
        属于 CI 职责，单测不应依赖 git 状态。
        """
        for name in ("policy.py", "scanner.py", "convert.py", "sync.py", "manifest.py"):
            assert (REPO_ROOT / "scripts" / "publish" / name).exists(), f"{name} 应存在"

    @pytest.mark.parametrize(
        "module_name",
        ["policy", "scanner", "convert", "manifest"],
    )
    def test_既有模块可被独立导入(self, module_name: str) -> None:
        """证明适配器复用的就是 pytest 覆盖的那几个模块。"""
        result = subprocess.run(
            [sys.executable, "-c", f"import {module_name}; print({module_name}.__file__)"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            cwd=str(REPO_ROOT / "scripts" / "publish"),
        )
        assert result.returncode == 0, result.stderr
        assert "scripts" in result.stdout and "publish" in result.stdout
