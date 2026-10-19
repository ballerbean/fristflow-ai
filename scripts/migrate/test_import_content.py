"""存量内容迁移（import_content.py）测试：字段映射、幂等、--reset 与私有条目。

设计依据：docs/后端重构-D1架构-v2.md §4、§6.5 M0 行；
          AGENTS.md 安全铁律 1/2/4。

安全铁律（AGENTS.md 第 4 条）
    fixture 全合成，**禁止写入任何真实工作内容**。本测试**绝不读取**
    C:\\Obsidian_知识库，也**绝不连接远程 D1**——合成内容在
    tests/fixtures/migrate/content/，目标库是 tmp_path 下的 SQLite 文件
    （schema 先应用 migrations/0001_init.sql）。派工单指定的
    「本地库演练用 sqlite3 直连临时文件库」就是这条路径。

断言对象
    是「D1 行」，不是主库也不是站点仓库。迁移的职责是忠实搬运，
    所以断言集中在「搬进去的东西和 md 里写的是不是一回事」。

为什么全部经 run_import() 而不是 main()
    main() 的 --content-root 默认指向仓库内真实的 src/content/，
    非 --sqlite 模式还会调 wrangler。测试一律调用 run_import() 并注入
    tmp_path 下的内容根与 SqliteExecutor，保证没有任何一条测试
    把字节写进 git 跟踪目录或连上任何真实库。
"""

from __future__ import annotations

import json
import shutil
import sqlite3
import sys
from pathlib import Path

import pytest

# 让测试能直接 import 同目录下的被测模块
sys.path.insert(0, str(Path(__file__).parent))

import content_row  # noqa: E402
import import_content  # noqa: E402
from d1_exec import SqliteExecutor, apply_schema, sql_literal  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[2]
FIXTURE_CONTENT = REPO_ROOT / "tests" / "fixtures" / "migrate" / "content"
SCHEMA_PATH = REPO_ROOT / "migrations" / "0001_init.sql"

# 固定时间戳：断言幂等时必须让「时间」不成为变量。
FIXED_NOW = "2026-10-19T12:00:00Z"
LATER_NOW = "2026-10-20T09:30:00Z"

# 四个合成 fixture 的预期映射（四集合各一，与 content/ 下一一对应）。
# (collection, title, date, type, publish, draft, cover_key)
EXPECTED = {
    "synthetic-image-note": (
        "notes",
        "合成带图笔记：封面占位标题",
        "2026-01-15",
        "note",
        1,
        0,
        "/img/synthetic-image-note/cover.png",
    ),
    "synthetic-case": ("work", "合成项目案例：私有条目占位标题", "2026-02-01", "case", 0, 0, None),
    "synthetic-life": ("life", "合成生活记录：日常占位标题", "2026-03-10", "life", 1, 0, None),
    "synthetic-resume": ("resume", "合成简历条目：占位标题", "2026-04-01", "resume", 1, 0, None),
}

TABLES = ("articles", "article_tags", "revisions", "audit", "queue_items")


# =========================================================================
# 辅助
# =========================================================================


def _db(tmp_path: Path) -> SqliteExecutor:
    """建一个应用过 schema 的临时 SQLite 库（不碰 wrangler、不联网）。"""
    executor = SqliteExecutor(tmp_path / "d1.sqlite")
    apply_schema(executor, SCHEMA_PATH)
    return executor


def _rows(executor: SqliteExecutor, sql: str) -> list[dict[str, object]]:
    return executor.execute(sql)


def _articles(executor: SqliteExecutor) -> dict[str, dict[str, object]]:
    return {str(row["id"]): row for row in _rows(executor, "SELECT * FROM articles ORDER BY id")}


def _tags(executor: SqliteExecutor, article_id: str) -> list[str]:
    sql = f"SELECT tag FROM article_tags WHERE article_id = {sql_literal(article_id)} ORDER BY tag"
    return [str(row["tag"]) for row in _rows(executor, sql)]


def _import(
    executor: SqliteExecutor,
    content_root: Path = FIXTURE_CONTENT,
    *,
    now: str = FIXED_NOW,
    reset: bool = False,
) -> import_content.ImportReport:
    return import_content.run_import(content_root, executor, reset=reset, now=now, mode="sqlite")


def _copy_fixture(tmp_path: Path) -> Path:
    """把合成 fixture 内容树复制到 tmp_path，供改写用例改动而不污染黄金标本。"""
    target = tmp_path / "content"
    shutil.copytree(FIXTURE_CONTENT, target)
    return target


