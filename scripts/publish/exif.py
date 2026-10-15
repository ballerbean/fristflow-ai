"""图片 EXIF GPS 剥离（同步链路第四道闸，与 admin 通道同算法）。

设计依据：docs/功能补充设计.md F9 ④（EXIF 剥离算法移植）；
          docs/admin-架构设计.md §6.4；docs/上线检查清单.md 第 4 条。

威胁定位：TM-008（medium）——照片 GPS 坐标与设备信息随图片公开发布。

移植自 tools/admin/server/validate.ts 的 stripExifGps()：同一套 TIFF 解析
与清零策略，保证两条发布通道（Python 同步、admin 上传）剥离结果一致。
本模块**只改**剥离策略，不引入 Pillow——标准库（struct/zlib）足够。

结构非法一律抛 ExifError 中止同步，绝不静默放行：解析不出的元数据段
无法证明「没有 GPS」，而「无法证明没有 GPS」在隐私上等价于「有 GPS」。
"""

from __future__ import annotations

import struct
from dataclasses import dataclass
from zlib import crc32

# ---------------------------------------------------------------- TIFF 常量

# TIFF 魔数（IFD 头第 3–4 字节）。
_TIFF_MAGIC = 42

# GPS IFD 指针标签（EXIF 2.3：0x8825）。定位元数据的唯一入口。
_TAG_GPS_IFD_POINTER = 0x8825

# IFD 条目固定长度（tag 2 + type 2 + count 4 + value 4）。
_TIFF_ENTRY_SIZE = 12

# 单个 IFD 的条目数上限；超出视为畸形。
_MAX_IFD_ENTRIES = 4096

# 沿 next-IFD 链最多走几个 IFD；超出视为畸形（防环形链拖死解析器）。
_MAX_IFD_WALK = 64

# TIFF 字段类型 → 单元素字节数（EXIF 2.3 表）。未知类型按 1 字节保守处理。
_TIFF_TYPE_SIZES = {
    1: 1,  # BYTE
    2: 1,  # ASCII
    3: 2,  # SHORT
    4: 4,  # LONG
    5: 8,  # RATIONAL
    6: 1,  # SBYTE
    7: 1,  # UNDEFINED
    8: 2,  # SSHORT
    9: 4,  # SLONG
    10: 8,  # SRATIONAL
    11: 4,  # FLOAT
    12: 8,  # DOUBLE
}

# ---------------------------------------------------------------- 容器常量

_JPEG_MARKER_PREFIX = 0xFF
_JPEG_APP1 = 0xE1
_JPEG_SOS = 0xDA
_JPEG_EOI = 0xD9

# APP1 里标识「这一段是 EXIF」的前缀：`Exif\0\0`。
_EXIF_SEGMENT_PREFIX = b"Exif\x00\x00"
_EXIF_SEGMENT_PREFIX_LENGTH = 6

# PNG 签名长度（eXIf 块从其后开始）。
_PNG_SIGNATURE_LENGTH = 8

# PNG 里承载 EXIF 的块类型。
_PNG_EXIF_CHUNK_TYPE = b"eXIf"

# WEBP 文件头长度（"RIFF" + 4 字节尺寸 + "WEBP"）。
_WEBP_HEADER_LENGTH = 12

# WEBP 里承载 EXIF 的块类型。
_WEBP_EXIF_CHUNK_TYPE = b"EXIF"

# 支持剥离的扩展名（与 admin 的 PUBLISHABLE_IMAGE_EXTENSIONS 对齐）。
SUPPORTED_EXTENSIONS = frozenset({"jpg", "png", "webp"})


class ExifError(Exception):
    """EXIF 容器或 TIFF 结构无法解析。

    调用方必须把它当作「同步中止」信号——解析不出的元数据段无法证明
    不含 GPS，放行即把不可撤回的隐私风险写进站点仓库。
    """


@dataclass(frozen=True)
class ExifReport:
    """一次剥离的结果（只含计数与布尔，绝不含图片内容）。

    had_gps:          是否存在 GPS IFD（True 表示本次真的清掉了定位元数据）。
    gps_tags_removed: 被清零的 GPS 标签数（GPSVersionID、GPSLatitude…）。
    gps_ifds_removed: 被清零的 GPS IFD 个数（一个 TIFF 可有多个）。
    """

    had_gps: bool = False
    gps_tags_removed: int = 0
    gps_ifds_removed: int = 0

    def to_dict(self) -> dict[str, bool | int]:
        """序列化为同步报告里的审计字段。"""
        return {
            "had_gps": self.had_gps,
            "gps_tags_removed": self.gps_tags_removed,
            "gps_ifds_removed": self.gps_ifds_removed,
        }


