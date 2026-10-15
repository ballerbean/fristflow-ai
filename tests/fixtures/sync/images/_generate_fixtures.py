"""生成同步链路图片合成 fixture（测试辅助脚本，不参与运行链路）。

安全铁律 4：产出全部为合成数据，不含任何真实照片、真实坐标、真实文件名。
GPS 有理数一律填 0/1 的假值；容器其余字节为占位填充。

与 tools/admin/server/fixtures.admin.ts 的关系：
    两处构造同一套「TIFF + 三种容器」合成字节，故 Python 侧与 TS 侧的
    剥离逻辑可用同一形态的夹具分别验证——算法一致性由单测断言间接保证。

运行：C:/Python/Python313/python.exe tests/fixtures/sync/images/_generate_fixtures.py
产出目录：tests/fixtures/sync/images/
"""

from __future__ import annotations

import struct
import zlib
from pathlib import Path

_OUT_DIR = Path(__file__).resolve().parent

PNG_SIGNATURE = bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
TIFF_MAGIC = 42
TAG_GPS_IFD_POINTER = 0x8825


def put_u16(value: int, little_endian: bool) -> bytes:
    return struct.pack("<H" if little_endian else ">H", value)


def put_u32(value: int, little_endian: bool) -> bytes:
    return struct.pack("<I" if little_endian else ">I", value)


def crc32_of(payload: bytes) -> int:
    return zlib.crc32(payload) & 0xFFFFFFFF


# --------------------------------------------------------------- 容器构造


def png_file() -> bytes:
    """结构完整的无 EXIF PNG（IHDR + IEND）。

    PNG 块长与 CRC 均为大端（PNG 规范，与 TIFF 内部字节序无关）。
    """
    ihdr = struct.pack(">IIBBBBB", 64, 64, 8, 6, 0, 0, 0)
    chunk = struct.pack(">I", 13) + b"IHDR" + ihdr
    return PNG_SIGNATURE + chunk + struct.pack(">I", crc32_of(chunk[4:])) + IEND


IEND = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", 0xAE426082)


def jpeg_header() -> bytes:
    """JPEG 头部：SOI + APP0(JFIF)。"""
    payload = bytes(
        [0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]
    )
    return bytes([0xFF, 0xD8]) + bytes([0xFF, 0xE0, 0x00, 0x10]) + payload


def webp_file() -> bytes:
    """结构完整的无 EXIF WEBP（RIFF + VP8L）。"""
    vp8l_data = bytes([0x2F]) * 16
    chunk = b"VP8L" + struct.pack("<I", len(vp8l_data)) + vp8l_data
    return b"RIFF" + struct.pack("<I", 4 + len(chunk)) + b"WEBP" + chunk


def tiff_with_gps(little_endian: bool) -> bytes:
    """含 GPS IFD 的合成 TIFF（II/MM 两种字节序）。"""
    byte_order = b"II" if little_endian else b"MM"

    # GPS 有理数：0/1 假值，不含任何真实坐标。
    rational = put_u32(0, little_endian) + put_u32(1, little_endian)
    rational_bytes = rational * 3  # GPSLatitude 是 3 个 RATIONAL

    # GPS IFD 条目：内联值 + 一个外部值（RATIONAL 走偏移）。
    gps_entries = [
        # GPSVersionID：4 个 BYTE，正好内联在值字段里。
        (0x0000, 1, 4, bytes([0x02, 0x03, 0x00, 0x00])),
        # GPSLatitudeRef：ASCII，2 字节内联。
        (0x0001, 2, 2, b"N\x00"),
        # GPSLatitude：RATIONAL ×3，值 >4 字节，需外部数据。
        (0x0002, 5, 3, None),
    ]

    ifd0_offset = 8
    gps_ifd_offset = ifd0_offset + 2 + 12 + 4
    gps_external_offset = gps_ifd_offset + 2 + len(gps_entries) * 12 + 4

    parts = [put_u16(len(gps_entries), little_endian)]
    for tag, field_type, count, inline in gps_entries:
        entry = put_u16(tag, little_endian) + put_u16(field_type, little_endian)
        entry += put_u32(count, little_endian)
        if inline is not None:
            # 值字段固定 4 字节：内联值短于 4 字节时补零（TIFF 规范）。
            entry += inline.ljust(4, b"\x00")
        else:
            entry += put_u32(gps_external_offset, little_endian)
        parts.append(entry)
    parts.append(put_u32(0, little_endian))  # next IFD = 0
    parts.append(rational_bytes)

    head = byte_order + put_u16(TIFF_MAGIC, little_endian) + put_u32(ifd0_offset, little_endian)
    ifd0 = (
        put_u16(1, little_endian)
        + put_u16(TAG_GPS_IFD_POINTER, little_endian)
        + put_u16(4, little_endian)  # LONG
        + put_u32(1, little_endian)
        + put_u32(gps_ifd_offset, little_endian)
        + put_u32(0, little_endian)  # next IFD = 0
    )
    return head + ifd0 + b"".join(parts)


