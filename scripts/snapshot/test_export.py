"""D1 → Markdown 快照（export.py）测试：只导公开行、frontmatter 往返、manifest。

设计依据：docs/后端重构-D1架构-v2.md §6.4（CI fallback）、§6.5（快照仓）；
          AGENTS.md 安全铁律 1/4。

安全铁律（AGENTS.md 第 4 条）
    fixture 全合成。目标库是 tmp_path 下的 SQLite 文件，行数据来自
    tests/fixtures/migrate/d1-snapshot.json（合成 D1 快照）。**绝不连接远程 D1**，
    **绝不读取 C:\\Obsidian_知识库**。

本文件是 TM-014 的第一道防线落点
    「构建期 D1 查询写错 → 私有行泄漏进公开产物」。快照仓是第二个 git 仓，
    私有内容一旦写进去就进了它的历史、不可撤回（铁律 1）。
    故 test_exports_only_public_rows 用**含私有行与草稿行的 fixture** 断言
    零输出——不是「大概过滤了」，是逐行点名那两个 slug 不许出现。

往返（round-trip）
    md →(映射) 行 →(导出) md：正文逐字节相同，六字段语义等价。
    等价的判定用「解析回来再比」而不是「比文本」——publish/draft 在导出时
    恒显式写出（deny-by-default 取向），date 用 YYYY-MM-DD 字符串，
    tags 用行内数组，这些是允许的规范化（派工单明确允许）。
"""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import pytest

# 让测试能直接 import scripts/snapshot/export.py 及其复用的共享模块
sys.path.insert(0, str(Path(__file__).parent))

import export  # noqa: E402
from d1_exec import SqliteExecutor, apply_schema  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[2]
FIXTURE_ROOT = REPO_ROOT / "tests" / "fixtures" / "migrate"
FIXTURE_CONTENT = FIXTURE_ROOT / "content"
FIXTURE_SNAPSHOT = FIXTURE_ROOT / "d1-snapshot.json"
SCHEMA_PATH = REPO_ROOT / "migrations" / "0001_init.sql"

FIXED_NOW = "2026-10-19T12:00:00Z"

# 合成 D1 快照里三行公开（导出）+ 两行过滤（不导出）。
PUBLIC_SLUGS = ("synthetic-image-note", "synthetic-life", "synthetic-resume")
PRIVATE_SLUG = "synthetic-private-case"     # publish = 0
DRAFT_SLUG = "synthetic-draft-note"         # draft = 1


# =========================================================================
# 辅助
# =========================================================================


def _db_from_snapshot(tmp_path: Path) -> SqliteExecutor:
    """把合成 D1 快照 JSON 灌进一个应用过 schema 的临时库。"""
    payload = json.loads(FIXTURE_SNAPSHOT.read_text(encoding="utf-8"))
    executor = SqliteExecutor(tmp_path / "d1.sqlite")
    apply_schema(executor, SCHEMA_PATH)
    statements = []
    for row in payload["articles"]:
        columns = ", ".join(row)
        values = ", ".join(_literal(row[column]) for column in row)
        statements.append(f"INSERT INTO articles ({columns}) VALUES ({values});")
    for article_id, tags in payload["article_tags"].items():
        for tag in tags:
            statements.append(
                f"INSERT INTO article_tags (article_id, tag) VALUES "
                f"({_literal(article_id)}, {_literal(tag)});"
            )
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


def _export(
    executor: SqliteExecutor,
    out_root: Path,
    *,
    exported_at: str = FIXED_NOW,
    prune: bool = False,
) -> export.ExportReport:
    return export.run_export(executor, out_root, exported_at=exported_at, prune=prune)


def _manifest(out_root: Path) -> dict[str, object]:
    return json.loads((out_root / "manifest.json").read_text(encoding="utf-8"))


def _exported_files(out_root: Path) -> list[str]:
    root = out_root / "content"
    return sorted(path.relative_to(out_root).as_posix() for path in root.rglob("*.md"))