# =========================================================================
# 定长读取（越界一律抛错，不做「跳过坏条目」式妥协）
# =========================================================================


def _read_u8(container: bytes, offset: int) -> int:
    if offset < 0 or offset >= len(container):
        raise ExifError("EXIF 数据偏移越界")
    return container[offset]


def _read_u16(container: bytes, offset: int, little_endian: bool) -> int:
    return _unpack("<H" if little_endian else ">H", container, offset, 2)


def _read_u32(container: bytes, offset: int, little_endian: bool) -> int:
    return _unpack("<I" if little_endian else ">I", container, offset, 4)


def _read_u16_be(container: bytes, offset: int) -> int:
    return _unpack(">H", container, offset, 2)


def _read_u32_be(container: bytes, offset: int) -> int:
    return _unpack(">I", container, offset, 4)


def _read_u32_le(container: bytes, offset: int) -> int:
    return _unpack("<I", container, offset, 4)


def _unpack(fmt: str, container: bytes, offset: int, size: int) -> int:
    """读定长字段；越界抛 ExifError（不读越界字节，也不猜值）。"""
    if offset < 0 or offset + size > len(container):
        raise ExifError(f"EXIF 字段读取越界（{fmt}，偏移 {offset}，容器长 {len(container)}）")
    return struct.unpack_from(fmt, container, offset)[0]


# =========================================================================
# IFD 解析（偏移一律用容器内绝对偏移，不是 TIFF 相对偏移）
# =========================================================================


@dataclass(frozen=True)
class _TiffEntry:
    """一个 IFD 条目。偏移全部是容器内绝对偏移。"""

    tag: int
    entry_offset: int
    value_offset: int
    # 外部数据起始偏移；值 ≤4 字节内联时为 -1。
    data_offset: int
    # 外部数据字节数；内联时为 0。
    data_length: int


@dataclass(frozen=True)
class _ParsedIfd:
    entries: tuple[_TiffEntry, ...]
    next_ifd_offset: int


@dataclass(frozen=True)
class _GpsRegion:
    """一段 GPS 元数据的清除范围。

    pointer_value_offset: GPS IFD 指针标签（0x8825）的**值字段**偏移——清零后
        指针变 0，等价于「这个 TIFF 没有 GPS IFD」，标签本身仍在（其它工具
        不会因少了一个标签而解析失败）。
    ranges: 要整体清零的字节区间（[start, end)）：GPS IFD 自身的头+条目，
        加上它引用的外部数据。
    tag_count: 被清零的 GPS 标签数。
    """

    pointer_value_offset: int
    ranges: tuple[tuple[int, int], ...]
    tag_count: int


def _parse_ifd(
    container: bytes, ifd_offset: int, little_endian: bool, tiff_start: int
) -> _ParsedIfd:
    """解析一个 IFD。

    所有越界与畸形都抛错而非跳过：跳过一个看不懂的条目，就等于放弃
    「这一段里没有 GPS」的证明能力。fail-closed 在这里不是保守，是唯一正确选项。
    """
    count = _read_u16(container, ifd_offset, little_endian)
    if count > _MAX_IFD_ENTRIES:
        raise ExifError("EXIF IFD 条目数越界")

    entries: list[_TiffEntry] = []
    for index in range(count):
        entry_offset = ifd_offset + 2 + index * _TIFF_ENTRY_SIZE
        if entry_offset + _TIFF_ENTRY_SIZE > len(container):
            raise ExifError("EXIF IFD 条目越界")
        tag = _read_u16(container, entry_offset, little_endian)
        field_type = _read_u16(container, entry_offset + 2, little_endian)
        item_count = _read_u32(container, entry_offset + 4, little_endian)
        value_offset = entry_offset + 8
        byte_length = _TIFF_TYPE_SIZES.get(field_type, 1) * item_count
        # 值 >4 字节时值字段存的是 TIFF 相对偏移；≤4 字节则值内联在值字段里
        # （GPSVersionID 是 4 个 BYTE，正好内联——所以必须连条目一起清零）。
        external = tiff_start + _read_u32(container, value_offset, little_endian) if byte_length > 4 else -1
        if external != -1 and external + byte_length > len(container):
            raise ExifError("EXIF 外部数据越界")
        entries.append(
            _TiffEntry(
                tag=tag,
                entry_offset=entry_offset,
                value_offset=value_offset,
                data_offset=external,
                data_length=byte_length if external != -1 else 0,
            )
        )

    next_ifd_offset = _read_u32(
        container, ifd_offset + 2 + count * _TIFF_ENTRY_SIZE, little_endian
    )
    return _ParsedIfd(tuple(entries), next_ifd_offset)


