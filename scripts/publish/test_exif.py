"""exif.py 单测 + sync.py 图片管线集成测试（E13）。

安全铁律（AGENTS.md 第 4 条）：夹具全为**合成字节**——由
`tests/fixtures/sync/images/_generate_fixtures.py` 程序化生成，不含任何真实
拍摄数据、真实 GPS 坐标或真实设备信息。生成脚本本身也是交付物，便于审计
「这些字节确实是造的」。

断言对象：剥离后的字节与落盘产物，不是主库（隐私风险发生在站点仓库侧）。

跑法：
    C:/Python/Python313/python.exe -m pytest scripts/publish/test_exif.py -v
"""

from __future__ import annotations

import json
import struct
import sys
import zlib
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))

from exif import SUPPORTED_EXTENSIONS, ExifError, ExifReport, strip_gps  # noqa: E402
from sync import SyncError, run_sync  # noqa: E402

# 夹具位于仓库 tests/fixtures/sync/images/（与 admin 的 tests/fixtures/admin/ 对称）。
# 这里从 __file__ 向上走三级到仓库根：scripts/publish/test_exif.py -> 仓库根。
_REPO_ROOT = Path(__file__).resolve().parents[2]
FIXTURES = _REPO_ROOT / "tests" / "fixtures" / "sync" / "images"

# 带 GPS 的合成夹具（大小端序各一份，覆盖 TIFF 两种字节序）。
GPS_FIXTURES = [
    "gps-photo.jpg",
    "gps-photo-be.jpg",
    "gps-image.png",
    "gps-image-be.png",
    "gps-image.webp",
]
# 干净（无 EXIF / 无 GPS）合成夹具。
CLEAN_FIXTURES = [
    "clean-photo.jpg",
    "clean-image.png",
    "clean-image.webp",
    "inline-diagram.png",
]


# =========================================================================
# exif.strip_gps：字节级行为
# =========================================================================


@pytest.mark.parametrize("name", GPS_FIXTURES)
def test_gps_fixture_is_stripped(name: str) -> None:
    """带 GPS 的夹具：had_gps=True，且标签/IFD 计数 > 0。"""
    raw = (FIXTURES / name).read_bytes()
    stripped, report = strip_gps(raw, Path(name).suffix)
    assert report.had_gps is True
    assert report.gps_tags_removed > 0
    assert report.gps_ifds_removed > 0


@pytest.mark.parametrize("name", GPS_FIXTURES)
def test_strip_is_idempotent(name: str) -> None:
    """剥完再剥必须报「无 GPS」——证明清零是彻底的，不是 merely 隐藏。"""
    raw = (FIXTURES / name).read_bytes()
    once, _ = strip_gps(raw, Path(name).suffix)
    twice, report = strip_gps(once, Path(name).suffix)
    assert report.had_gps is False
    assert twice == once


@pytest.mark.parametrize("name", CLEAN_FIXTURES)
def test_clean_fixture_reports_no_gps(name: str) -> None:
    """干净图：had_gps=False，且字节原样返回（不无谓改写）。"""
    raw = (FIXTURES / name).read_bytes()
    stripped, report = strip_gps(raw, Path(name).suffix)
    assert report.had_gps is False
    assert report.gps_tags_removed == 0
    assert stripped == raw


@pytest.mark.parametrize("name", ["gps-image.png", "gps-image-be.png"])
def test_png_crc_stays_valid_after_strip(name: str) -> None:
    """PNG eXIf 块被清零后，整文件所有块 CRC 必须仍有效。

    CRC 不重算会产出「结构损坏的 PNG」——浏览器拒载，等于悄悄丢图；
    而丢图比报错更难发现。这条锁住 _rewrite_png_chunk_crc。
    """
    raw = (FIXTURES / name).read_bytes()
    stripped, _ = strip_gps(raw, ".png")
    assert stripped[:8] == b"\x89PNG\r\n\x1a\n"

    offset = 8
    checked = 0
    while offset < len(stripped):
        length = struct.unpack(">I", stripped[offset : offset + 4])[0]
        chunk_type = stripped[offset + 4 : offset + 8]
        data = stripped[offset + 8 : offset + 8 + length]
        crc = struct.unpack(">I", stripped[offset + 8 + length : offset + 12 + length])[0]
        assert zlib.crc32(chunk_type + data) & 0xFFFFFFFF == crc, (
            f"{name} 的 {chunk_type!r} 块 CRC 失效"
        )
        checked += 1
        offset += 12 + length
    assert checked > 0