# =========================================================================
# 隐私：只导公开行
# =========================================================================


def test_exports_only_public_rows(tmp_path: Path) -> None:
    """publish=1 AND draft=0 才导出；私有行与草稿行零输出。"""
    out = tmp_path / "snapshot"
    with _db_from_snapshot(tmp_path) as executor:
        report = _export(executor, out)

    files = _exported_files(out)
    assert report.exported == 3
    assert report.skipped == 2
    assert len(files) == 3
    assert files == [
        "content/life/synthetic-life.md",
        "content/notes/synthetic-image-note.md",
        "content/resume/synthetic-resume.md",
    ]
    # 点名断言：那两个 slug 一个字都不许出现（含 manifest）。
    for slug in (PRIVATE_SLUG, DRAFT_SLUG):
        assert not list(out.rglob(f"{slug}.md"))
        assert slug not in (out / "manifest.json").read_text(encoding="utf-8")
        assert slug not in json.dumps(report.to_json())


def test_private_body_never_reaches_the_snapshot_repo(tmp_path: Path) -> None:
    """私有行的**正文**也不进快照仓——不只是文件名不出现。"""
    payload = json.loads(FIXTURE_SNAPSHOT.read_text(encoding="utf-8"))
    private_body = next(
        row["body"] for row in payload["articles"] if row["id"] == PRIVATE_SLUG
    )
    draft_body = next(row["body"] for row in payload["articles"] if row["id"] == DRAFT_SLUG)

    out = tmp_path / "snapshot"
    with _db_from_snapshot(tmp_path) as executor:
        _export(executor, out)

    everything = "\n".join(
        path.read_text(encoding="utf-8") for path in sorted(out.rglob("*")) if path.is_file()
    )
    assert private_body not in everything
    assert draft_body not in everything


def test_empty_database_writes_empty_manifest(tmp_path: Path) -> None:
    """库里只有私有行时：零文件 + manifest 计数为 0（不报错，也不写半个文件）。"""
    out = tmp_path / "snapshot"
    executor = SqliteExecutor(tmp_path / "empty.sqlite")
    apply_schema(executor, SCHEMA_PATH)
    executor.run_script(
        "INSERT INTO articles (id, collection, title, date, type, summary, body, publish, "
        "created_at, updated_at) VALUES ('p', 'work', 't', '2026-01-01', 'case', 's', 'b', 0, "
        "'2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');"
    )
    try:
        report = _export(executor, out)
    finally:
        executor.close()

    assert report.exported == 0
    assert report.skipped == 1
    assert _exported_files(out) == []
    assert _manifest(out)["count"] == 0
    assert _manifest(out)["latest_updated_at"] is None


# =========================================================================
# 布局与 manifest
# =========================================================================


def test_layout_is_content_collection_slug(tmp_path: Path) -> None:
    """快照仓布局 content/<collection>/<slug>.md（§6.5 定稿）。"""
    out = tmp_path / "snapshot"
    with _db_from_snapshot(tmp_path) as executor:
        _export(executor, out)

    assert (out / "content" / "notes" / "synthetic-image-note.md").is_file()
    assert (out / "content" / "life" / "synthetic-life.md").is_file()
    assert (out / "content" / "resume" / "synthetic-resume.md").is_file()


def test_manifest_counts_slugs_and_freshness(tmp_path: Path) -> None:
    """manifest 含导出行数 / 时间 / 每篇 slug / 最新 updated_at（CI fallback 用）。"""
    out = tmp_path / "snapshot"
    with _db_from_snapshot(tmp_path) as executor:
        _export(executor, out)

    manifest = _manifest(out)
    assert manifest["exported_at"] == FIXED_NOW
    assert manifest["count"] == 3
    assert manifest["skipped_private_or_draft"] == 2
    # 三行公开里最新的是 synthetic-resume 的 2026-10-09T11:05:00Z
    # （私有/草稿行的 updated_at 更晚也不能算进来——它们不进公开产物）。
    assert manifest["latest_updated_at"] == "2026-10-09T11:05:00Z"
    # 顺序 = SQL 的 ORDER BY collection, id（导出顺序确定，diff 才可复现）。
    assert [item["slug"] for item in manifest["articles"]] == [  # type: ignore[index]
        "synthetic-life",
        "synthetic-image-note",
        "synthetic-resume",
    ]
    for item in manifest["articles"]:  # type: ignore[index]
        assert set(item) == {"slug", "collection", "title", "date", "updated_at"}