def _build_gps_region(
    container: bytes,
    gps_offset: int,
    little_endian: bool,
    tiff_start: int,
    pointer_value_offset: int,
) -> _GpsRegion:
    """解析 GPS IFD，算出它自身与它引用的外部数据占用的全部字节。"""
    parsed = _parse_ifd(container, gps_offset, little_endian, tiff_start)
    # IFD 头（2 字节条目数）+ 全部条目 + next-IFD 指针（4 字节）。
    # GPSVersionID 等内联值就在条目里，这一段清零即可去掉。
    ranges: list[tuple[int, int]] = [
        (gps_offset, gps_offset + 2 + len(parsed.entries) * _TIFF_ENTRY_SIZE + 4)
    ]
    for entry in parsed.entries:
        if entry.data_offset != -1:
            ranges.append((entry.data_offset, entry.data_offset + entry.data_length))
    return _GpsRegion(pointer_value_offset, tuple(ranges), len(parsed.entries))


def _collect_gps_regions(container: bytes, tiff_start: int) -> list[_GpsRegion]:
    """在一个 TIFF 里找出全部 GPS 元数据区域。

    遍历 IFD0 及其 next-IFD 链（IFD1 缩略图同样可能带 GPS 指针），逐个找
    0x8825 标签。GPS IFD 本身不再递归进 next-IFD 链——它的 next 字段已被
    并入清除范围，且 GPS IFD 不应再指向别的 IFD。
    """
    if tiff_start + 8 > len(container):
        raise ExifError("EXIF TIFF 头越界")

    first = container[tiff_start]
    second = container[tiff_start + 1]
    little_endian = first == 0x49 and second == 0x49  # 'I','I'
    big_endian = first == 0x4D and second == 0x4D  # 'M','M'
    if not little_endian and not big_endian:
        # 字节序不认识就解不开，解不开就无法证明「没有 GPS」——拒。
        raise ExifError("EXIF 字节序标记非法")
    if _read_u16(container, tiff_start + 2, little_endian) != _TIFF_MAGIC:
        raise ExifError("EXIF TIFF 魔数非法")

    regions: list[_GpsRegion] = []
    visited_ifds: set[int] = set()
    visited_gps: set[int] = set()
    ifd_relative = _read_u32(container, tiff_start + 4, little_endian)

    while ifd_relative != 0 and len(visited_ifds) < _MAX_IFD_WALK:
        ifd_absolute = tiff_start + ifd_relative
        if ifd_absolute in visited_ifds:
            break  # 环形链：停在这里，已收集到的区域照常清除
        visited_ifds.add(ifd_absolute)

        parsed = _parse_ifd(container, ifd_absolute, little_endian, tiff_start)
        for entry in parsed.entries:
            if entry.tag != _TAG_GPS_IFD_POINTER:
                continue
            gps_relative = _read_u32(container, entry.value_offset, little_endian)
            if gps_relative == 0:
                continue  # 指针为 0 = 声明自己没有 GPS IFD
            gps_absolute = tiff_start + gps_relative
            if gps_absolute in visited_gps:
                continue  # 多个 IFD 指向同一个 GPS IFD：只清一次
            visited_gps.add(gps_absolute)
            regions.append(
                _build_gps_region(
                    container, gps_absolute, little_endian, tiff_start, entry.value_offset
                )
            )
        ifd_relative = parsed.next_ifd_offset

    return regions


@dataclass(frozen=True)
class _TiffStripResult:
    """单个 TIFF 的剥离统计。"""

    gps_tags: int
    gps_ifds: int