def jpeg_with_gps(little_endian: bool) -> bytes:
    """把 TIFF 包成 JPEG 的 APP1-Exif 段。"""
    tiff = tiff_with_gps(little_endian)
    payload = b"Exif\x00\x00" + tiff
    segment = bytes([0xFF, 0xE1]) + struct.pack(">H", len(payload) + 2) + payload
    return jpeg_header() + segment + bytes([0xFF, 0xD9])


def png_with_gps(little_endian: bool) -> bytes:
    """把 TIFF 包成 PNG 的 eXIf 块（CRC 正确）。

    PNG 块长与 CRC 均为大端（与 TIFF 内部字节序无关）。
    """
    tiff = tiff_with_gps(little_endian)
    chunk = struct.pack(">I", len(tiff)) + b"eXIf" + tiff
    return PNG_SIGNATURE + chunk + struct.pack(">I", crc32_of(chunk[4:])) + IEND


def webp_with_gps(little_endian: bool) -> bytes:
    """把 TIFF 包成 WEBP 的 EXIF 块。"""
    tiff = tiff_with_gps(little_endian)
    chunk = b"EXIF" + struct.pack("<I", len(tiff)) + tiff
    return b"RIFF" + struct.pack("<I", 4 + len(chunk)) + b"WEBP" + chunk


# --------------------------------------------------------------- 装载合成正文


def synthetic_body_marker(name: str) -> bytes:
    """图片数据区占位：只放合成标记与容器名，绝不放任何真实内容。"""
    return f"SYNTHETIC-IMAGE-FIXTURE:{name}".encode("utf-8") + bytes(64)


def padded_png() -> bytes:
    """够大的无 EXIF PNG（模拟常见真实大小）。"""
    return png_file() + bytes(512)


# --------------------------------------------------------------- 落盘

FIXTURES: dict[str, bytes] = {
    # ---- 含 GPS 定位元数据（剥离必须命中）----
    "gps-photo.jpg": jpeg_with_gps(True),
    "gps-photo-be.jpg": jpeg_with_gps(False),
    "gps-image.png": png_with_gps(True),
    "gps-image-be.png": png_with_gps(False),
    "gps-image.webp": webp_with_gps(True),
    # ---- 无 GPS（剥离应为 no-op，字节不得变）----
    "clean-photo.jpg": jpeg_header(),
    "clean-image.png": padded_png(),
    "clean-image.webp": webp_file(),
    # ---- 正文配图（合成图样，用于同步链路图片收集断言）----
    "inline-diagram.png": png_file() + synthetic_body_marker("inline-diagram"),
}


def main() -> None:
    _OUT_DIR.mkdir(parents=True, exist_ok=True)
    for name, payload in FIXTURES.items():
        (_OUT_DIR / name).write_bytes(payload)
    print(f"已生成 {len(FIXTURES)} 个合成图片 fixture → {_OUT_DIR}")


if __name__ == "__main__":
    main()
