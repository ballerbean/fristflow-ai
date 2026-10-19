"""存量导入（promote.py）测试：字段映射、拍平落盘、冲突保护与既有防线复用。

设计依据：docs/admin融入主程序与数据填充方案.md §2.1 通路 B1；
          AGENTS.md 安全铁律 1/2/3/4/6。

安全铁律（AGENTS.md 第 4 条）
    fixture 全合成，canary 为随机风格唯一标记，**禁止写入任何真实工作内容**。
    本测试**绝不读取** C:\\Obsidian_知识库——合成 vault 在 tests/fixtures/promote/vault/。

断言对象
    是「站点仓库内容」（src/content/ 与 public/ 的替身目录），不是主库——
    隐私风险发生在站点仓库这一侧。

为什么不通过 main() 跑 --write
    main() 的落盘根默认指向仓库内真实的 src/content/ 与 public/。测试一律
    调用 run_promote() 并注入 tmp_path 下的 content_root / public_root；
    唯一一处 main() + --write 的用例用 monkeypatch 把两个根改到 tmp_path，
    避免任何一条测试把字节写进 git 跟踪目录。
"""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

# 让测试能直接 import 同目录下的 promote 及其依赖模块
sys.path.insert(0, str(Path(__file__).parent))

import promote  # noqa: E402
from exif import has_gps  # noqa: E402

# ---- 合成 vault 夹具（与验收命令同一份数据）----
FIXTURE_VAULT = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "promote" / "vault"

# ---- 合成源路径（目录名与真实主库对齐，文件与内容全虚构）----
PUBLIC_SOURCE = "2_Wiki/概念/个人成长/示例学习笔记A.md"
PUBLIC_ROUTE = "/notes/sample-note-a/"
PUBLIC_B_SOURCE = "10_Skill/示例学习笔记B.md"
PUBLIC_B_ROUTE = "/notes/sample-note-b/"
PRIVATE_SOURCE = "2_Wiki/概念/SAP知识/示例私有笔记.md"
VETO_SOURCE = "10_Skill/示例否决笔记.md"
SENSITIVE_SOURCE = "10_Skill/示例敏感笔记.md"

# ---- canary 标记（随机风格，纯合成）----
PUBLIC_CANARY = "PUBLIC-CANARY-PROMOTE-7F3A"
PRIVATE_CANARY = "PRIVATE-CANARY-PROMOTE-4C1D"

# 敏感样本：命中 private-ipv4 规则（RFC1918 网段），合成地址。
SENSITIVE_VALUE = "192.168.77.88"


# =========================================================================
# fixture 构造
# =========================================================================


def _write_manifest(path: Path, items: list[dict[str, object]]) -> Path:
    path.write_text(json.dumps({"items": items}, ensure_ascii=False), encoding="utf-8")
    return path


def _item(
    source: str,
    route: str,
    content_type: str = "note",
    reviewed: bool = True,
) -> dict[str, object]:
    return {"source": source, "route": route, "type": content_type, "reviewed": reviewed}


def _clean_items() -> list[dict[str, object]]:
    """两条公开候选（不含敏感文章、不含被否决篇），用于正常导入路径。"""
    return [
        _item(PUBLIC_SOURCE, PUBLIC_ROUTE),
        _item(PUBLIC_B_SOURCE, PUBLIC_B_ROUTE),
    ]


def _with_sensitive_items() -> list[dict[str, object]]:
    return [*_clean_items(), _item(SENSITIVE_SOURCE, "/notes/sensitive-note/")]


@pytest.fixture
def env(tmp_path: Path) -> SimpleNamespace:
    """隔离的合成环境：vault 副本 + 清单路径 + 站点目录替身（tmp_path 自动清理）。"""
    source_root = tmp_path / "vault"
    shutil.copytree(FIXTURE_VAULT, source_root)
    return SimpleNamespace(
        tmp=tmp_path,
        source_root=source_root,
        manifest=tmp_path / "manifest.json",
        content=tmp_path / "site" / "content",
        public_root=tmp_path / "site" / "public",
        report=tmp_path / "promote-report.json",
    )


def _run(
    env: SimpleNamespace,
    items: list[dict[str, object]],
    *,
    dry_run: bool = True,
) -> promote.PromoteReport:
    """跑一次导入（默认 dry-run）；落盘根全部指向 tmp_path 替身目录。"""
    _write_manifest(env.manifest, items)
    return promote.run_promote(
        manifest_path=env.manifest,
        source_root=env.source_root,
        content_root=env.content,
        public_root=env.public_root,
        dry_run=dry_run,
    )