@pytest.mark.parametrize("name", GPS_FIXTURES)
def test_stripped_output_is_reparsable(name: str) -> None:
    """剥后字节必须仍能被 strip_gps 重新解析（结构完整性的最小证明）。"""
    raw = (FIXTURES / name).read_bytes()
    once, _ = strip_gps(raw, Path(name).suffix)
    # 不抛 ExifError 即通过
    strip_gps(once, Path(name).suffix)


def test_unsupported_extension_is_rejected() -> None:
    """未知格式必须拒绝，不得静默放行。

    放行 = 未经证明无 GPS 的字节进入站点仓库，是不可撤回的隐私风险。
    """
    with pytest.raises(ExifError):
        strip_gps(b"not-an-image", ".gif")


def test_supported_extensions_cover_three_formats() -> None:
    """交付范围锁定 jpg/png/webp 三种（与 admin 的 TS 实现对齐）。"""
    assert SUPPORTED_EXTENSIONS == frozenset({"jpg", "png", "webp"})


def test_report_is_audit_shaped() -> None:
    """报告只含计数与布尔，可安全写进同步报告（不含图片内容）。"""
    report = ExifReport(had_gps=True, gps_tags_removed=3, gps_ifds_removed=1)
    assert report.to_dict() == {
        "had_gps": True,
        "gps_tags_removed": 3,
        "gps_ifds_removed": 1,
    }


def test_input_bytes_are_not_mutated() -> None:
    """入参字节不得被就地修改（调用方可能还持有原图引用）。"""
    raw = (FIXTURES / "gps-photo.jpg").read_bytes()
    snapshot = bytes(raw)
    strip_gps(raw, ".jpg")
    assert raw == snapshot


# =========================================================================
# sync.run_sync：图片管线集成
# =========================================================================


def _write_manifest(path: Path, entries: list[dict]) -> Path:
    # 清单顶层键是 items（manifest.py 强校验），不是 entries。
    payload = {"items": entries}
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return path


def _manifest_item(source: str, route: str, reviewed: bool = True) -> dict:
    return {
        "source": source,
        "route": route,
        "type": "note",
        "reviewed": reviewed,
    }


def _seed_source(root: Path, name: str, body: str) -> Path:
    target = root / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(body, encoding="utf-8")
    return target


PUBLIC_NOTE = """---
title: 合成公开笔记
date: 2026-01-15
type: note
summary: 合成摘要
tags: [合成]
---

正文引用一张合成图片：

![[gps-photo.jpg]]
"""

PRIVATE_NOTE = """---
title: 合成私有笔记
date: 2026-01-16
type: note
summary: 合成摘要
tags: [合成]
publish: false
---

私有正文也引用一张合成图片（绝不该被拷贝）：

![[gps-image.png]]
"""

MISSING_IMAGE_NOTE = """---
title: 合成缺图笔记
date: 2026-01-17
type: note
summary: 合成摘要
tags: [合成]
---

引用一张不存在的图片：

![[未收集图.png]]
"""


def _prepare_vault(tmp_path: Path) -> Path:
    """搭一个合成 vault：两篇公开/私有笔记 + 三张真实夹具图片。"""
    vault = tmp_path / "vault"
    _seed_source(vault, "10_Skill/公开笔记.md", PUBLIC_NOTE)
    _seed_source(vault, "7_项目/私有笔记.md", PRIVATE_NOTE)
    images = vault / "附件"
    images.mkdir(parents=True, exist_ok=True)
    for name in ("gps-photo.jpg", "gps-image.png", "gps-image.webp"):
        (images / name).write_bytes((FIXTURES / name).read_bytes())
    return vault