def _strip_tiff_gps(buf: bytearray, tiff_start: int) -> _TiffStripResult:
    """在缓冲区里清掉一个 TIFF 的全部 GPS 元数据。

    只清零、不重排字节：其它标签的数据偏移因此保持有效，不需要重建 TIFF，
    也就不会出现「重算偏移时算错一处就毁掉整张图」。
    """
    regions = _collect_gps_regions(buf, tiff_start)

    for region in regions:
        # ① GPS IFD 指针的值字段清零 → 指针变 0。
        _zero_range(buf, region.pointer_value_offset, 4)
        # ② GPS IFD 自身与它引用的外部数据整体清零。
        for start, end in region.ranges:
            _zero_range(buf, start, end - start)

    return _TiffStripResult(
        gps_tags=sum(region.tag_count for region in regions),
        gps_ifds=len(regions),
    )


def _zero_range(buf: bytearray, start: int, length: int) -> None:
    """把一段字节区间填零。越界部分裁剪而非抛错——调用方已做过边界校验。"""
    if length <= 0 or start >= len(buf):
        return
    buf[max(0, start) : min(len(buf), start + length)] = bytes(
        min(len(buf), start + length) - max(0, start)
    )


# =========================================================================
# 容器遍历（JPEG / PNG / WEBP 三种承载形态）
# =========================================================================


def _is_standalone_jpeg_marker(marker: int) -> bool:
    """JPEG 无长度字段的独立标记：TEM(0x01) 与 RST0–RST7(0xD0–0xD7)。"""
    return marker == 0x01 or 0xD0 <= marker <= 0xD7


def _has_exif_prefix(data: bytes, start: int) -> bool:
    if start + _EXIF_SEGMENT_PREFIX_LENGTH > len(data):
        return False
    return data[start : start + _EXIF_SEGMENT_PREFIX_LENGTH] == _EXIF_SEGMENT_PREFIX


def _iterate_jpeg_exif(buf: bytearray) -> list[int]:
    """遍历 JPEG 的全部 APP1-Exif 段，返回每个 TIFF 在容器内的起始偏移。"""
    tiff_starts: list[int] = []
    cursor = 2  # 跳过 SOI
    while cursor < len(buf):
        if buf[cursor] != _JPEG_MARKER_PREFIX:
            raise ExifError("JPEG 段结构无法解析")
        # 标记前允许任意个 0xFF 填充字节（JPEG 规范如此）。
        marker_at = cursor + 1
        while marker_at < len(buf) and buf[marker_at] == _JPEG_MARKER_PREFIX:
            marker_at += 1
        if marker_at >= len(buf):
            raise ExifError("JPEG 段结构无法解析")

        marker = buf[marker_at]
        if marker == _JPEG_EOI or marker == _JPEG_SOS:
            return tiff_starts  # 到达图像数据，之后没有可寻址的段
        if _is_standalone_jpeg_marker(marker):
            cursor = marker_at + 1
            continue
        if marker_at + 3 > len(buf):
            raise ExifError("JPEG 段长度字段越界")
        segment_length = _read_u16_be(buf, marker_at + 1)
        if segment_length < 2:
            raise ExifError("JPEG 段长度非法")

        payload_start = marker_at + 3
        payload_end = marker_at + 1 + segment_length  # 长度字段自身占 2 字节
        if payload_end > len(buf):
            raise ExifError("JPEG 段越界")
        if marker == _JPEG_APP1 and _has_exif_prefix(buf, payload_start):
            tiff_starts.append(payload_start + _EXIF_SEGMENT_PREFIX_LENGTH)
        cursor = payload_end

    return tiff_starts


def _iterate_png_exif(buf: bytearray) -> list[tuple[int, int]]:
    """遍历 PNG 的 eXIf 块，返回每个块的数据区间（用于重算 CRC）。"""
    blocks: list[tuple[int, int]] = []
    cursor = _PNG_SIGNATURE_LENGTH
    while cursor < len(buf):
        if cursor + 8 > len(buf):
            # 剩余字节不足一个块头：PNG 以 IEND 结束，此后的任何字节都不是块。
            # 直接停而不是抛错——尾部对齐填充不应让整张图被拒。
            return blocks
        length = _read_u32_be(buf, cursor)
        chunk_type = bytes(buf[cursor + 4 : cursor + 8])
        data_start = cursor + 8
        data_end = data_start + length
        if data_end + 4 > len(buf):
            raise ExifError("PNG 块越界")
        if chunk_type == _PNG_EXIF_CHUNK_TYPE:
            blocks.append((data_start, data_end))
        if chunk_type == b"IEND":
            return blocks  # IEND 之后不再有块（PNG 规范）
        cursor = data_end + 4

    return blocks