def _all_files(root: Path) -> list[Path]:
    return [p for p in root.rglob("*") if p.is_file()] if root.exists() else []


def _grep_tree(root: Path, needle: str) -> list[str]:
    """在 root 全目录搜 needle（文件名、路径或文件内容命中即返回相对路径）。

    二进制文件按字节再查一次，避免漏判。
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
            try:
                if needle.encode("utf-8") in path.read_bytes():
                    hits.append(rel)
            except OSError:
                pass
    return hits


def _front_matter(text: str) -> str:
    """取出 `--- ... ---` 块原文，供逐字段断言。"""
    lines = text.split("\n")
    assert lines[0].strip() == "---", "落盘内容必须以 front matter 开头"
    end = lines.index("---", 1)
    return "\n".join(lines[1:end])


def _body_of(text: str) -> str:
    lines = text.split("\n")
    return "\n".join(lines[lines.index("---", 1) + 1 :])


# =========================================================================
# 断言 ①：reviewed 门 / policy 拒绝（未放行不读源文件）
# =========================================================================


def test_未审核条目被清单门拦下且不读源文件(env: SimpleNamespace) -> None:
    report = _run(env, [_item(PRIVATE_SOURCE, "/work/private-case/", "case", reviewed=False)])

    item = report.items[0]
    assert item.allowed is False
    assert item.reviewed is False
    assert "reviewed" in item.reason
    assert item.output is None
    assert item.diff == promote.DIFF_BLOCKED
    assert item.scan_findings == 0


def test_私有目录被policy拦下(env: SimpleNamespace) -> None:
    # reviewed=true 穿过清单门，仍应被 policy 的「目录默认私有」拦下（主防线）。
    report = _run(env, [_item(PRIVATE_SOURCE, "/work/private-case/", "case")])

    item = report.items[0]
    assert item.allowed is False
    assert "目录默认私有" in item.reason
    assert item.output is None


def test_公开候选目录被front_matter否决(env: SimpleNamespace) -> None:
    report = _run(env, [_item(VETO_SOURCE, "/notes/veto-note/")])

    item = report.items[0]
    assert item.allowed is False
    assert "front matter 显式否决" in item.reason


def test_私有canary不出现在站点目录与报告(env: SimpleNamespace) -> None:
    report = _run(
        env,
        [*_clean_items(), _item(PRIVATE_SOURCE, "/work/private-case/", "case")],
        dry_run=False,
    )

    assert _grep_tree(env.content, PRIVATE_CANARY) == []
    assert _grep_tree(env.public_root, PRIVATE_CANARY) == []
    assert PRIVATE_CANARY not in report.to_json()


# =========================================================================
# 断言 ②：敏感命中整批中止，零写入
# =========================================================================


def test_敏感命中整批中止且零写入(env: SimpleNamespace) -> None:
    report = _run(env, _with_sensitive_items(), dry_run=False)

    assert report.aborted is True
    assert report.abort_reason is not None
    by_source = {item.source: item for item in report.items}
    assert by_source[SENSITIVE_SOURCE].scan_findings >= 1
    assert by_source[PUBLIC_SOURCE].scan_findings == 0
    # 即便公开文章本身干净，也不得产出——避免「部分发布」的残缺站点。
    assert not env.content.exists()
    assert not env.public_root.exists()


def test_敏感值不泄露到stdout_stderr(
    env: SimpleNamespace, capsys: pytest.CaptureFixture[str]
) -> None:
    _run(env, _with_sensitive_items(), dry_run=False)
    captured = capsys.readouterr()

    assert SENSITIVE_VALUE not in captured.out
    assert SENSITIVE_VALUE not in captured.err


# =========================================================================
# 断言 ③：字段映射（vault front matter 四字段 → 站点 schema 六字段）
# =========================================================================


def test_字段映射与正文剥H1(env: SimpleNamespace) -> None:
    _run(env, _clean_items(), dry_run=False)

    target = env.content / "notes" / "sample-note-a.md"
    assert target.is_file(), "已放行条目应落盘到 src/content/notes/<slug>.md"
    text = target.read_text(encoding="utf-8")
    front_matter = _front_matter(text)

    assert 'title: "合成存量笔记 A"' in front_matter
    assert "date: 2026-03-18" in front_matter
    assert "type: note" in front_matter
    assert 'summary: "这是「摘要」节首段' in front_matter
    assert 'tags: ["合成标签", "存量导入"]' in front_matter
    assert "publish: true" in front_matter
    assert "draft: false" in front_matter
    assert 'image: "/img/sample-note-a/gps-photo.jpg"' in front_matter

    # 正文里的 H1 被剥掉（详情页自行渲染 h1），摘要节留在正文开头。
    assert "# 合成存量笔记 A" not in _body_of(text)
    assert "## 摘要" in _body_of(text)


def test_无H1时取文件名主干(env: SimpleNamespace) -> None:
    # 把 A 的 H1 删掉：title 应回落到文件名主干。
    source = env.source_root / PUBLIC_SOURCE
    text = source.read_text(encoding="utf-8")
    source.write_text(text.replace("# 合成存量笔记 A\n", "", 1), encoding="utf-8")

    _run(env, _clean_items(), dry_run=False)

    front_matter = _front_matter((env.content / "notes" / "sample-note-a.md").read_text("utf-8"))
    assert 'title: "示例学习笔记A"' in front_matter


def test_tags逗号字符串与带时刻的created(env: SimpleNamespace) -> None:
    _run(env, [_item(PUBLIC_B_SOURCE, PUBLIC_B_ROUTE)], dry_run=False)

    text = (env.content / "notes" / "sample-note-b.md").read_text(encoding="utf-8")
    front_matter = _front_matter(text)
    # tags 是逗号字符串 → 数组
    assert 'tags: ["合成标签B", "逗号字符串"]' in front_matter
    # created 带时刻 → 只保留日期部分
    assert "date: 2026-04-02" in front_matter
    # 无配图 → 不写 image 字段
    assert "image:" not in front_matter


def test_wikilink转换为站内链接(env: SimpleNamespace) -> None:
    _run(env, _clean_items(), dry_run=False)

    body = _body_of((env.content / "notes" / "sample-note-a.md").read_text(encoding="utf-8"))
    assert "[示例学习笔记B](/notes/sample-note-b/)" in body
    assert "[[" not in body


def test_摘要超长被截断(env: SimpleNamespace) -> None:
    _run(env, _clean_items(), dry_run=False)

    front_matter = _front_matter((env.content / "notes" / "sample-note-a.md").read_text("utf-8"))
    summary = next(
        line for line in front_matter.split("\n") if line.startswith("summary:")
    )
    # JSON 字符串字面量：剥掉 `summary: "` 与结尾 `"` 后是真实摘要文本。
    value = summary[len('summary: "') : -1]
    assert value.endswith("…")
    assert len(value) <= promote.SUMMARY_MAX_CHARS + 1


# =========================================================================
# 断言 ④：未放行 wikilink → 导入失败（报错优于死链），零写入
# =========================================================================


def test_未放行wikilink导致导入失败且零写入(env: SimpleNamespace) -> None:
    # A 引用 B，但 B 不在清单里 → route_map 缺目标 → convert 记 error。
    with pytest.raises(promote.PromoteError, match="语法转换失败"):
        _run(env, [_item(PUBLIC_SOURCE, PUBLIC_ROUTE)], dry_run=False)

    assert not env.content.exists(), "转换失败时不得留下任何产物"


# =========================================================================
# 断言 ⑤：图片（铁律 6 + TM-008）
# =========================================================================


def test_图片GPS被剥离且落到约定路径(env: SimpleNamespace) -> None:
    _run(env, _clean_items(), dry_run=False)

    target = env.public_root / "img" / "sample-note-a" / "gps-photo.jpg"
    assert target.is_file(), "图片应落到 public/img/<slug>/<原名>"
    stripped = target.read_bytes()
    assert has_gps(stripped, "jpg") is False, "落盘图片不得含 GPS 定位元数据"
    assert stripped != (env.source_root / "images" / "gps-photo.jpg").read_bytes()


def test_未发布文章的图片不得进入站点(env: SimpleNamespace) -> None:
    # 私有文章也引用了 gps-photo.jpg，但它未过 policy → 其图片不得被复制。
    _run(
        env,
        [*_clean_items(), _item(PRIVATE_SOURCE, "/work/private-case/", "case")],
        dry_run=False,
    )

    # 只有公开条目 A 的图片存在，且只有一份字节。
    assert _all_files(env.public_root) == [
        env.public_root / "img" / "sample-note-a" / "gps-photo.jpg"
    ]


# =========================================================================
# 断言 ⑥：冲突保护（保护 src/content 里的手写内容）
# =========================================================================


def test_目标已存在且内容不同则拒绝覆盖(env: SimpleNamespace) -> None:
    hand_written = env.content / "notes" / "sample-note-a.md"
    hand_written.parent.mkdir(parents=True, exist_ok=True)
    hand_written.write_text("---\ntitle: 手写内容\n---\n\n人工编辑过的正文。\n", encoding="utf-8")

    report = _run(env, _clean_items(), dry_run=False)

    item = {entry.source: entry for entry in report.items}[PUBLIC_SOURCE]
    assert item.diff == promote.DIFF_CONFLICT
    assert "E_CONFLICT" in item.reason
    assert report.outputs["conflict"] == ["notes/sample-note-a.md"]
    assert hand_written.read_text(encoding="utf-8").startswith("---\ntitle: 手写内容")
    # 冲突条目连带图片也不写：宁可整条不发，不留「有正文索引无图」的半截状态。
    assert not env.public_root.exists()


def test_内容相同则unchanged且可重复落盘(env: SimpleNamespace) -> None:
    first = _run(env, _clean_items(), dry_run=False)
    assert first.outputs["added"] == ["notes/sample-note-a.md", "notes/sample-note-b.md"]

    second = _run(env, _clean_items(), dry_run=False)
    by_source = {item.source: item for item in second.items}
    assert by_source[PUBLIC_SOURCE].diff == "unchanged"
    assert second.outputs["unchanged"] == [
        "notes/sample-note-a.md",
        "notes/sample-note-b.md",
    ]
    assert second.outputs["added"] == []
    assert second.outputs["images_unchanged"] == ["img/sample-note-a/gps-photo.jpg"]


def test_批内slug撞车被拒绝(env: SimpleNamespace) -> None:
    with pytest.raises(promote.PromoteError, match="slug 撞车"):
        _run(env, [_item(PUBLIC_SOURCE, PUBLIC_ROUTE), _item(PUBLIC_B_SOURCE, PUBLIC_ROUTE)])

    assert not env.content.exists()


# =========================================================================
# 断言 ⑦：dry-run 零写入
# =========================================================================


def test_dry_run不写任何文件(env: SimpleNamespace) -> None:
    report = _run(env, _clean_items(), dry_run=True)

    assert report.mode == "dry-run"
    assert report.outputs["added"] == ["notes/sample-note-a.md", "notes/sample-note-b.md"]
    assert not env.content.exists()
    assert not env.public_root.exists()
    assert not env.report.exists()


def test_报告不回显源文件内容(env: SimpleNamespace) -> None:
    report = _run(env, _clean_items(), dry_run=False)
    payload = report.to_json()

    assert PUBLIC_CANARY in (env.content / "notes" / "sample-note-a.md").read_text("utf-8")
    # 报告只含路径/路由/判定原因/计数：公开正文同样不回显（脱敏是双向的）。
    assert PUBLIC_CANARY not in payload
    assert "合成正文" not in payload


# =========================================================================
# 断言 ⑧：slug 校验（镜像 rollback.ts 的 normalizeSlug）
# =========================================================================


@pytest.mark.parametrize(
    ("slug", "ok"),
    [
        ("sample-note-a", True),
        ("Sample_Note.A", True),
        ("_leading-underscore", True),
        ("", False),
        (".hidden", False),
        ("has space", False),
        ("中文slug", False),
        ("..", False),
        ("a" * 101, False),
        ("a" * 100, True),
    ],
)
def test_slug校验(slug: str, ok: bool) -> None:
    if ok:
        assert promote._normalize_slug(slug) == slug
    else:
        with pytest.raises(promote.PromoteError):
            promote._normalize_slug(slug)


def test_路由末段即slug(env: SimpleNamespace) -> None:
    assert promote._slug_of_route("/notes/sample-note-a/") == "sample-note-a"
    assert promote._slug_of_route("/work/sample-case") == "sample-case"


def test_路由含上级回溯被拒绝() -> None:
    with pytest.raises(promote.PromoteError, match="上级回溯"):
        promote._slug_of_route("/notes/../../etc/")


def test_非法slug的route导致导入失败(env: SimpleNamespace) -> None:
    with pytest.raises(promote.PromoteError, match="slug"):
        _run(env, [_item(PUBLIC_SOURCE, "/notes/中文 slug/")])


def test_缺失created报错(env: SimpleNamespace) -> None:
    source = env.source_root / PUBLIC_SOURCE
    text = source.read_text(encoding="utf-8")
    source.write_text(text.replace("created: 2026-03-18\n", "", 1), encoding="utf-8")

    with pytest.raises(promote.PromoteError, match="created"):
        _run(env, _clean_items())


# =========================================================================
# 断言 ⑨：退出码 0 / 2 / 1
# =========================================================================


def _cli(env: SimpleNamespace, items: list[dict[str, object]], *extra: str) -> int:
    _write_manifest(env.manifest, items)
    return promote.main(
        [
            "--manifest", str(env.manifest),
            "--source-root", str(env.source_root),
            "--report", str(env.report),
            *extra,
        ]
    )


def test_退出码0(env: SimpleNamespace) -> None:
    assert _cli(env, _clean_items()) == promote.EXIT_OK


def test_退出码2_敏感命中(env: SimpleNamespace) -> None:
    assert _cli(env, _with_sensitive_items()) == promote.EXIT_ABORTED


def test_退出码1_清单不存在(env: SimpleNamespace) -> None:
    code = promote.main(
        ["--manifest", str(env.tmp / "no-such.json"), "--source-root", str(env.source_root)]
    )
    assert code == promote.EXIT_ERROR


def test_退出码1_源文件缺失(env: SimpleNamespace) -> None:
    (env.source_root / PUBLIC_SOURCE).unlink()
    assert _cli(env, [_item(PUBLIC_SOURCE, PUBLIC_ROUTE)]) == promote.EXIT_ERROR


def test_write模式写报告文件(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    # main() 的落盘根默认指向仓库内真实的 src/content/ 与 public/；
    # 这一处把两个根改到 tmp_path，避免测试把字节写进 git 跟踪目录。
    monkeypatch.setattr(promote, "CONTENT_ROOT", env.content)
    monkeypatch.setattr(promote, "PUBLIC_ROOT", env.public_root)

    assert _cli(env, _clean_items(), "--write") == promote.EXIT_OK

    payload = json.loads(env.report.read_text(encoding="utf-8"))
    assert payload["mode"] == "write"
    assert payload["aborted"] is False
    assert payload["outputs"]["added"] == [
        "notes/sample-note-a.md",
        "notes/sample-note-b.md",
    ]
    assert (env.content / "notes" / "sample-note-a.md").is_file()
    assert (env.public_root / "img" / "sample-note-a" / "gps-photo.jpg").is_file()


def test_dryrun与write互斥(env: SimpleNamespace) -> None:
    _write_manifest(env.manifest, _clean_items())
    with pytest.raises(SystemExit):
        promote.main(
            [
                "--manifest", str(env.manifest),
                "--source-root", str(env.source_root),
                "--dry-run",
                "--write",
            ]
        )


# =========================================================================
# 断言 ⑩：--propose 草稿清单（reviewed 全 false）
# =========================================================================


def test_propose输出草稿清单且reviewed全false(
    env: SimpleNamespace, capsys: pytest.CaptureFixture[str]
) -> None:
    code = promote.main(["--source-root", str(env.source_root), "--propose"])
    assert code == promote.EXIT_OK
    payload = json.loads(capsys.readouterr().out)

    assert payload["mode"] == "propose"
    draft_items = payload["draft_manifest"]["items"]
    assert draft_items, "公开候选目录下应有候选"
    assert all(item["reviewed"] is False for item in draft_items)
    # 草稿不是放行入口：route 留空使 load_manifest 拒绝加载它。
    assert all(item["route"] == "" for item in draft_items)

    by_source = {entry["source"]: entry for entry in payload["candidates"]}
    assert set(by_source) == {PUBLIC_SOURCE, PUBLIC_B_SOURCE, SENSITIVE_SOURCE}
    # A 引用的 B 同为候选 → 须一并勾选，避免 convert 的 E_CONVERT 挡下整批。
    assert by_source[PUBLIC_SOURCE]["wikilink_candidates"] == ["示例学习笔记B"]

    blocked = {entry["source"]: entry for entry in payload["blocked"]}
    assert VETO_SOURCE in blocked
    assert "否决" in blocked[VETO_SOURCE]["reason"]


def test_propose不写任何文件(env: SimpleNamespace) -> None:
    promote.main(["--source-root", str(env.source_root), "--propose"])

    assert not env.content.exists()
    assert not env.public_root.exists()
    assert not env.report.exists()


def test_propose不读未放行候选的正文(
    env: SimpleNamespace, capsys: pytest.CaptureFixture[str]
) -> None:
    # 给被否决篇塞一个 canary：propose 只读它的 front matter，正文不得进输出。
    veto = env.source_root / VETO_SOURCE
    veto.write_text(
        veto.read_text(encoding="utf-8") + "\nVETO-CANARY-PROMOTE-5E2F\n", encoding="utf-8"
    )

    assert promote.main(["--source-root", str(env.source_root), "--propose"]) == promote.EXIT_OK

    assert "VETO-CANARY-PROMOTE-5E2F" not in capsys.readouterr().out