def test_sync_strips_gps_and_writes_image(tmp_path: Path) -> None:
    """公开条目引用带 GPS 的合成图 → 落盘产物无 GPS。"""
    vault = _prepare_vault(tmp_path)
    manifest = _write_manifest(
        tmp_path / "manifest.json",
        [_manifest_item("10_Skill/公开笔记.md", "/notes/public-note/")],
    )
    out = tmp_path / "staging"

    report = run_sync(manifest, vault, out)

    assert report.aborted is False
    images = list(out.rglob("*.jpg"))
    assert len(images) == 1, f"应恰好落盘一张 jpg，实际 {images}"
    produced = images[0].read_bytes()

    _, exif_report = strip_gps(produced, ".jpg")
    assert exif_report.had_gps is False, "落盘产物仍含 GPS——隐私防线失效"
    assert "images_added" in report.outputs


def test_sync_aborts_on_missing_image_and_writes_nothing(tmp_path: Path) -> None:
    """引用未收集的图片 → 同步失败（非零退出），且零写入。

    这条同时锁住 convert.py 的 error 语义与 sync 的两阶段纪律：
    失败必须发生在任何文件落盘之前。
    """
    vault = _prepare_vault(tmp_path)
    _seed_source(vault, "10_Skill/缺图笔记.md", MISSING_IMAGE_NOTE)
    manifest = _write_manifest(
        tmp_path / "manifest.json",
        [_manifest_item("10_Skill/缺图笔记.md", "/notes/missing-image-note/")],
    )
    out = tmp_path / "staging"

    with pytest.raises(SyncError) as excinfo:
        run_sync(manifest, vault, out)

    assert "未收集图" in str(excinfo.value)
    assert not out.exists() or not any(out.rglob("index.md")), "失败后不得留下文章产物"
    assert not any(out.rglob("*.png")) if out.exists() else True, "失败后不得留下图片"


def test_private_entry_image_is_never_produced(tmp_path: Path) -> None:
    """私有条目（publish:false）正文的图片 → 零字节产物。

    TM-001：私有内容不落站点仓库。图片与正文同一条防线。
    """
    vault = _prepare_vault(tmp_path)
    manifest = _write_manifest(
        tmp_path / "manifest.json",
        [
            _manifest_item("10_Skill/公开笔记.md", "/notes/public-note/"),
            # 私有条目也 reviewed:true——故意穿过清单门，验证 policy 的目录默认私有。
            _manifest_item("7_项目/私有笔记.md", "/work/private-note/", reviewed=True),
        ],
    )
    out = tmp_path / "staging"

    report = run_sync(manifest, vault, out)

    assert report.aborted is False
    produced = sorted(p.name for p in out.rglob("*") if p.is_file())
    assert "gps-image.png" not in produced, "私有条目的图片被拷贝了"
    assert "index.md" in produced, "公开条目本应正常落盘"
    # 私有条目的文章本身也不得出现。
    assert not (out / "work").exists(), "私有条目生成了详情页目录"


def test_image_path_traversal_is_rejected(tmp_path: Path) -> None:
    """图片名含 `..` → 拒绝（防把 staging 之外的字节拷进来）。"""
    vault = _prepare_vault(tmp_path)
    evil = """---
title: 合成穿越笔记
date: 2026-01-18
type: note
summary: 合成摘要
tags: [合成]
---

![[../../../../etc/passwd]]
"""
    _seed_source(vault, "10_Skill/穿越笔记.md", evil)
    manifest = _write_manifest(
        tmp_path / "manifest.json",
        [_manifest_item("10_Skill/穿越笔记.md", "/notes/evil-note/")],
    )

    with pytest.raises(SyncError):
        run_sync(manifest, vault, tmp_path / "staging")


def test_dry_run_writes_no_image(tmp_path: Path) -> None:
    """dry-run 只报告不落盘——图片与文章同一开关。"""
    vault = _prepare_vault(tmp_path)
    manifest = _write_manifest(
        tmp_path / "manifest.json",
        [_manifest_item("10_Skill/公开笔记.md", "/notes/public-note/")],
    )
    out = tmp_path / "staging"

    report = run_sync(manifest, vault, out, dry_run=True)

    assert report.aborted is False
    assert not out.exists() or not any(out.rglob("*.jpg")), "dry-run 不得写图片"
    assert report.mode == "dry-run"