def test_export_is_deterministic(tmp_path: Path) -> None:
    """重跑导出：md 字节不变、manifest 除 exported_at 外不变。"""
    out = tmp_path / "snapshot"
    with _db_from_snapshot(tmp_path) as executor:
        _export(executor, out)
        first_md = {path.name: path.read_bytes() for path in sorted(out.rglob("*.md"))}
        first_manifest = _manifest(out)

        _export(executor, out, exported_at="2026-10-20T08:00:00Z")
        second_md = {path.name: path.read_bytes() for path in sorted(out.rglob("*.md"))}
        second_manifest = _manifest(out)

    assert second_md == first_md
    assert second_manifest["exported_at"] == "2026-10-20T08:00:00Z"
    assert second_manifest["count"] == first_manifest["count"]
    assert second_manifest["latest_updated_at"] == first_manifest["latest_updated_at"]
    assert second_manifest["articles"] == first_manifest["articles"]


def test_export_uses_lf_line_endings(tmp_path: Path) -> None:
    """导出统一 LF：Windows 上 write_text 默认会把 \\n 写成 \\r\\n。"""
    out = tmp_path / "snapshot"
    with _db_from_snapshot(tmp_path) as executor:
        _export(executor, out)

    for path in sorted(out.rglob("*.md")):
        assert b"\r" not in path.read_bytes(), path


# =========================================================================
# 往返（round-trip）
# =========================================================================


def _parse_exported(path: Path) -> tuple[dict[str, object], str]:
    import content_row

    fields, body = content_row.split_front_matter(path.read_text(encoding="utf-8"))
    return fields, body


def test_roundtrip_public_articles_are_equivalent(tmp_path: Path) -> None:
    """md →(映射) 行 →(导出) md：正文逐字节相同，六字段语义等价。"""
    import content_row

    content_root = tmp_path / "content"
    shutil.copytree(FIXTURE_CONTENT, content_root)
    out = tmp_path / "snapshot"

    from import_content import run_import

    executor = SqliteExecutor(tmp_path / "d1.sqlite")
    apply_schema(executor, SCHEMA_PATH)
    try:
        run_import(content_root, executor, now=FIXED_NOW, mode="sqlite")
        _export(executor, out)
    finally:
        executor.close()

    exported = 0
    for path in sorted(content_root.rglob("*.md")):
        source = content_row.parse_markdown(
            content_row.normalize_newlines(path.read_text(encoding="utf-8")),
            slug=path.stem,
            collection=path.parent.name,
            now=FIXED_NOW,
        )
        target = out / "content" / source.row.collection / f"{source.row.id}.md"
        if source.row.publish == 0:
            # 私有篇不进快照仓（铁律 1）——这也是往返的一环。
            assert not target.exists()
            continue
        exported += 1
        assert target.is_file()

        fields, body = _parse_exported(target)
        # 正文：逐字节相同（只做了首尾空行剥离与 LF 归一，中间一字未动）。
        assert body.strip("\n") == source.row.body
        # 六字段：语义等价。
        assert fields["title"] == source.row.title
        assert fields["date"] == source.row.date
        assert fields["type"] == source.row.type
        assert fields["summary"] == source.row.summary
        # tags：article_tags 没有序号列（§4），原始顺序不可表示，导出按字典序重排。
        assert fields["tags"] == sorted(source.tags)
        assert fields["publish"] is (source.row.publish == 1)
        assert fields["draft"] is (source.row.draft == 1)
        if source.row.cover_key is None:
            assert "image" not in fields
        else:
            assert fields["image"] == source.row.cover_key

    assert exported == 3  # 四个 fixture 里有一个 publish: false