def _rewrite(path: Path, old: str, new: str) -> None:
    path.write_text(
        path.read_text(encoding="utf-8").replace(old, new), encoding="utf-8", newline="\n"
    )


def _table_counts(executor: SqliteExecutor) -> dict[str, int]:
    return {
        table: int(_rows(executor, f"SELECT COUNT(*) AS n FROM {table}")[0]["n"])  # type: ignore[arg-type]
        for table in TABLES
    }


# =========================================================================
# 映射正确性
# =========================================================================


def test_maps_four_collections_to_rows(tmp_path: Path) -> None:
    """四个集合目录 → 四行；slug=文件名去扩展名、collection=目录名，六字段逐一对应。"""
    with _db(tmp_path) as executor:
        report = _import(executor)
        rows = _articles(executor)

    assert len(rows) == len(EXPECTED) == 4
    assert report.added == 4 and report.updated == 0 and report.unchanged == 0

    for slug, (collection, title, date, kind, publish, draft, cover) in EXPECTED.items():
        row = rows[slug]
        assert row["id"] == slug
        assert row["collection"] == collection
        assert row["title"] == title
        assert row["date"] == date
        assert row["type"] == kind
        assert row["publish"] == publish
        assert row["draft"] == draft
        assert row["cover_key"] == cover
        assert row["summary"]
        assert row["body"]
        assert row["created_at"] == FIXED_NOW
        assert row["updated_at"] == FIXED_NOW


def test_collection_comes_from_directory_not_from_type(tmp_path: Path) -> None:
    """collection=所在目录名，type=frontmatter——两者不是同一个来源。

    `case` 落在 work/ 目录（promote.py 的 COLLECTION_BY_TYPE 同一套非恒等映射），
    所以 work 行与 notes 行的 type 不同、collection 也不同。
    """
    with _db(tmp_path) as executor:
        _import(executor)
        rows = _articles(executor)

    assert rows["synthetic-case"]["collection"] == "work"
    assert rows["synthetic-case"]["type"] == "case"
    assert rows["synthetic-image-note"]["collection"] == "notes"
    assert rows["synthetic-image-note"]["type"] == "note"


def test_summary_and_body_come_from_the_same_file(tmp_path: Path) -> None:
    """summary 取 frontmatter、body 取正文——不做 promote 式的 H1/摘要提取。"""
    with _db(tmp_path) as executor:
        _import(executor)
        row = _articles(executor)["synthetic-image-note"]

    assert row["summary"] == (
        "合成示例条目，验证 md → D1 行 → md 的映射与 image 字段到 cover_key 列的搬运。"
    )
    # 正文剥掉首尾空行，中间空行/缩进原样保留（迁移改一个字节都是内容变更）。
    assert str(row["body"]).startswith("这是一篇**合成示例**带图笔记")
    assert str(row["body"]).endswith("正文占位内容。真实笔记由发布脚本从 Obsidian 主库同步而来。")
    assert "## 小节示例" in str(row["body"])


def test_tags_land_in_article_tags_not_in_articles(tmp_path: Path) -> None:
    """tags 是一对多关系，落在 article_tags 表，不塞回 articles 列。"""
    with _db(tmp_path) as executor:
        _import(executor)
        assert _tags(executor, "synthetic-life") == ["占位", "合成"]
        assert "tags" not in _articles(executor)["synthetic-life"]


def test_image_field_maps_to_cover_key(tmp_path: Path) -> None:
    """frontmatter 的 image → articles.cover_key；无图行为 NULL。"""
    with _db(tmp_path) as executor:
        _import(executor)
        rows = _articles(executor)

    assert rows["synthetic-image-note"]["cover_key"] == "/img/synthetic-image-note/cover.png"
    assert rows["synthetic-life"]["cover_key"] is None


def test_source_column_is_null_for_legacy_files(tmp_path: Path) -> None:
    """source 恒为 NULL：历史手迁/示例文件没有 vault 来源路径（§4 未知来源）。"""
    with _db(tmp_path) as executor:
        _import(executor)
        rows = _articles(executor)

    assert {row["source"] for row in rows.values()} == {None}


