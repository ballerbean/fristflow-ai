"""构建期守卫测试：dist canary 扫描（TM-014 第三道）与快照新鲜度门槛（§6.4）。

设计依据：docs/后端重构-D1架构-v2.md §3.3 TM-014、§6.4；
          AGENTS.md 安全铁律 4（fixture 全合成）。

为什么这两个脚本要有测试
    它们都是「最后一道闸」：前面所有环节都失守时，只有它们还看着最终产物。
    一道没人验证过的闸等于没有——尤其是 canary 扫描，它的失败模式是
    「永远说干净」（探针取错、目录写错、读法不对），那种绿比红危险得多。
    故 test_scan_detects_a_leaked_private_body 是本文最重要的一条：
    它**故意**把私有内容塞进一个假 dist，断言扫描必须抓到。
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))

import check_freshness  # noqa: E402
import dist_canary  # noqa: E402

FIXTURE = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "migrate" / "d1-snapshot.json"
PRIVATE_SLUG = "synthetic-private-case"
DRAFT_SLUG = "synthetic-draft-note"
PUBLIC_SLUG = "synthetic-life"


def _fixture_row(slug: str) -> dict[str, object]:
    payload = json.loads(FIXTURE.read_text(encoding="utf-8"))
    return next(row for row in payload["articles"] if row["id"] == slug)  # type: ignore[index]


# =========================================================================
# dist canary
# =========================================================================


def test_canaries_are_the_non_public_rows() -> None:
    """探针 = fixture 里的非公开行；公开行不当探针（它的内容本该在产物里）。"""
    canaries = dist_canary.private_canaries(FIXTURE)
    assert set(canaries) == {f"work/{PRIVATE_SLUG}", f"notes/{DRAFT_SLUG}"}
    for texts in canaries.values():
        assert texts  # 每条私有行都至少有 body/title/summary 之一


def test_fixture_without_private_rows_is_an_error() -> None:
    """没有探测器的 fixture 让扫描变成空转——必须显式失败，不能默认放行。"""
    empty = Path("/tmp/does-not-exist-fixture.json")
    with pytest.raises(dist_canary.CanaryError, match="fixture 不存在"):
        dist_canary.private_canaries(empty)


def test_fixture_with_only_public_rows_is_an_error(tmp_path: Path) -> None:
    public_only = tmp_path / "public-only.json"
    public_only.write_text(
        json.dumps({"articles": [_fixture_row(PUBLIC_SLUG)], "article_tags": {}}),
        encoding="utf-8",
    )
    with pytest.raises(dist_canary.CanaryError, match="没有非公开行"):
        dist_canary.private_canaries(public_only)


def test_scan_detects_a_leaked_private_body(tmp_path: Path) -> None:
    """**最重要的一条**：私有正文出现在 dist 里时必须被抓到。"""
    private = _fixture_row(PRIVATE_SLUG)
    dist = tmp_path / "dist"
    (dist / "notes").mkdir(parents=True)
    (dist / "notes" / "index.html").write_text(
        f"<html><body>{private['body']}</body></html>", encoding="utf-8"
    )

    hits = dist_canary.scan_dist(dist, dist_canary.private_canaries(FIXTURE))

    assert hits == [("notes/index.html", f"work/{PRIVATE_SLUG}")]


def test_scan_detects_html_escaped_leak(tmp_path: Path) -> None:
    """正文被 HTML 转义后也要抓到（`&` → `&amp;` 那一类）。"""
    private = _fixture_row(PRIVATE_SLUG)
    escaped_body = private["body"].replace("私有内容", "私有&amp;内容")  # type: ignore[union-attr]
    dist = tmp_path / "dist"
    dist.mkdir(parents=True)
    (dist / "page.html").write_text(f"<p>{escaped_body}</p>", encoding="utf-8")

    canaries = {f"work/{PRIVATE_SLUG}": (str(escaped_body),)}
    hits = dist_canary.scan_dist(dist, canaries)

    assert hits == [("page.html", f"work/{PRIVATE_SLUG}")]


def test_scan_reports_each_leaking_file_once(tmp_path: Path) -> None:
    """一个文件命中文中多个探针只报一次——不然日志被同一条刷屏。"""
    private = _fixture_row(PRIVATE_SLUG)
    dist = tmp_path / "dist"
    dist.mkdir(parents=True)
    (dist / "leak.html").write_text(str(private["body"]), encoding="utf-8")

    canaries = dist_canary.private_canaries(FIXTURE)
    hits = dist_canary.scan_dist(dist, canaries)

    assert len(hits) == 1


def test_clean_dist_has_no_hits(tmp_path: Path) -> None:
    """只有公开内容的 dist 必须干净（否则这道闸永远是红的，会被人们关掉）。"""
    dist = tmp_path / "dist"
    (dist / "notes").mkdir(parents=True)
    for slug in ("synthetic-life", "synthetic-image-note", "synthetic-resume"):
        row = _fixture_row(slug)
        (dist / "notes" / f"{slug}.html").write_text(str(row["body"]), encoding="utf-8")
    # 二进制文件不该让扫描崩掉，也不该被算成命中。
    (dist / "cover.png").write_bytes(b"\x89PNG\r\n\x1a\n" + bytes(range(256)))

    assert dist_canary.scan_dist(dist, dist_canary.private_canaries(FIXTURE)) == []


def test_scan_ignores_binary_files(tmp_path: Path) -> None:
    dist = tmp_path / "dist"
    dist.mkdir(parents=True)
    (dist / "blob.bin").write_bytes(bytes(range(256)) * 64)
    assert dist_canary.scan_dist(dist, dist_canary.private_canaries(FIXTURE)) == []


def test_scan_missing_dist_raises(tmp_path: Path) -> None:
    with pytest.raises(dist_canary.CanaryError, match="dist"):
        dist_canary.scan_dist(tmp_path / "nope", dist_canary.private_canaries(FIXTURE))


def test_cli_exits_nonzero_on_leak(tmp_path: Path, capsys) -> None:
    private = _fixture_row(PRIVATE_SLUG)
    dist = tmp_path / "dist"
    dist.mkdir(parents=True)
    (dist / "index.html").write_text(str(private["body"]), encoding="utf-8")

    code = dist_canary.main(["--dist", str(dist), "--fixture", str(FIXTURE)])

    assert code == dist_canary.EXIT_LEAK
    captured = capsys.readouterr()
    # 报错定位到文件与条目，但不回显私有正文。
    assert "index.html" in captured.err
    assert PRIVATE_SLUG in captured.err
    assert str(private["body"])[:40] not in captured.err


def test_cli_exits_zero_on_clean_dist(tmp_path: Path, capsys) -> None:
    dist = tmp_path / "dist"
    dist.mkdir(parents=True)
    (dist / "index.html").write_text("<h1>干净产物</h1>", encoding="utf-8")

    code = dist_canary.main(["--dist", str(dist), "--fixture", str(FIXTURE)])

    assert code == dist_canary.EXIT_OK
    assert "零命中" in capsys.readouterr().out


def test_cli_honours_extra_canary_marker(tmp_path: Path) -> None:
    dist = tmp_path / "dist"
    dist.mkdir(parents=True)
    (dist / "index.html").write_text("<p>SYNTHETIC-PRIVATE-MARKER-7f3a</p>", encoding="utf-8")

    code = dist_canary.main(
        ["--dist", str(dist), "--fixture", str(FIXTURE), "--canary", "SYNTHETIC-PRIVATE-MARKER-7f3a"]
    )

    assert code == dist_canary.EXIT_LEAK


# =========================================================================
# 新鲜度
# =========================================================================


NOW = datetime(2026, 10, 20, 12, 0, 0, tzinfo=timezone.utc)


def _manifest(tmp_path: Path, latest: object, name: str = "manifest.json") -> Path:
    """写一份只含 latest_updated_at 的 manifest，返回其路径。"""
    path = tmp_path / name
    path.write_text(json.dumps({"latest_updated_at": latest}), encoding="utf-8")
    return path


def test_fresh_snapshot_passes(tmp_path: Path) -> None:
    path = _manifest(tmp_path, "2026-10-19T12:00:00Z")
    latest, age = check_freshness.check_freshness(
        path, max_age=timedelta(days=7), now=NOW
    )
    assert age == timedelta(days=1)
    assert latest.isoformat() == "2026-10-19T12:00:00+00:00"


def test_stale_snapshot_reports_age(tmp_path: Path) -> None:
    path = _manifest(tmp_path, "2026-09-01T12:00:00Z")
    _, age = check_freshness.check_freshness(path, max_age=timedelta(days=7), now=NOW)
    assert age > timedelta(days=7)


@pytest.mark.parametrize(
    "text,seconds",
    [
        ("7d", 7 * 86400),
        ("36h", 36 * 3600),
        ("30m", 30 * 60),
        ("1d12h", 86400 + 12 * 3600),
        ("7", 7 * 86400),
        ("7D", 7 * 86400),
    ],
)
def test_parse_duration_accepts_common_forms(text: str, seconds: int) -> None:
    assert check_freshness.parse_duration(text) == timedelta(seconds=seconds)


@pytest.mark.parametrize("text", ["", "7x", "abc", "-1d"])
def test_parse_duration_rejects_nonsense(text: str) -> None:
    with pytest.raises(check_freshness.FreshnessError):
        check_freshness.parse_duration(text)


def test_missing_latest_updated_at_is_an_error(tmp_path: Path) -> None:
    """空库没有「最近一次改动」；拿空内容发出版与拿陈旧内容发出版同类。"""
    path = _manifest(tmp_path, None)
    with pytest.raises(check_freshness.FreshnessError, match="latest_updated_at"):
        check_freshness.check_freshness(path, max_age=timedelta(days=7), now=NOW)


def test_timestamp_without_timezone_is_an_error(tmp_path: Path) -> None:
    """本地时间会让同一份 manifest 在不同时区的机器上得出不同结论。"""
    path = _manifest(tmp_path, "2026-10-01T00:00:00")
    with pytest.raises(check_freshness.FreshnessError, match="时区"):
        check_freshness.check_freshness(path, max_age=timedelta(days=7), now=NOW)


def test_missing_manifest_file_is_an_error(tmp_path: Path) -> None:
    with pytest.raises(check_freshness.FreshnessError, match="manifest 不存在"):
        check_freshness.check_freshness(
            tmp_path / "nope.json", max_age=timedelta(days=7), now=NOW
        )


def test_cli_exit_codes(tmp_path: Path, capsys) -> None:
    fresh = _manifest(tmp_path, "2026-10-19T12:00:00Z", name="fresh.json")
    assert check_freshness.main([str(fresh), "--max-age", "7d"]) == check_freshness.EXIT_OK

    stale = _manifest(tmp_path, "2026-01-01T00:00:00Z", name="stale.json")
    assert check_freshness.main([str(stale), "--max-age", "7d"]) == check_freshness.EXIT_STALE
    assert "太旧" in capsys.readouterr().err


def test_cli_rejects_unparsable_max_age(tmp_path: Path) -> None:
    path = _manifest(tmp_path, "2026-10-19T12:00:00Z", name="ok.json")
    assert check_freshness.main([str(path), "--max-age", "7x"]) == check_freshness.EXIT_STALE