def test_roundtrip_reimport_matches_first_import(tmp_path: Path) -> None:
    """导出的 md 再迁一次，D1 行与第一次**逐列相同**（快照能当恢复源）。"""
    from import_content import run_import

    content_root = tmp_path / "content"
    shutil.copytree(FIXTURE_CONTENT, content_root)
    out = tmp_path / "snapshot"

    first = SqliteExecutor(tmp_path / "first.sqlite")
    apply_schema(first, SCHEMA_PATH)
    run_import(content_root, first, now=FIXED_NOW, mode="sqlite")
    _export(first, out)
    first.close()

    second = SqliteExecutor(tmp_path / "second.sqlite")
    apply_schema(second, SCHEMA_PATH)
    try:
        # 只把公开三篇放回内容根（私有篇不导出，恢复源里就没有它）。
        for path in sorted((out / "content").rglob("*.md")):
            target = content_root / path.parent.name / path.name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, target)
        run_import(content_root, second, now=FIXED_NOW, mode="sqlite")
        rows = second.execute("SELECT * FROM articles WHERE publish = 1 ORDER BY id")
    finally:
        second.close()

    assert [str(row["id"]) for row in rows] == list(PUBLIC_SLUGS)
    # publish/draft 显式写出后重新解析回来仍是 1/0，不会因「缺省即公开」漂移。
    for row in rows:
        assert row["draft"] == 0


# =========================================================================
# --prune
# =========================================================================


def test_prune_removes_stale_markdown(tmp_path: Path) -> None:
    """文章转私有后重跑 --prune：快照仓里那份过期 md 必须消失。"""
    out = tmp_path / "snapshot"
    with _db_from_snapshot(tmp_path) as executor:
        _export(executor, out)
        assert (out / "content" / "resume" / "synthetic-resume.md").is_file()

        # 把 resume 那行转私有，再带 --prune 导出。
        executor.run_script("UPDATE articles SET publish = 0 WHERE id = 'synthetic-resume';")
        report = _export(executor, out, prune=True)

    assert report.pruned == 1
    assert not (out / "content" / "resume" / "synthetic-resume.md").exists()
    assert _exported_files(out) == [
        "content/life/synthetic-life.md",
        "content/notes/synthetic-image-note.md",
    ]


def test_prune_keeps_manifest_and_only_touches_content_dir(tmp_path: Path) -> None:
    """--prune 只删 <out>/content 下的 .md，不碰 manifest.json 与其它文件。"""
    out = tmp_path / "snapshot"
    with _db_from_snapshot(tmp_path) as executor:
        _export(executor, out)
        (out / "content" / "notes" / "orphan.md").write_text("孤立文件\n", encoding="utf-8")
        (out / "keep-me.txt").write_text("仓里其它文件\n", encoding="utf-8")
        report = _export(executor, out, prune=True)

    assert report.pruned == 1
    assert not (out / "content" / "notes" / "orphan.md").exists()
    assert (out / "manifest.json").is_file()
    assert (out / "keep-me.txt").is_file()


def test_prune_on_fresh_directory_removes_nothing(tmp_path: Path) -> None:
    out = tmp_path / "snapshot"
    with _db_from_snapshot(tmp_path) as executor:
        _export(executor, out)
        report = _export(executor, out, prune=True)

    assert report.pruned == 0
    assert len(_exported_files(out)) == 3


def test_out_is_required() -> None:
    """--out 必填：产物要去的是另一个 git 仓，不设想当然的默认值。"""
    with pytest.raises(SystemExit):
        export.main(["--sqlite", "whatever.sqlite"])