def test_private_fixture_is_migrated_with_publish_zero(tmp_path: Path) -> None:
    """publish: false 的条目**也被迁入**，只是 publish=0。

    迁移是存量搬运，不过 policy 闸——闸在 M1 的写入路径。跳过私有篇比
    多搬一篇更难发现，故照原样搬入并置 0。
    """
    with _db(tmp_path) as executor:
        report = _import(executor)
        row = _articles(executor)["synthetic-case"]

    assert row["publish"] == 0
    assert row["draft"] == 0
    assert report.private == 1
    assert report.added == 4


def test_publish_and_draft_default_when_absent(tmp_path: Path) -> None:
    """frontmatter 缺 publish/draft 时取站点 schema 默认值（true / false）。"""
    with _db(tmp_path) as executor:
        _import(executor)
        row = _articles(executor)["synthetic-resume"]

    assert row["publish"] == 1
    assert row["draft"] == 0


# =========================================================================
# 幂等
# =========================================================================


def test_rerun_produces_identical_rows(tmp_path: Path) -> None:
    """重跑一次：行数不变，且每一行**逐列相同**（含 created_at / updated_at）。

    时间戳也断言：created_at 沿用首次值，内容未变时 updated_at 也不动。
    若只断言行数，「每次重跑都把 updated_at 推到当前时间」这种伪幂等会漏过去，
    而它会让快照 manifest 的 latest_updated_at 永远显得是刚更新的。
    """
    with _db(tmp_path) as executor:
        _import(executor)
        first = _rows(executor, "SELECT * FROM articles ORDER BY id")
        first_tags = _rows(executor, "SELECT * FROM article_tags ORDER BY article_id, tag")

        report = _import(executor)
        second = _rows(executor, "SELECT * FROM articles ORDER BY id")
        second_tags = _rows(executor, "SELECT * FROM article_tags ORDER BY article_id, tag")

    assert report.added == 0 and report.updated == 0 and report.unchanged == 4
    assert second == first
    assert second_tags == first_tags


def test_reset_rerun_also_produces_identical_rows(tmp_path: Path) -> None:
    """--reset 后重跑：行内容同样一致（created_at 取当次 now，内容不变故仍相同）。"""
    with _db(tmp_path) as executor:
        _import(executor)
        first = _rows(executor, "SELECT * FROM articles ORDER BY id")
        _import(executor, reset=True)
        second = _rows(executor, "SELECT * FROM articles ORDER BY id")

    assert second == first


def test_changed_body_bumps_updated_at_but_keeps_created_at(tmp_path: Path) -> None:
    """正文改动：updated_at 推到现在，created_at 仍是首次进来的时间。"""
    content_root = _copy_fixture(tmp_path)
    _rewrite(
        content_root / "notes" / "synthetic-image-note.md",
        "正文占位内容。",
        "改写后的正文占位内容。",
    )

    with _db(tmp_path) as executor:
        _import(executor)
        before = _articles(executor)["synthetic-image-note"]
        report = _import(executor, content_root, now=LATER_NOW)
        after = _articles(executor)["synthetic-image-note"]

    assert report.updated == 1 and report.unchanged == 3
    assert after["created_at"] == before["created_at"] == FIXED_NOW
    assert after["updated_at"] == LATER_NOW
    assert before["updated_at"] == FIXED_NOW
    assert "改写后的正文占位内容。" in str(after["body"])


def test_removed_tag_is_deleted(tmp_path: Path) -> None:
    """从 md 里删掉的标签必须从 article_tags 消失（先删后插，不是 INSERT OR REPLACE）。

    只插不删会让标签页留下指向不存在内容的死标签——那既是坏体验也是
    「标签泄露」：标签本身是内容元数据。
    """
    content_root = _copy_fixture(tmp_path)
    _rewrite(
        content_root / "notes" / "synthetic-image-note.md",
        'tags: ["合成", "占位"]',
        'tags: ["合成"]',
    )

    with _db(tmp_path) as executor:
        _import(executor)
        assert _tags(executor, "synthetic-image-note") == ["占位", "合成"]
        _import(executor, content_root)
        assert _tags(executor, "synthetic-image-note") == ["合成"]


# =========================================================================
# --reset
# =========================================================================


