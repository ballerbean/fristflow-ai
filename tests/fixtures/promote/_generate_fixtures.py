"""生成 promote 链路合成 fixture（测试辅助脚本，不参与运行链路）。

安全铁律 4：产出全部为合成数据，不含任何真实照片、真实坐标、真实文件名。
GPS 有理数一律填 0/1 的假值；容器其余字节为占位填充。

字节思路复用 tests/fixtures/sync/images/_generate_fixtures.py（同一套
「TIFF + JPEG APP1」合成字节），故按路径加载它而不是复制一份——两处各写一份
就会出现「Python 侧与 Python 侧的夹具漂移」，剥离逻辑的一致性也就无从断言。

本脚本只负责把那份字节安放到 promote 的合成 vault 里（vault/images/）。
Markdown 合成文章是文本，直接以文件形式存在于 vault/ 下，便于人工审查。

运行：C:/Python/Python313/python.exe tests/fixtures/promote/_generate_fixtures.py
产出目录：tests/fixtures/promote/vault/images/
"""

from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any

# 复用同步链路图片夹具的字节构造（同一套合成 TIFF/JPEG 配方）。
_SYNC_GENERATOR_PATH = (
    Path(__file__).resolve().parents[1] / "sync" / "images" / "_generate_fixtures.py"
)

_OUT_DIR = Path(__file__).resolve().parent / "vault" / "images"


def _load_sync_generator() -> Any:
    """按路径加载同步链路的夹具生成模块（不加入 sys.path，避免命名污染）。"""
    spec = importlib.util.spec_from_file_location("sync_fixture_generator", _SYNC_GENERATOR_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"无法加载同步链路夹具生成器：{_SYNC_GENERATOR_PATH}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# 只取「含 GPS 的 JPEG」：promote 的图片断言关心的是「剥离后落盘 + image 字段」，
# 其余容器形态（png/webp、大端字节序、无 GPS 的干净图）由 sync 链路用例覆盖。
FIXTURES: dict[str, str] = {
    "gps-photo.jpg": "jpeg_with_gps",
}


def main() -> None:
    generator = _load_sync_generator()
    _OUT_DIR.mkdir(parents=True, exist_ok=True)
    for name, factory_name in FIXTURES.items():
        factory = getattr(generator, factory_name)
        (_OUT_DIR / name).write_bytes(factory(True))
    print(f"已生成 {len(FIXTURES)} 个合成图片 fixture → {_OUT_DIR}")


if __name__ == "__main__":
    main()