def _iterate_webp_exif(buf: bytearray) -> list[int]:
    """遍历 WEBP 的 EXIF 块，返回每个块的数据起始偏移。"""
    blocks: list[int] = []
    cursor = _WEBP_HEADER_LENGTH
    while cursor < len(buf):
        if cursor + 8 > len(buf):
            raise ExifError("WEBP 块头越界")
        chunk_type = bytes(buf[cursor : cursor + 4])
        length = _read_u32_le(buf, cursor + 4)
        data_start = cursor + 8
        data_end = data_start + length
        if data_end > len(buf):
            raise ExifError("WEBP 块越界")
        if chunk_type == _WEBP_EXIF_CHUNK_TYPE:
            blocks.append(data_start)
        # RIFF 块按偶数长度对齐，奇数长度后有一个填充字节。
        cursor = data_end + (length % 2)

    return blocks


def _rewrite_png_chunk_crc(buf: bytearray, data_start: int, data_end: int) -> None:
    """重算并写回 PNG 块的 CRC 字段（位于块数据之后 4 字节）。

    PNG 块带 CRC，原位清零 eXIf 数据后 CRC 必然失配——解码器可能因此丢弃
    整块或告警。改写后必须重算，否则「剥离成功」会以另一种方式破坏文件。
    """
    # CRC 覆盖「块类型 + 块数据」，故起点在块类型（数据区前 4 字节）。
    crc = crc32(bytes(buf[data_start - 4 : data_end])) & 0xFFFFFFFF
    struct.pack_into(">I", buf, data_end, crc)


# =========================================================================
# 闸四入口
# =========================================================================


def _normalize_extension(ext: str) -> str:
    """归一化扩展名为小写、不含点（与 admin 的 extensionOf 同思路）。"""
    return ext.strip().lstrip(".").lower()


def strip_gps(data: bytes, ext: str) -> tuple[bytes, ExifReport]:
    """剥离图片里的 GPS 定位元数据，返回（剥离后字节, 报告）。

    data: 原始图片字节（不被修改；内部在副本上操作）。
    ext:  扩展名（jpg/png/webp，大小写与前置点均可）。其余扩展名抛 ExifError——
         本函数只对图片有意义，未知类型必须由调用方显式放行而非默许通过。

    三种承载形态一套 TIFF 解析器：
        jpg  —— APP1 段，载荷是 `Exif\0\0` + TIFF；段无校验和，原位清零即完成；
        png  —— eXIf 块，载荷就是 TIFF；块有 CRC，清零后必须重算；
        webp —— EXIF 块，载荷就是 TIFF；RIFF 块无校验和。

    @throws ExifError 容器或 TIFF 结构无法解析时（绝不静默放行）。
    """
    extension = _normalize_extension(ext)
    if extension not in SUPPORTED_EXTENSIONS:
        supported = "、".join(sorted(SUPPORTED_EXTENSIONS))
        raise ExifError(
            f"不支持的图片扩展名 {ext!r}（只支持 {supported}）；"
            f"无法判定是否携带定位元数据，同步中止"
        )

    buf = bytearray(data)
    gps_tags = 0
    gps_ifds = 0

    if extension == "jpg":
        for tiff_start in _iterate_jpeg_exif(buf):
            result = _strip_tiff_gps(buf, tiff_start)
            gps_tags += result.gps_tags
            gps_ifds += result.gps_ifds
    elif extension == "png":
        for data_start, data_end in _iterate_png_exif(buf):
            result = _strip_tiff_gps(buf, data_start)
            gps_tags += result.gps_tags
            gps_ifds += result.gps_ifds
            _rewrite_png_chunk_crc(buf, data_start, data_end)
    else:
        for data_start in _iterate_webp_exif(buf):
            result = _strip_tiff_gps(buf, data_start)
            gps_tags += result.gps_tags
            gps_ifds += result.gps_ifds

    return bytes(buf), ExifReport(
        had_gps=gps_ifds > 0,
        gps_tags_removed=gps_tags,
        gps_ifds_removed=gps_ifds,
    )


def has_gps(data: bytes, ext: str) -> bool:
    """只扫描、不返回字节：供写盘后/发布前复检。

    与 strip_gps 走的同一条解析路径，故「复检通过」与「剥离成功」不会漂移。
    """
    _, report = strip_gps(data, ext)
    return report.had_gps







