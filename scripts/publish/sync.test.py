"""三层防线集成测试：公开 / 私有 / 敏感词三类合成文章跑完整同步流水线。

设计依据：
    docs/需求文档.md 9.3 三层防线、12.3 关键断言对象；
    docs/设计文档.md 11 安全回归测试（私有测试文章的唯一标记不出现在 staging、
    构建产物与日志）。

安全铁律（AGENTS.md 第 4 条）
    fixture 全合成，canary 为随机风格唯一标记，**禁止写入任何真实工作内容**。
    断言对象是「站点仓库内容」（staging），不是主库——隐私风险发生在站点仓库。

canary 标记
    PUBLIC-CANARY-7F3A   公开文章的唯一标记，应出现在 staging。
    PRIVATE-CANARY-9B2E  私有文章的唯一标记，**不得**出现在 staging 任何文件、
                         报告、stdout 或 stderr。

文件命名为 `sync.test.py`（与派工单一致），依赖 pytest.ini 的
`--import-mode=importlib` 才能被收集——pytest 默认把带点的文件名当作包路径
（`sync.test`），会报 `ModuleNotFoundError: No module named 'sync'`。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

# 让测试能直接 import 同目录下的 sync 模块
sys.path.insert(0, str(Path(__file__).parent))

import sync  # noqa: E402

# ---- canary 标记（随机风格，纯合成）----
PUBLIC_CANARY = "PUBLIC-CANARY-7F3A"
PRIVATE_CANARY = "PRIVATE-CANARY-9B2E"

# ---- 合成源路径（目录名与真实主库对齐，文件与内容全虚构）----
PUBLIC_SOURCE = "10_Skill/公开笔记.md"
PUBLIC_ROUTE = "/notes/public-note/"
PRIVATE_SOURCE = "7_项目/私有案例.md"
PRIVATE_ROUTE = "/work/private-case/"
SENSITIVE_SOURCE = "10_Skill/敏感笔记.md"
SENSITIVE_ROUTE = "/notes/sensitive-note/"

# 敏感样本：命中 private-ipv4 规则（RFC1918 网段），合成地址。
SENSITIVE_VALUE = "192.168.10.20"


# =========================================================================
# fixture 构造
# =========================================================================


def _write(root: Path, rel: str, text: str) -> Path:
    """在 root 下写一个 UTF-8 文件，自动建父目录。"""
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def _build_source_tree(source_root: Path) -> None:
    """构造三类合成文章。

    公开：公开候选目录（10_Skill）+ 自链接（验证转换）；
    私有：默认私有目录（7_项目），清单 reviewed=true 以穿过清单门，
          仍应被 policy 的「目录默认私有」拦下——这是主防线；
    敏感：公开候选目录，能被 policy 放行，但内容命中扫描规则。
    """
    _write(
        source_root,
        PUBLIC_SOURCE,
        f"---\ntitle: 公开笔记\n---\n\n公开内容 {PUBLIC_CANARY}\n\n自链接：[[公开笔记]]\n",
    )
    _write(
        source_root,
        PRIVATE_SOURCE,
        f"---\ntitle: 私有案例\n---\n\n私有内容 {PRIVATE_CANARY}\n",
    )
    _write(
        source_root,
        SENSITIVE_SOURCE,
        f"---\ntitle: 敏感笔记\n---\n\n内网地址 {SENSITIVE_VALUE}\n",
    )


def _manifest_items(*sources: tuple[str, str]) -> list[dict[str, object]]:
    """把 (source, route) 序列转成清单条目；全部 reviewed=true。"""
    return [
        {"source": source, "route": route, "type": "note", "reviewed": True}
        for source, route in sources
    ]


def _write_manifest(path: Path, items: list[dict[str, object]]) -> Path:
    path.write_text(json.dumps({"items": items}, ensure_ascii=False), encoding="utf-8")
    return path


@pytest.fixture
def env(tmp_path: Path) -> SimpleNamespace:
    """隔离的合成环境：源目录 + 清单路径 + staging 目录（tmp_path 自动清理）。"""
    source_root = tmp_path / "source"
    _build_source_tree(source_root)
    return SimpleNamespace(
        source_root=source_root,
        manifest=tmp_path / "manifest.json",
        out=tmp_path / "staging",
    )


def _clean_items() -> list[dict[str, object]]:
    """公开 + 私有两条，不含敏感文章（用于正常发布路径）。"""
    return _manifest_items(
        (PUBLIC_SOURCE, PUBLIC_ROUTE),
        (PRIVATE_SOURCE, PRIVATE_ROUTE),
    )


def _with_sensitive_items() -> list[dict[str, object]]:
    """公开 + 私有 + 敏感三条（用于中止路径）。"""
    return _manifest_items(
        (PUBLIC_SOURCE, PUBLIC_ROUTE),
        (PRIVATE_SOURCE, PRIVATE_ROUTE),
        (SENSITIVE_SOURCE, SENSITIVE_ROUTE),
    )


# ---- 断言辅助 ----


def _all_files(root: Path) -> list[Path]:
    return [p for p in root.rglob("*") if p.is_file()] if root.exists() else []


def _grep_tree(root: Path, needle: str) -> list[str]:
    """在 root 全目录（含子目录）搜索 needle，命中文件名、路径或文件内容即返回该路径。

    断言必须扫「全目录内容」，不能只查文件名——私有 canary 若被写进某个已放行
    文章的正文，只查文件名会漏掉。
    """
    hits: list[str] = []
    for path in _all_files(root):
        rel = path.relative_to(root).as_posix()
        if needle in rel:
            hits.append(rel)
            continue
        try:
            if needle in path.read_text(encoding="utf-8"):
                hits.append(rel)
        except (OSError, UnicodeDecodeError):
            # 二进制/不可解码文件：按字节再查一次，避免漏判。
            try:
                if needle.encode("utf-8") in path.read_bytes():
                    hits.append(rel)
            except OSError:
                pass
    return hits


# =========================================================================
# 断言 ①：staging 含公开文章、不含私有文章文件
# =========================================================================


def test_公开文章写入staging且含公开canary(env: SimpleNamespace) -> None:
    _write_manifest(env.manifest, _clean_items())

    code = sync.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--out", str(env.out),
        ]
    )

    assert code == sync.EXIT_OK
    output = env.out / "notes" / "public-note" / "index.md"
    assert output.is_file(), "公开文章应写入 staging"
    assert PUBLIC_CANARY in output.read_text(encoding="utf-8")
    # 自链接 [[公开笔记]] 应被转成站内链接
    assert f"[公开笔记]({PUBLIC_ROUTE})" in output.read_text(encoding="utf-8")


def test_私有文章不进入staging_文件名与路径均不含(env: SimpleNamespace) -> None:
    _write_manifest(env.manifest, _clean_items())

    sync.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--out", str(env.out),
        ]
    )

    # 私有路由目录不得存在
    assert not (env.out / "work" / "private-case").exists()
    # 除报告外，staging 不得有私有文章的任何产物文件。
    # （报告按卡片要求记录每条目源路径，故其中出现私有源路径属预期元数据；
    #  这里断言的是「私有文章没有产出内容文件」，内容泄露由断言 ② 的 canary 覆盖。）
    outputs = {
        p.relative_to(env.out).as_posix()
        for p in _all_files(env.out)
        if p.name != sync.REPORT_NAME
    }
    assert outputs == {"notes/public-note/index.md"}


# =========================================================================
# 断言 ②：私有 canary 不出现在 staging 任何文件、报告与 stdout/stderr
# =========================================================================


def test_私有canary不出现在staging任何文件(env: SimpleNamespace) -> None:
    _write_manifest(env.manifest, _clean_items())

    sync.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--out", str(env.out),
        ]
    )

    assert _grep_tree(env.out, PRIVATE_CANARY) == []


def test_私有canary不出现在报告与stdout_stderr(
    env: SimpleNamespace, capsys: pytest.CaptureFixture[str]
) -> None:
    _write_manifest(env.manifest, _clean_items())

    sync.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--out", str(env.out),
        ]
    )
    captured = capsys.readouterr()

    assert PRIVATE_CANARY not in captured.out
    assert PRIVATE_CANARY not in captured.err
    report_text = (env.out / sync.REPORT_NAME).read_text(encoding="utf-8")
    assert PRIVATE_CANARY not in report_text


def test_私有canary不出现在dry_run的stdout(
    env: SimpleNamespace, capsys: pytest.CaptureFixture[str]
) -> None:
    _write_manifest(env.manifest, _clean_items())

    code = sync.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--out", str(env.out),
            "--dry-run",
        ]
    )
    captured = capsys.readouterr()

    assert code == sync.EXIT_OK
    assert PRIVATE_CANARY not in captured.out
    assert PRIVATE_CANARY not in captured.err


# =========================================================================
# 断言 ③：敏感词文章导致非零退出，且不落盘任何内容
# =========================================================================


def test_敏感词文章导致非零退出(env: SimpleNamespace) -> None:
    _write_manifest(env.manifest, _with_sensitive_items())

    code = sync.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--out", str(env.out),
        ]
    )

    assert code == sync.EXIT_ABORTED


def test_敏感词中止时不落盘任何内容文件(env: SimpleNamespace) -> None:
    _write_manifest(env.manifest, _with_sensitive_items())

    sync.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--out", str(env.out),
        ]
    )

    # 整体中止：即便公开文章本身干净，也不得产出——避免「部分发布」的残缺站点。
    assert [p for p in _all_files(env.out) if p.name == sync.OUTPUT_FILE_NAME] == []


def test_敏感值不泄露到stdout_stderr(
    env: SimpleNamespace, capsys: pytest.CaptureFixture[str]
) -> None:
    _write_manifest(env.manifest, _with_sensitive_items())

    sync.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--out", str(env.out),
        ]
    )
    captured = capsys.readouterr()

    assert SENSITIVE_VALUE not in captured.out
    assert SENSITIVE_VALUE not in captured.err


# =========================================================================
# 断言 ④：publish-report.json 记录全部条目判定
# =========================================================================


def test_报告记录全部条目判定(env: SimpleNamespace) -> None:
    _write_manifest(env.manifest, _clean_items())

    sync.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--out", str(env.out),
        ]
    )

    report = json.loads((env.out / sync.REPORT_NAME).read_text(encoding="utf-8"))
    items = report["items"]

    assert len(items) == 2, "报告须覆盖清单全部条目"
    by_source = {it["source"]: it for it in items}
    assert set(by_source) == {PUBLIC_SOURCE, PRIVATE_SOURCE}

    public = by_source[PUBLIC_SOURCE]
    assert public["allowed"] is True
    assert public["route"] == PUBLIC_ROUTE
    assert public["output"] == "notes/public-note/index.md"

    private = by_source[PRIVATE_SOURCE]
    assert private["allowed"] is False
    assert private["output"] is None
    assert "目录默认私有" in private["reason"]

    assert report["aborted"] is False


def test_报告在敏感中止时记录命中数(env: SimpleNamespace) -> None:
    _write_manifest(env.manifest, _with_sensitive_items())

    sync.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--out", str(env.out),
        ]
    )

    report = json.loads((env.out / sync.REPORT_NAME).read_text(encoding="utf-8"))
    assert report["aborted"] is True
    by_source = {it["source"]: it for it in report["items"]}
    assert by_source[SENSITIVE_SOURCE]["scan_findings"] >= 1
    assert by_source[PUBLIC_SOURCE]["scan_findings"] == 0


# =========================================================================
# 断言 ① 补充：dry-run 不写任何文件
# =========================================================================


def test_dry_run不写任何文件(env: SimpleNamespace) -> None:
    _write_manifest(env.manifest, _clean_items())

    code = sync.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--out", str(env.out),
            "--dry-run",
        ]
    )

    assert code == sync.EXIT_OK
    assert not env.out.exists(), "dry-run 不得创建 staging 目录或写任何文件"


# =========================================================================
# 纵深：staging 子目录内容同样纳入 canary 扫描
# =========================================================================


def test_canary扫描覆盖staging子目录(env: SimpleNamespace) -> None:
    _write_manifest(env.manifest, _clean_items())

    sync.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--out", str(env.out),
        ]
    )

    # 在嵌套子目录里放一个含私有 canary 的文件，断言 _grep_tree 能查出——
    # 证明断言对象是「全目录内容」，而非仅顶层或仅文件名。
    nested = env.out / "deep" / "nested" / "leak.md"
    nested.parent.mkdir(parents=True, exist_ok=True)
    nested.write_text(f"泄露样本 {PRIVATE_CANARY}", encoding="utf-8")

    assert _grep_tree(env.out, PRIVATE_CANARY) == ["deep/nested/leak.md"]