def test_reset_clears_all_five_tables(tmp_path: Path) -> None:
    """--reset 清空 §4 全部五张表（含 M0 不写数据的三张），再导入。"""
    with _db(tmp_path) as executor:
        _import(executor)
        # 手工塞三张「M1 才会写」的表里的残留行，验证 reset 真的扫它们。
        executor.run_script(
            "INSERT INTO revisions (article_id, body, title, summary, saved_at, reason) "
            "VALUES ('x', 'b', 't', 's', '2026-01-01T00:00:00Z', 'import');"
            "INSERT INTO audit (ts, operation, outcome) "
            "VALUES ('2026-01-01T00:00:00Z', 'test', 'success');"
            "INSERT INTO queue_items (id, stage, percent, payload, created_at, updated_at) "
            "VALUES ('q1', 'pending', 0, '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');"
        )
        assert _table_counts(executor)["revisions"] == 1
        assert _table_counts(executor)["audit"] == 1
        assert _table_counts(executor)["queue_items"] == 1

        report = _import(executor, reset=True)
        counts = _table_counts(executor)

    assert report.reset is True
    assert counts == {
        "articles": 4,
        "article_tags": 8,
        "revisions": 0,
        "audit": 0,
        "queue_items": 0,
    }


def test_reset_drops_rows_absent_from_content_root(tmp_path: Path) -> None:
    """内容根里已删除的文章：不 reset 时行还在（upsert 不删），reset 时行没了。"""
    content_root = _copy_fixture(tmp_path)
    (content_root / "life" / "synthetic-life.md").unlink()

    with _db(tmp_path) as executor:
        _import(executor)
        assert len(_articles(executor)) == 4

        report = _import(executor, content_root)
        assert len(_articles(executor)) == 4  # upsert 语义：不删库里多出来的行
        assert report.added == 0 and report.unchanged == 3

        _import(executor, content_root, reset=True)
        rows = _articles(executor)

    assert "synthetic-life" not in rows
    assert len(rows) == 3


# =========================================================================
# 失败路径（响亮失败，不静默跳过）
# =========================================================================


def test_slug_collision_across_collections_is_rejected(tmp_path: Path) -> None:
    """两个集合同名文件：报错中止，不让主键静默覆盖成一行。"""
    content_root = _copy_fixture(tmp_path)
    shutil.copyfile(
        content_root / "notes" / "synthetic-image-note.md",
        content_root / "life" / "synthetic-image-note.md",
    )

    with _db(tmp_path) as executor:
        with pytest.raises(import_content.MigrationError, match="slug 撞车"):
            _import(executor, content_root)
        # 两阶段第一阶段就失败：一个字节都没写。
        assert _table_counts(executor)["articles"] == 0


def test_missing_required_field_is_rejected(tmp_path: Path) -> None:
    content_root = _copy_fixture(tmp_path)
    target = content_root / "notes" / "synthetic-image-note.md"
    _rewrite(
        target,
        'summary: "合成示例条目，验证 md → D1 行 → md 的映射与 image 字段到 cover_key 列的搬运。"',
        'summary: ""',
    )

    with _db(tmp_path) as executor:
        with pytest.raises(import_content.MigrationError, match="summary"):
            _import(executor, content_root)


def test_invalid_date_is_rejected(tmp_path: Path) -> None:
    content_root = _copy_fixture(tmp_path)
    _rewrite(
        content_root / "notes" / "synthetic-image-note.md",
        "date: 2026-01-15",
        "date: 2026/01/15",
    )

    with _db(tmp_path) as executor:
        with pytest.raises(import_content.MigrationError, match="YYYY-MM-DD"):
            _import(executor, content_root)


def test_unknown_type_is_rejected(tmp_path: Path) -> None:
    content_root = _copy_fixture(tmp_path)
    _rewrite(content_root / "notes" / "synthetic-image-note.md", "type: note", "type: memo")

    with _db(tmp_path) as executor:
        with pytest.raises(import_content.MigrationError, match="type"):
            _import(executor, content_root)


def test_empty_content_root_is_rejected(tmp_path: Path) -> None:
    (tmp_path / "content").mkdir()
    with _db(tmp_path) as executor:
        with pytest.raises(import_content.MigrationError, match="无可迁移内容"):
            _import(executor, tmp_path / "content")


def test_report_carries_no_body() -> None:
    """报告只含元数据，绝不含正文——日志不可撤回（publish 侧同一纪律）。"""
    with SqliteExecutor(":memory:") as executor:
        apply_schema(executor, SCHEMA_PATH)
        report = import_content.run_import(
            FIXTURE_CONTENT, executor, now=FIXED_NOW, mode="sqlite"
        )

    payload = report.to_json()
    assert "body" not in payload
    assert "这是一篇" not in payload
    assert json.loads(payload)["note"].startswith("source 列恒为 NULL")


