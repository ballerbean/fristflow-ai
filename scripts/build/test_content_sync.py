"""构建快照（content_sync.py）测试：隐私闸、loader 契约、三种输入通道。

设计依据：docs/后端重构-D1架构-v2.md §5.3（构建数据流）、§3.3 TM-014；
          AGENTS.md 安全铁律 4（测试一律用合成数据）。

安全铁律（第 4 条）
    fixture 全合成（tests/fixtures/migrate/d1-snapshot.json，5 行虚构文章）。
    目标路径一律是 tmp_path，**没有一条测试把字节写进 git 跟踪目录**，
    **没有一条测试连接远程 D1**。

本文件是 TM-014 在构建侧的落点
    「构建期 D1 查询写错 → 私有行泄漏进公开产物」。
    test_fixture_with_private_rows_yields_zero_private_output 与
    test_private_body_and_title_never_reach_the_snapshot 用**含私有行与草稿行
    的 fixture** 断言快照里那两个 slug 连一个字都不出现——不是「大概过滤了」，
    是逐行点名。

loader 契约为什么也要测
    页面层零改动是 M2 的硬约束，它成立的前提是 loader 返回的形状与 glob loader
    一致。那条约束没有自动守卫：改一个键名，构建照过、页面静默少一个字段。
    故 test_entry_shape_matches_loader_contract 把键集合钉死。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

# 让测试能直接 import scripts/build/content_sync.py 及其复用的共享模块
sys.path.insert(0, str(Path(__file__).parent))

import content_sync  # noqa: E402
from d1_exec import SqliteExecutor, apply_schema  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[2]
FIXTURE = REPO_ROOT / "tests" / "fixtures" / "migrate" / "d1-snapshot.json"
FIXTURE_CONTENT = REPO_ROOT / "tests" / "fixtures" / "migrate" / "content"
SCHEMA_PATH = REPO_ROOT / "migrations" / "0001_init.sql"

FIXED_NOW = "2026-10-19T12:00:00Z"

PUBLIC_SLUGS = ("synthetic-image-note", "synthetic-life", "synthetic-resume")
PRIVATE_SLUG = "synthetic-private-case"     # publish = 0
DRAFT_SLUG = "synthetic-draft-note"         # draft = 1

# glob loader 的 entry.data 键集合（src/content.config.ts 的 contentSchema）。
# image 可选，故分两种：有封面图与无封面图。
DATA_KEYS = {"title", "date", "type", "summary", "tags", "publish", "draft"}
ENTRY_KEYS = {"collection", "id", "data", "body", "markdown"}


# =========================================================================
# 辅助
# =========================================================================


def _fixture_payload() -> dict[str, object]:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def _private_row() -> dict[str, object]:
    return next(row for row in _fixture_payload()["articles"] if row["id"] == PRIVATE_SLUG)  # type: ignore[index]


def _sync(out: Path, **kwargs: object) -> content_sync.SyncReport:
    return content_sync.run_sync(out=out, exported_at=FIXED_NOW, **kwargs)  # type: ignore[arg-type]


def _snapshot(out: Path) -> dict[str, object]:
    return json.loads(out.read_text(encoding="utf-8"))


def _entries(out: Path) -> list[dict[str, object]]:
    return _snapshot(out)["entries"]  # type: ignore[index]


def _blob(out: Path) -> str:
    """整个快照文件的文本（隐私断言扫的就是它）。"""
    return out.read_text(encoding="utf-8")


def _row(id: str, **overrides: object) -> dict[str, object]:
    """造一行 articles 形状的 dict（缺省是公开行，overrides 覆盖指定列）。"""
    base: dict[str, object] = {
        "id": id,
        "collection": "notes",
        "title": f"合成标题 {id}",
        "date": "2026-01-01",
        "type": "note",
        "summary": f"合成摘要 {id}",
        "body": f"合成正文 {id}",
        "publish": 1,
        "draft": 0,
        "cover_key": None,
        "source": None,
        "created_at": "2026-10-01T00:00:00Z",
        "updated_at": "2026-10-02T00:00:00Z",
    }
    base.update(overrides)
    return base


def _db(tmp_path: Path, rows: list[dict[str, object]], name: str = "d1.sqlite") -> SqliteExecutor:
    executor = SqliteExecutor(tmp_path / name)
    apply_schema(executor, SCHEMA_PATH)
    statements = [
        "INSERT INTO articles ({}) VALUES ({});".format(
            ", ".join(row), ", ".join(_literal(row[column]) for column in row)
        )
        for row in rows
    ]
    if statements:
        executor.run_script("\n".join(statements))
    return executor


def _literal(value: object) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, int):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


# =========================================================================
# 隐私闸（TM-014 的核心）
# =========================================================================


def test_fixture_with_private_rows_yields_zero_private_output(tmp_path: Path) -> None:
    """fixture 含私有行与草稿行 → 快照里只有三行公开，那两个 slug 零输出。"""
    out = tmp_path / "data" / "content-snapshot.json"
    report = _sync(out, fixture=FIXTURE, source="fixture")

    assert report.exported == 3
    assert report.skipped_private_or_draft == 2
    assert sorted(entry["id"] for entry in _entries(out)) == sorted(PUBLIC_SLUGS)
    # 点名断言：那两个 slug 一个字都不许出现（含 meta 与报告）。
    blob = _blob(out)
    for slug in (PRIVATE_SLUG, DRAFT_SLUG):
        assert slug not in blob
        assert slug not in report.to_json()


def test_private_body_and_title_never_reach_the_snapshot(tmp_path: Path) -> None:
    """私有行的**正文/标题/摘要**也不进快照——不只是文件名不出现。"""
    payload = _fixture_payload()
    private = next(row for row in payload["articles"] if row["id"] == PRIVATE_SLUG)  # type: ignore[index]
    draft = next(row for row in payload["articles"] if row["id"] == DRAFT_SLUG)  # type: ignore[index]

    out = tmp_path / "data" / "content-snapshot.json"
    _sync(out, fixture=FIXTURE, source="fixture")

    everything = _blob(out)
    for row in (private, draft):
        for field in ("body", "title", "summary"):
            assert str(row[field]) not in everything, field  # type: ignore[literal-required]


def test_gate_rejects_private_rows_returned_by_the_query(tmp_path: Path) -> None:
    """第二道闸：查询**取回了**非公开行时必须抛错，而不是悄悄跳过。

    模拟的就是「SQL WHERE 被写宽」那一刻——第一道失效，第二道让构建失败。
    """
    rows = [_row("ok"), _row("hidden", publish=0), _row("wip", draft=1)]
    with pytest.raises(content_sync.ContentSyncError) as excinfo:
        content_sync._reject_private_rows(rows, origin="d1-remote")

    message = str(excinfo.value)
    assert "hidden" in message and "wip" in message
    # 报错不含正文（日志不可撤回）。
    assert "合成正文" not in message


def test_gate_message_never_echoes_the_private_body(tmp_path: Path) -> None:
    body = "私有正文标记 PRIVATE-BODY-CANARY"
    with pytest.raises(content_sync.ContentSyncError) as excinfo:
        content_sync._reject_private_rows([_row("x", publish=0, body=body)], origin="fixture")
    assert "PRIVATE-BODY-CANARY" not in str(excinfo.value)


def test_gate_accepts_all_public_rows(tmp_path: Path) -> None:
    """公开行不被第二道闸误伤——否则构建永远红，那道闸就等于没有。"""
    content_sync._reject_private_rows([_row("a"), _row("b", draft=0)], origin="fixture")


def test_database_path_applies_the_same_gate(tmp_path: Path) -> None:
    """SQL 出口路径也过闸：库里有私有行时它们不进快照（fixture 灌库复现）。"""
    payload = _fixture_payload()
    executor = _db(tmp_path, payload["articles"])  # type: ignore[arg-type]
    try:
        out = tmp_path / "data" / "content-snapshot.json"
        report = _sync(out, executor=executor, source="d1-remote")
    finally:
        executor.close()

    assert report.exported == 3
    assert report.skipped_private_or_draft == 2
    blob = _blob(out)
    assert PRIVATE_SLUG not in blob and DRAFT_SLUG not in blob


# =========================================================================
# loader 契约
# =========================================================================


def test_entry_shape_matches_loader_contract(tmp_path: Path) -> None:
    """条目键集合与 data 键集合与 glob loader 一致（页面层零改动的物质基础）。"""
    out = tmp_path / "data" / "content-snapshot.json"
    _sync(out, fixture=FIXTURE, source="fixture")

    entries = {entry["id"]: entry for entry in _entries(out)}
    assert set(entries) == set(PUBLIC_SLUGS)

    with_image = entries["synthetic-image-note"]
    assert set(with_image) == ENTRY_KEYS
    assert set(with_image["data"]) == DATA_KEYS | {"image"}  # type: ignore[arg-type]
    assert with_image["data"]["image"] == "/img/synthetic-image-note/cover.png"  # type: ignore[index]

    without_image = entries["synthetic-life"]
    assert set(without_image["data"]) == DATA_KEYS  # type: ignore[arg-type]
    # 键不出现，而不是 null——z.string().optional() 不收 null。
    assert "image" not in without_image["data"]  # type: ignore[operator]


def test_entry_data_is_the_unvalidated_frontmatter(tmp_path: Path) -> None:
    """data 是「未校验的 frontmatter」：publish/draft 是布尔、date 是字符串。"""
    out = tmp_path / "data" / "content-snapshot.json"
    _sync(out, fixture=FIXTURE, source="fixture")
    entry = next(item for item in _entries(out) if item["id"] == "synthetic-resume")

    data = entry["data"]  # type: ignore[index]
    assert data["publish"] is True and data["draft"] is False  # type: ignore[index]
    assert data["date"] == "2026-04-01"  # type: ignore[index]
    # tags 按字典序：article_tags 没有序号列（§4），原始顺序不可表示。
    # 与 export.py 同一规则——同一份内容两条导出路径必须给出同一顺序。
    assert data["tags"] == ["占位", "合成"]  # type: ignore[index]
    assert data["type"] == "resume"  # type: ignore[index]


def test_body_and_markdown_are_both_present(tmp_path: Path) -> None:
    """body 给阅读时长，markdown 给 renderMarkdown；两者都不能少。"""
    out = tmp_path / "data" / "content-snapshot.json"
    _sync(out, fixture=FIXTURE, source="fixture")
    entry = next(item for item in _entries(out) if item["id"] == "synthetic-life")

    body = str(entry["body"])
    markdown = str(entry["markdown"])
    assert body.strip()
    assert markdown.startswith("---\n")
    # markdown 是完整文档：frontmatter 六字段 + 结束行 + 正文。
    assert markdown.endswith(f"{body}\n")
    assert "\n---\n" in markdown


def test_collection_matches_the_snapshot_row(tmp_path: Path) -> None:
    """collection 字段决定 loader 分给哪个集合，必须与 D1 行一致。"""
    out = tmp_path / "data" / "content-snapshot.json"
    _sync(out, fixture=FIXTURE, source="fixture")
    assert {entry["collection"] for entry in _entries(out)} == {"notes", "life", "resume"}


# =========================================================================
# 输入校验（响亮失败）
# =========================================================================


def test_invalid_collection_is_rejected(tmp_path: Path) -> None:
    """collection 不是四集合之一 → 报错，而不是静默产出一个没人认领的条目。"""
    executor = _db(tmp_path, [_row("x", collection="blog")])
    try:
        with pytest.raises(content_sync.ContentSyncError, match="collection"):
            _sync(tmp_path / "data", executor=executor, source="d1-remote")
    finally:
        executor.close()


def test_invalid_type_is_rejected(tmp_path: Path) -> None:
    executor = _db(tmp_path, [_row("x", type="memo")])
    try:
        with pytest.raises(content_sync.ContentSyncError, match="type"):
            _sync(tmp_path / "data", executor=executor, source="d1-remote")
    finally:
        executor.close()


def test_invalid_slug_is_rejected(tmp_path: Path) -> None:
    """slug 同时是路由末段，形态非法必须拦在同步阶段（路径穿越在字符集层不可能）。"""
    executor = _db(tmp_path, [_row("../escape")])
    try:
        with pytest.raises(content_sync.ContentSyncError, match="slug"):
            _sync(tmp_path / "data", executor=executor, source="d1-remote")
    finally:
        executor.close()


def test_missing_fixture_file_raises(tmp_path: Path) -> None:
    with pytest.raises(content_sync.ContentSyncError, match="fixture"):
        _sync(tmp_path / "data", fixture=tmp_path / "nope.json", source="fixture")


def test_fixture_without_articles_array_raises(tmp_path: Path) -> None:
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps({"article_tags": {}}), encoding="utf-8")
    with pytest.raises(content_sync.ContentSyncError, match="articles"):
        _sync(tmp_path / "data", fixture=bad, source="fixture")


def test_run_sync_requires_exactly_one_input(tmp_path: Path) -> None:
    """内部不变式：三个输入互斥。给零个或多个都是编程错误。"""
    with pytest.raises(content_sync.ContentSyncError, match="恰好给一个"):
        _sync(tmp_path / "data", source="fixture")
    executor = _db(tmp_path, [_row("x")])
    try:
        with pytest.raises(content_sync.ContentSyncError, match="恰好给一个"):
            _sync(tmp_path / "data", executor=executor, fixture=FIXTURE, source="d1-remote")
    finally:
        executor.close()


# =========================================================================
# 快照内容与新鲜度
# =========================================================================


def test_meta_records_source_counts_and_freshness(tmp_path: Path) -> None:
    """meta 带 schema 版本 / 来源 / 行数 / 过滤数 / 最新 updated_at（CI fallback 用）。"""
    out = tmp_path / "data" / "content-snapshot.json"
    _sync(out, fixture=FIXTURE, source="fixture")

    meta = _snapshot(out)["meta"]  # type: ignore[index]
    assert meta["schema"] == "content-snapshot/v1"  # type: ignore[index]
    assert meta["generator"] == "scripts/build/content_sync.py"  # type: ignore[index]
    assert meta["exported_at"] == FIXED_NOW  # type: ignore[index]
    assert meta["source"] == "fixture"  # type: ignore[index]
    assert meta["count"] == 3  # type: ignore[index]
    assert meta["skipped_private_or_draft"] == 2  # type: ignore[index]
    assert meta["collections"] == {"life": 1, "notes": 1, "resume": 1}  # type: ignore[index]
    # 三行公开里最新的是 synthetic-resume；私有/草稿行的 updated_at 更晚也不算。
    assert meta["latest_updated_at"] == "2026-10-09T11:05:00Z"  # type: ignore[index]


def test_entries_are_sorted_for_reproducible_diffs(tmp_path: Path) -> None:
    out = tmp_path / "data" / "content-snapshot.json"
    _sync(out, fixture=FIXTURE, source="fixture")
    keys = [(entry["collection"], entry["id"]) for entry in _entries(out)]
    assert keys == sorted(keys)


def test_snapshot_is_deterministic_and_uses_lf(tmp_path: Path) -> None:
    """重跑同步：除 exported_at 外逐字节相同；统一 LF（Windows 默认会写 CRLF）。"""
    out = tmp_path / "data" / "content-snapshot.json"
    _sync(out, fixture=FIXTURE, source="fixture")
    first = out.read_bytes()

    _sync(out, fixture=FIXTURE, source="fixture")
    second = out.read_bytes()

    assert first == second
    assert b"\r" not in second


def test_empty_result_still_writes_a_valid_snapshot(tmp_path: Path) -> None:
    """库里只有私有行：零条目 + meta 计数为 0，不报错也不写半个文件。"""
    executor = _db(tmp_path, [_row("p", collection="work", publish=0)], name="empty.sqlite")
    try:
        out = tmp_path / "data" / "content-snapshot.json"
        report = _sync(out, executor=executor, source="d1-remote")
    finally:
        executor.close()

    assert report.exported == 0
    assert report.skipped_private_or_draft == 1
    assert _entries(out) == []
    assert _snapshot(out)["meta"]["count"] == 0  # type: ignore[index]
    assert _snapshot(out)["meta"]["latest_updated_at"] is None  # type: ignore[index]


# =========================================================================
# fallback 通道（--from-content-root，§6.4）
# =========================================================================


def _write_snapshot_repo(root: Path, slugs: list[str], *, private: str | None = None) -> None:
    """造一个快照仓形状的目录：content/<collection>/<slug>.md + manifest.json。"""
    for slug in slugs:
        target = root / "content" / "notes" / f"{slug}.md"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            "---\n"
            f'title: "合成标题 {slug}"\n'
            "date: 2026-01-01\n"
            "type: note\n"
            f'summary: "合成摘要 {slug}"\n'
            'tags: ["合成"]\n'
            "publish: true\n"
            "draft: false\n"
            "---\n\n"
            f"合成正文 {slug}\n",
            encoding="utf-8",
            newline="\n",
        )
    if private:
        target = root / "content" / "notes" / f"{private}.md"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            "---\n"
            f'title: "合成私有 {private}"\n'
            "date: 2026-01-01\n"
            "type: note\n"
            'summary: "合成私有摘要"\n'
            "tags: []\n"
            "publish: false\n"
            "draft: false\n"
            "---\n\n"
            "合成私有正文\n",
            encoding="utf-8",
            newline="\n",
        )
    (root / "manifest.json").write_text(
        json.dumps({"exported_at": "2026-10-01T00:00:00Z", "count": len(slugs),
                    "latest_updated_at": "2026-10-01T00:00:00Z"}),
        encoding="utf-8",
    )


def test_from_content_root_reads_snapshot_repo(tmp_path: Path) -> None:
    """fallback：读快照仓 content/ 下的 md，产出同一形状的快照。"""
    repo = tmp_path / "snapshot-fallback"
    _write_snapshot_repo(repo, ["alpha", "beta"])

    out = tmp_path / "data" / "content-snapshot.json"
    report = _sync(out, content_root=repo / "content", source="snapshot-repo")

    assert report.exported == 2
    assert report.source == "snapshot-repo"
    assert sorted(entry["id"] for entry in _entries(out)) == ["alpha", "beta"]
    # 新鲜度取自快照仓自己的 manifest.json，不是「刚刚」——否则 check_freshness 会说谎。
    assert report.latest_updated_at == "2026-10-01T00:00:00Z"


def test_from_content_root_rejects_private_markdown(tmp_path: Path) -> None:
    """快照仓里出现 publish: false 的 md 是异常（该跑 --prune），构建必须停下。"""
    repo = tmp_path / "snapshot-fallback"
    _write_snapshot_repo(repo, ["alpha"], private="stale-private")

    with pytest.raises(content_sync.ContentSyncError, match="隐私闸命中"):
        _sync(tmp_path / "data", content_root=repo / "content", source="snapshot-repo")


def test_from_content_root_missing_directory_raises(tmp_path: Path) -> None:
    with pytest.raises(content_sync.ContentSyncError, match="不存在"):
        _sync(tmp_path / "data", content_root=tmp_path / "nope", source="snapshot-repo")


# =========================================================================
# CLI
# =========================================================================


def test_cli_writes_snapshot_and_reports_metadata(tmp_path: Path, capsys) -> None:
    out = tmp_path / "data" / "content-snapshot.json" / "content-snapshot.json"
    code = content_sync.main(
        ["--from-fixture", str(FIXTURE), "--out", str(out), "--exported-at", FIXED_NOW]
    )
    assert code == content_sync.EXIT_OK

    payload = json.loads(out.read_text(encoding="utf-8"))
    assert payload["meta"]["count"] == 3
    # stdout 报告只含元数据与 slug，不含正文（日志不可撤回）。
    report = json.loads(capsys.readouterr().out)
    assert report["exported"] == 3
    assert "body" not in json.dumps(report)
    assert PRIVATE_SLUG not in json.dumps(report)


def test_cli_fails_on_unreadable_fixture(tmp_path: Path) -> None:
    code = content_sync.main(
        ["--from-fixture", str(tmp_path / "nope.json"), "--out", str(tmp_path / "o.json")]
    )
    assert code == content_sync.EXIT_ERROR


def test_cli_rejects_mutually_exclusive_modes() -> None:
    with pytest.raises(SystemExit):
        content_sync.main(["--local", "--from-fixture", str(FIXTURE)])


def test_default_out_is_gitignored() -> None:
    """保险丝：默认产物必须落在 data/ 下（.gitignore 已忽略该目录）。"""
    assert content_sync.DEFAULT_OUT.parent.name == "data"
    assert not (content_sync.DEFAULT_OUT).is_relative_to(content_sync.REPO_ROOT / "src")


def test_fixture_content_root_is_not_the_repo_content_root() -> None:
    """保险丝：测试用的 fixture 不是仓库里的 src/content（M2 已清空那里）。"""
    assert FIXTURE_CONTENT != REPO_ROOT / "src" / "content"
    assert FIXTURE_CONTENT.is_dir()
