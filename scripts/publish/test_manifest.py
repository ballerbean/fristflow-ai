"""发布清单加载器测试。

一律使用合成数据，禁止写入任何真实工作/主库内容（安全铁律 4）。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

# 让测试能直接 import 同目录下的 manifest 模块
sys.path.insert(0, str(Path(__file__).parent))

from manifest import (  # noqa: E402
    ALLOWED_TYPES,
    ManifestError,
    ManifestItem,
    load_manifest,
)

REPO_ROOT = Path(__file__).resolve().parents[2]


def _write(path: Path, payload: object) -> Path:
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return path


def _item(**overrides: object) -> dict:
    """构造一条合法条目，按需覆盖字段（合成数据）。"""
    base = {
        "source": "示例目录/合成笔记.md",
        "route": "/notes/sample/",
        "type": "note",
        "reviewed": True,
    }
    base.update(overrides)
    return base


def test_合法清单可加载(tmp_path: Path) -> None:
    path = _write(
        tmp_path / "publish-manifest.json",
        {"items": [_item(), _item(source="示例目录/合成案例.md", route="/work/case/", type="case")]},
    )

    items = load_manifest(path)

    assert len(items) == 2
    assert all(isinstance(it, ManifestItem) for it in items)
    assert items[0] == ManifestItem(
        source="示例目录/合成笔记.md",
        route="/notes/sample/",
        type="note",
        reviewed=True,
    )


def test_仓库示例清单可加载且含未审核条目() -> None:
    """仓库根 publish-manifest.json：2 条 note(reviewed) + 1 条 case(未审核)。"""
    items = load_manifest(REPO_ROOT / "publish-manifest.json")

    assert len(items) == 3
    assert sum(1 for it in items if it.type == "note" and it.reviewed) == 2
    unpublished = [it for it in items if not it.reviewed]
    assert len(unpublished) == 1
    assert unpublished[0].type == "case"


def test_缺字段报错并指出条目序号(tmp_path: Path) -> None:
    bad = _item()
    del bad["route"]
    path = _write(tmp_path / "m.json", {"items": [_item(), bad]})

    with pytest.raises(ManifestError) as exc:
        load_manifest(path)

    assert "第 2 条" in str(exc.value)
    assert "route" in str(exc.value)


def test_非法type报错(tmp_path: Path) -> None:
    path = _write(tmp_path / "m.json", {"items": [_item(type="secret")]})

    with pytest.raises(ManifestError) as exc:
        load_manifest(path)

    assert "type" in str(exc.value)
    assert "第 1 条" in str(exc.value)


def test_空清单报错(tmp_path: Path) -> None:
    path = _write(tmp_path / "m.json", {"items": []})

    with pytest.raises(ManifestError):
        load_manifest(path)


def test_缺少items字段报错(tmp_path: Path) -> None:
    path = _write(tmp_path / "m.json", {"version": 1})

    with pytest.raises(ManifestError):
        load_manifest(path)


def test_route不以斜杠开头报错(tmp_path: Path) -> None:
    path = _write(tmp_path / "m.json", {"items": [_item(route="notes/sample/")]})

    with pytest.raises(ManifestError) as exc:
        load_manifest(path)

    assert "route" in str(exc.value)


def test_source为空报错(tmp_path: Path) -> None:
    path = _write(tmp_path / "m.json", {"items": [_item(source="   ")]})

    with pytest.raises(ManifestError) as exc:
        load_manifest(path)

    assert "source" in str(exc.value)


def test_reviewed必须是布尔值(tmp_path: Path) -> None:
    path = _write(tmp_path / "m.json", {"items": [_item(reviewed="true")]})

    with pytest.raises(ManifestError) as exc:
        load_manifest(path)

    assert "reviewed" in str(exc.value)


def test_顶层非对象报错(tmp_path: Path) -> None:
    path = _write(tmp_path / "m.json", [1, 2, 3])

    with pytest.raises(ManifestError):
        load_manifest(path)


def test_非法json报错(tmp_path: Path) -> None:
    path = tmp_path / "m.json"
    path.write_text("{ 这不是合法 JSON", encoding="utf-8")

    with pytest.raises(ManifestError):
        load_manifest(path)


def test_文件不存在报错(tmp_path: Path) -> None:
    with pytest.raises(ManifestError):
        load_manifest(tmp_path / "不存在.json")


def test_允许的type集合与设计文档一致() -> None:
    assert ALLOWED_TYPES == {"note", "case", "life", "resume"}