# =========================================================================
# frontmatter 解析（只认 promote.py 会写出的几种形态）
# =========================================================================


def test_split_front_matter_handles_quoted_scalar_bool_and_array() -> None:
    text = (
        "---\n"
        'title: "带: 冒号与 \\" 引号的标题"\n'
        "date: 2026-01-15\n"
        "type: note\n"
        'summary: "摘要"\n'
        'tags: ["a", "b"]\n'
        "publish: false\n"
        "draft: true\n"
        "---\n"
        "\n"
        "正文第一行。\n"
    )
    fields, body = content_row.split_front_matter(text)

    assert fields["title"] == '带: 冒号与 " 引号的标题'
    assert fields["date"] == "2026-01-15"
    assert fields["type"] == "note"
    assert fields["tags"] == ["a", "b"]
    assert fields["publish"] is False
    assert fields["draft"] is True
    assert body == "\n正文第一行。\n"


def test_split_front_matter_accepts_single_quotes_and_empty_array() -> None:
    fields, _body = content_row.split_front_matter(
        "---\ntitle: '单引号标题'\ntags: []\n---\n正文\n"
    )
    assert fields["title"] == "单引号标题"
    assert fields["tags"] == []


def test_split_front_matter_without_block_returns_whole_text() -> None:
    fields, body = content_row.split_front_matter("没有 front matter 的正文\n")
    assert fields == {}
    assert body == "没有 front matter 的正文\n"


def test_split_front_matter_unclosed_block_is_rejected() -> None:
    with pytest.raises(content_row.ContentError, match="未闭合"):
        content_row.split_front_matter("---\ntitle: 'x'\n正文\n")


def test_normalize_newlines_collapses_crlf_and_cr() -> None:
    assert content_row.normalize_newlines("a\r\nb\rc\n") == "a\nb\nc\n"


def test_sql_literal_escapes_quotes_and_rejects_nul() -> None:
    assert sql_literal(None) == "NULL"
    assert sql_literal(True) == "1"
    assert sql_literal(False) == "0"
    assert sql_literal(7) == "7"
    assert sql_literal("O'Brien") == "'O''Brien'"
    with pytest.raises(Exception, match="NUL"):
        sql_literal("bad\x00value")


def test_schema_creates_all_five_tables(tmp_path: Path) -> None:
    """0001_init.sql 落地后五张表都在（M1 依赖本卡 schema 定稿）。"""
    with _db(tmp_path) as executor:
        names = {
            str(row["name"])
            for row in _rows(executor, "SELECT name FROM sqlite_master WHERE type = 'table'")
        }
    assert set(TABLES) <= names


def test_schema_is_idempotent(tmp_path: Path) -> None:
    """IF NOT EXISTS 让重复应用 schema 不报错（本地演练过再上生产的必经路径）。"""
    with _db(tmp_path) as executor:
        apply_schema(executor, SCHEMA_PATH)
        apply_schema(executor, SCHEMA_PATH)
        counts = _table_counts(executor)
    assert counts == {table: 0 for table in TABLES}


def test_fixture_root_is_not_the_real_content_root() -> None:
    """保险丝：测试用的内容根是 fixture，不是仓库里的 src/content。

    这条断言防的是「有人把 FIXTURE_CONTENT 改成 src/content」——那会让测试
    依赖仓库内容，一次手改就能让全绿变红，且失败原因与迁移逻辑无关。
    """
    assert FIXTURE_CONTENT != REPO_ROOT / "src" / "content"
    assert FIXTURE_CONTENT.is_dir()
    assert not (FIXTURE_CONTENT / "README.md").exists()


def test_local_rehearsal_uses_stdlib_sqlite3(tmp_path: Path) -> None:
    """本地库演练确实是标准库 sqlite3 直连（无 wrangler、无网络）。"""
    conn = sqlite3.connect(tmp_path / "direct.sqlite")
    try:
        conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
        conn.execute(
            "INSERT INTO articles (id, collection, title, date, type, summary, body, "
            "created_at, updated_at) VALUES "
            "('a', 'notes', 't', '2026-01-01', 'note', 's', 'b', 'c', 'u')"
        )
        conn.commit()
        assert conn.execute("SELECT COUNT(*) FROM articles").fetchone()[0] == 1
    finally:
        conn.close()
