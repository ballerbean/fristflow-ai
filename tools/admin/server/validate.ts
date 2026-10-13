/**
 * admin 文件校验四道闸与 EXIF 剥离（A08）
 *
 * 威胁定位：
 *     TM-001（critical）——私有内容经上传链路泄露且不可撤回；
 *     TM-008（medium）——照片 EXIF（GPS 坐标、设备信息）随图片公开。
 * 设计依据：docs/admin-架构设计.md §4.4（四道闸）、§5 防护 2/3、§6.4（EXIF 是
 *           admin 新增能力，必须在写 public/ 之前完成）、§8 错误码表；
 *           docs/上线检查清单.md 阻断项第 4 条「构建期强制剥离图片 EXIF」。
 *
 * 四道闸的顺序与职责（§4.4，顺序即优先级——先便宜的后昂贵的）：
 *   闸一 扩展名白名单  仅 png/jpg/webp/pdf/md，其余 E_TYPE
 *   闸二 魔数校验      读文件头字节比对真实类型，伪造魔数 E_MAGIC
 *   闸三 大小限制      图 ≤2MB、PDF ≤10MB、MD ≤512KB，分段生效，E_SIZE
 *   闸四 EXIF 剥离     含 GPS 的图片必须剥离定位元数据；剥离失败即整项失败
 *
 * 三条结构性保证（不靠调用方自觉）：
 *   ① **原图字节不外泄**：闸四在内存副本上剥离，`cleanBytes` 是唯一出口；
 *      唯一写 public/ 的通道 `stripExifForPublish()` 永远只写剥离后的字节，
 *      因此「剥离前的原图不得进入 public/」由函数形状保证，而非由约定保证。
 *   ② **失败只出错误码**：所有拒绝路径抛 `ValidationError`，其 `message` 是
 *      固定文案，绝不含文件名、文件内容、命中片段或本地路径（§4.5、§5 防护 7）。
 *   ③ **解析不了就拒**：EXIF 结构无法解析时抛错而非放行——「无法证明没有 GPS」
 *      与「有 GPS」在隐私上等价，故一律 fail-closed。
 *
 * 契约关系（改这里必须同步看这些）：
 *   - 扩展名白名单与分段大小上限取自 `shared/types.ts`（A02），本模块不另写数字；
 *   - 扩展名提取复用 A05 `upload.ts` 的 `extensionOf`（该函数注释即声明「供 A08
 *     校验闸一使用」），避免两处漂移；
 *   - 三个错误码 E_TYPE/E_MAGIC/E_SIZE 均已在 A02 的 ErrorCode 枚举内，
 *     **本任务不新增错误码、不改 shared/**。闸四失败按 §4.4「剥离失败即 failed」
 *     归入 E_MAGIC（分类 validation），理由见 `EXIF_FAILURE_CODE` 处注释。
 */

import { readFile, stat, writeFile } from 'node:fs/promises';

import {
	ALLOWED_EXTENSIONS,
	ERROR_CATEGORY_BY_CODE,
	MAX_REQUEST_BODY_BYTES,
	MAX_SIZE_BYTES_BY_EXTENSION,
	type ApiError,
	type UploadExtension,
} from '../shared/types.ts';
import { extensionOf } from './upload.ts';

// ============================================================================
// 一、错误模型
// ============================================================================

/**
 * 四道闸产生的错误码。三个码都已在 A02 的 `ErrorCode` 枚举内，
 * 因此 `toApiError()` 是直接透出，不需要「就近映射」式的降级转写。
 */
export const VALIDATION_ERROR_CODES = {
	/** 闸一：扩展名不在白名单。 */
	E_TYPE: 'E_TYPE',
	/** 闸二：魔数与扩展名不符；闸四：EXIF 剥离失败（见 EXIF_FAILURE_CODE）。 */
	E_MAGIC: 'E_MAGIC',
	/** 闸三：超过该扩展名的大小上限。 */
	E_SIZE: 'E_SIZE',
} as const;

export type ValidationErrorCode =
	(typeof VALIDATION_ERROR_CODES)[keyof typeof VALIDATION_ERROR_CODES];

/** 错误码 → HTTP 状态位（架构设计 §8 错误码表最后一列）。 */
const HTTP_STATUS_BY_CODE: Readonly<Record<ValidationErrorCode, number>> = {
	E_TYPE: 400,
	E_MAGIC: 400,
	E_SIZE: 413,
};

/**
 * 闸四失败的归因码。
 *
 * 架构设计 §4.4 给闸四的错误码一栏写的是「—（剥离失败即 failed）」——即没有
 * 专用码。此处复用 `E_MAGIC`（分类 validation）而非新造 `E_EXIF`，理由是：
 * 新码要改 `shared/types.ts` 的枚举、分类表与 HTTP 表三处，而 A02 已把该文件
 * 定为前后端契约的单一来源；用一个语义最接近的既有码能让错误码集合保持封闭。
 * 若后续确需区分「文件不是图片」与「图片元数据处理失败」，应由 A02 统一扩枚举，
 * 不在单个模块里私加。
 */
const EXIF_FAILURE_CODE: ValidationErrorCode = 'E_MAGIC';

/**
 * 校验被拒时抛出。
 *
 * `message` 脱敏铁律：只描述规则与阈值，绝不回显文件名、文件内容或命中片段。
 */
export class ValidationError extends Error {
	readonly code: ValidationErrorCode;
	readonly status: number;

	constructor(code: ValidationErrorCode, message: string) {
		super(message);
		this.name = 'ValidationError';
		this.code = code;
		this.status = HTTP_STATUS_BY_CODE[code];
	}

	/** 转为线上契约的 ApiError 信封（§4.5）。category 从 A02 共享表推导，不重复维护。 */
	toApiError(): ApiError {
		return {
			code: this.code,
			category: ERROR_CATEGORY_BY_CODE[this.code],
			message: this.message,
		};
	}
}

// ============================================================================
// 二、闸一：扩展名白名单
// ============================================================================

/**
 * 取扩展名并校验白名单。
 *
 * 复用 A05 的 `extensionOf`：它以「最后一个点」取小写扩展名，无扩展名 / 点开头 /
 * 点结尾一律返回空串，空串必然不在白名单内 → `E_TYPE`。这样「没有扩展名」与
 * 「扩展名不在白名单」走同一条拒绝路径，不会出现漏网情形。
 *
 * @throws {ValidationError} `E_TYPE`，message 不含原始文件名。
 */
export function checkExtension(fileName: string): UploadExtension {
	const extension = extensionOf(fileName);
	if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(extension)) {
		throw new ValidationError('E_TYPE', '文件扩展名不在白名单');
	}
	return extension as UploadExtension;
}

// ============================================================================
// 三、闸二：魔数校验
// ============================================================================

/** 文件真实类型（按文件头字节判定，与扩展名无关）。 */
export const FILE_KINDS = ['png', 'jpeg', 'webp', 'pdf', 'text', 'binary'] as const;

export type FileKind = (typeof FILE_KINDS)[number];

/** PNG 签名：\x89 P N G \r \n \x1a \n。 */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** PDF 头部字面量。 */
const PDF_HEADER = '%PDF-';

/**
 * PDF 头部允许的搜索范围。
 *
 * ISO 32000 允许头部之前有最多 1024 字节的注释/垃圾（部分扫描器导出物会带 BOM
 * 或 MIME 头），故不做「必须在偏移 0」的强校验；范围之外一律视为非 PDF。
 */
const PDF_HEADER_SEARCH_LIMIT = 1024;

/** 扩展名 → 期望的真实类型。`md` 单独走文本判定，不在此表内。 */
const EXPECTED_KIND_BY_EXTENSION: Readonly<Partial<Record<UploadExtension, FileKind>>> = {
	png: 'png',
	jpg: 'jpeg',
	webp: 'webp',
	pdf: 'pdf',
};

/**
 * 按文件头字节判定真实类型。
 *
 * 只认这四种容器的签名，其余（ZIP/ELF/GIF/RAR/PE/class……）一律归 `binary`。
 * 因此「扩展名说自己是 png、内容却是 ZIP」必然落到 `binary`，由 `checkMagic`
 * 拒绝——**不需要穷举所有二进制格式**，因为判定规则是「必须等于期望类型」，
 * 不是「不属于已知黑名单」。
 */
export function detectFileKind(bytes: Buffer): FileKind {
	if (bytes.length >= PNG_SIGNATURE.length && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
		return 'png';
	}
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		return 'jpeg';
	}
	if (
		bytes.length >= 12 &&
		bytes.toString('latin1', 0, 4) === 'RIFF' &&
		bytes.toString('latin1', 8, 12) === 'WEBP'
	) {
		return 'webp';
	}
	if (hasPdfHeader(bytes)) {
		return 'pdf';
	}
	return isTextLike(bytes) ? 'text' : 'binary';
}

function hasPdfHeader(bytes: Buffer): boolean {
	if (bytes.length < PDF_HEADER.length) {
		return false;
	}
	const limit = Math.min(bytes.length, PDF_HEADER_SEARCH_LIMIT);
	return bytes.toString('latin1', 0, limit).includes(PDF_HEADER);
}

/**
 * 是否「像文本」：非空、不含 NUL、且整体是合法 UTF-8。
 *
 * 三个条件都要：
 *   - **非空**：空文件不可能是 md（`validateUpload` 的 size 闸虽在大小上允许
 *     0 字节，但一个空文件在语义上不是一篇笔记）。空串也是合法 UTF-8，只靠解码
 *     判定会把它当文本放行。
 *   - **不含 NUL**：ELF 头（7F 45 4C 46）以 DEL 开头，其后紧跟 NUL 填充。
 *   - **整体合法 UTF-8**：JPEG 的 FF D8 不是合法 UTF-8 序列，ZIP 的 PK\x03\x04
 *     里的 0x03 虽然单字节合法，但 PK 后的 0x14 0x00 含 NUL 已先被拦。
 */
function isTextLike(bytes: Buffer): boolean {
	if (bytes.length === 0) {
		return false;
	}
	if (bytes.includes(0x00)) {
		return false;
	}
	return isValidUtf8(bytes);
}

function isValidUtf8(bytes: Buffer): boolean {
	try {
		new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		return true;
	} catch {
		return false;
	}
}

/**
 * 闸二：比对扩展名与文件头字节判定的真实类型。
 *
 * `md` 的期望类型是「文本」而非某个魔数——Markdown 没有魔数，硬造一个只会把
 * 合法笔记挡在门外。但「没有魔数」不等于「不校验」：内容一旦是二进制
 * （PNG/ELF/ZIP 改名成 .md），`detectFileKind` 会给出 `binary` 而非 `text`，
 * 仍然被拦。这才是「不接受扩展名匹配即通过」在 md 上的落实方式。
 *
 * @throws {ValidationError} `E_MAGIC`，message 不含文件内容。
 */
export function checkMagic(bytes: Buffer, extension: UploadExtension): void {
	const kind = detectFileKind(bytes);
	if (extension === 'md') {
		if (kind !== 'text') {
			throw new ValidationError('E_MAGIC', '文件内容与 md 扩展名不符');
		}
		return;
	}
	const expected = EXPECTED_KIND_BY_EXTENSION[extension];
	if (kind !== expected) {
		throw new ValidationError('E_MAGIC', '文件内容与扩展名不符');
	}
}

// ============================================================================
// 四、闸三：大小限制
// ============================================================================

/** 分段大小上限表；缺省用 A02 共享契约表，测试可注入更小的阈值。 */
export type SizeLimits = Readonly<Partial<Record<UploadExtension, number>>>;

/**
 * 闸三：按扩展名分段校验大小。
 *
 * 阈值来自 `shared/types.ts` 的 `MAX_SIZE_BYTES_BY_EXTENSION`（图 ≤2MB、
 * PDF ≤10MB、MD ≤512KB），本模块不复制数字——两处各写一份必然漂移，
 * 而漂移的方向永远是「某一边忘了改」。
 *
 * @throws {ValidationError} `E_SIZE`，message 只含扩展名与阈值。
 */
export function checkSize(
	size: number,
	extension: UploadExtension,
	limits: SizeLimits = MAX_SIZE_BYTES_BY_EXTENSION,
): void {
	const max = limits[extension];
	if (max === undefined) {
		// 白名单内必有阈值；走到这里说明 shared/ 的契约表与白名单不一致。
		throw new ValidationError('E_TYPE', '该扩展名缺少大小上限配置');
	}
	if (size > max) {
		throw new ValidationError('E_SIZE', `文件超过 ${extension} 类型 ${max} 字节上限`);
	}
}

// ============================================================================
// 五、闸四：EXIF 剥离
// ============================================================================

// ---------------------------------------------------------------- TIFF 常量

/** TIFF 魔数（IFD 头第 3–4 字节）。 */
const TIFF_MAGIC = 42;

/** GPS IFD 指针标签（EXIF 2.3：0x8825）。指向 GPS IFD，是定位元数据的入口。 */
const TAG_GPS_IFD_POINTER = 0x8825;

/** IFD 条目固定长度。 */
const TIFF_ENTRY_SIZE = 12;

/** 单个 IFD 的条目数上限；超出视为畸形，拒绝而不是硬解。 */
const MAX_IFD_ENTRIES = 4096;

/** 沿 next-IFD 链最多走几个 IFD；超出视为畸形（防环形链把解析器拖死）。 */
const MAX_IFD_WALK = 64;

/** TIFF 字段类型 → 单元素字节数（EXIF 2.3 表）。未知类型按 1 字节保守处理。 */
const TIFF_TYPE_SIZES: Readonly<Record<number, number>> = {
	1: 1, // BYTE
	2: 1, // ASCII
	3: 2, // SHORT
	4: 4, // LONG
	5: 8, // RATIONAL
	6: 1, // SBYTE
	7: 1, // UNDEFINED
	8: 2, // SSHORT
	9: 4, // SLONG
	10: 8, // SRATIONAL
	11: 4, // FLOAT
	12: 8, // DOUBLE
};

// ---------------------------------------------------------------- 容器常量

/** JPEG 标记前缀。 */
const JPEG_MARKER_PREFIX = 0xff;

/** JPEG APP1 标记。 */
const JPEG_APP1 = 0xe1;

/** JPEG SOS：其后是熵编码数据，不再有可寻址的段。 */
const JPEG_SOS = 0xda;

/** JPEG EOI。 */
const JPEG_EOI = 0xd9;

/** JPEG 无长度字段的独立标记：TEM(0x01) 与 RST0–RST7(0xD0–0xD7)。 */
function isStandaloneJpegMarker(marker: number): boolean {
	return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
}

/** APP1 里标识「这一段是 EXIF」的前缀（含两个 NUL）。 */
const EXIF_SEGMENT_PREFIX = 'Exif\u0000\u0000';

/** EXIF 前缀长度。 */
const EXIF_SEGMENT_PREFIX_LENGTH = 6;

/** PNG 签名长度。 */
const PNG_SIGNATURE_LENGTH = 8;

/** PNG 里承载 EXIF 的块类型。 */
const PNG_EXIF_CHUNK_TYPE = 'eXIf';

/** WEBP 文件头长度（"RIFF" + 4 字节尺寸 + "WEBP"）。 */
const WEBP_HEADER_LENGTH = 12;

/** WEBP 里承载 EXIF 的块类型。 */
const WEBP_EXIF_CHUNK_TYPE = 'EXIF';

// ---------------------------------------------------------------- 字节区间

/** 容器内的一段字节区间 [start, end)。 */
interface ByteRange {
	readonly start: number;
	readonly end: number;
}

/**
 * 一段 GPS 元数据的清除范围。
 *
 * `pointerValueOffset` 是 GPS IFD 指针标签（0x8825）的**值字段**偏移——清零后
 * 指针变 0，等价于「这个 TIFF 没有 GPS IFD」，标签本身仍在（其它工具不会因
 * 少了一个标签而解析失败）。`ranges` 则是要整体清零的字节区间：GPS IFD 自身的
 * 头部+条目，加上它引用的外部数据。
 */
interface GpsRegion {
	readonly pointerValueOffset: number;
	readonly ranges: readonly ByteRange[];
	readonly tagCount: number;
}

/** 闸四的处理结果。 */
export interface ExifStripOutcome {
	/** 文件里是否存在 EXIF 段（APP1/eXIf/EXIF 块）。 */
	readonly hadExif: boolean;
	/** 是否存在 GPS IFD（含空 IFD 的边界情形）。 */
	readonly hadGps: boolean;
	/** 被清零的 GPS 标签数（GPSVersionID、GPSLatitude、GPSLongitude…）。 */
	readonly gpsTagsRemoved: number;
	/** 是否真的改写过字节（无 GPS 时为 false，输出与输入逐字节相同）。 */
	readonly rewritten: boolean;
}

/** 无 EXIF / 无需处理时的统一结果（md 与 pdf 走这里）。 */
const EXIF_NOOP_OUTCOME: ExifStripOutcome = {
	hadExif: false,
	hadGps: false,
	gpsTagsRemoved: 0,
	rewritten: false,
};

// ---------------------------------------------------------------- 定长读取

function readU8(container: Buffer, offset: number): number {
	if (offset < 0 || offset >= container.length) {
		throw new ValidationError(EXIF_FAILURE_CODE, 'EXIF 数据偏移越界');
	}
	// noUncheckedIndexedAccess 下索引访问是 T | undefined；上面的边界检查已保证
	// 该下标一定存在，这里用 0 兜底只为满足类型系统，不会真的走到。
	return container[offset] ?? 0;
}

function readU16(container: Buffer, offset: number, littleEndian: boolean): number {
	const low = readU8(container, offset);
	const high = readU8(container, offset + 1);
	return littleEndian ? low | (high << 8) : (low << 8) | high;
}

function readU32(container: Buffer, offset: number, littleEndian: boolean): number {
	const b0 = readU8(container, offset);
	const b1 = readU8(container, offset + 1);
	const b2 = readU8(container, offset + 2);
	const b3 = readU8(container, offset + 3);
	return littleEndian
		? (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0
		: ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
}

function readU16BE(container: Buffer, offset: number): number {
	return readU16(container, offset, false);
}

function readU32BE(container: Buffer, offset: number): number {
	return readU32(container, offset, false);
}

function readU32LE(container: Buffer, offset: number): number {
	return readU32(container, offset, true);
}

/** 把一段字节区间填零。越界部分裁剪而非抛错——调用方已做过边界校验。 */
function zeroRange(container: Buffer, start: number, length: number): void {
	if (length <= 0 || start >= container.length) {
		return;
	}
	const from = Math.max(0, start);
	const to = Math.min(container.length, start + length);
	container.fill(0, from, to);
}

// ---------------------------------------------------------------- IFD 解析

/** 一个 IFD 条目。偏移全部是**容器内绝对偏移**，不是 TIFF 相对偏移。 */
interface TiffEntry {
	readonly tag: number;
	/** 12 字节条目的起始偏移。 */
	readonly entryOffset: number;
	/** 值字段（4 字节）起始偏移。 */
	readonly valueOffset: number;
	/** 外部数据起始偏移；值 ≤4 字节内联时为 -1。 */
	readonly dataOffset: number;
	/** 外部数据字节数；内联时为 0。 */
	readonly dataLength: number;
}

interface ParsedIfd {
	readonly entries: readonly TiffEntry[];
	readonly nextIfdOffset: number;
}

/**
 * 解析一个 IFD。
 *
 * 所有越界与畸形都抛错而非跳过：跳过一个看不懂的条目，就等于放弃「这一段里
 * 没有 GPS」的证明能力。fail-closed 在这里不是保守，是唯一正确选项。
 */
function parseIfd(
	container: Buffer,
	ifdOffset: number,
	littleEndian: boolean,
	tiffStart: number,
): ParsedIfd {
	const count = readU16(container, ifdOffset, littleEndian);
	if (count > MAX_IFD_ENTRIES) {
		throw new ValidationError(EXIF_FAILURE_CODE, 'EXIF IFD 条目数越界');
	}
	const entries: TiffEntry[] = [];
	for (let index = 0; index < count; index += 1) {
		const entryOffset = ifdOffset + 2 + index * TIFF_ENTRY_SIZE;
		if (entryOffset + TIFF_ENTRY_SIZE > container.length) {
			throw new ValidationError(EXIF_FAILURE_CODE, 'EXIF IFD 条目越界');
		}
		const tag = readU16(container, entryOffset, littleEndian);
		const type = readU16(container, entryOffset + 2, littleEndian);
		const itemCount = readU32(container, entryOffset + 4, littleEndian);
		const valueOffset = entryOffset + 8;
		const byteLength = (TIFF_TYPE_SIZES[type] ?? 1) * itemCount;
		// 值 >4 字节时值字段存的是 TIFF 相对偏移；≤4 字节则值就内联在值字段里
		// （GPSVersionID 是 4 个 BYTE，正好内联——所以必须连条目一起清零）。
		const external =
			byteLength > 4 ? tiffStart + readU32(container, valueOffset, littleEndian) : -1;
		if (external !== -1 && external + byteLength > container.length) {
			throw new ValidationError(EXIF_FAILURE_CODE, 'EXIF 外部数据越界');
		}
		entries.push({
			tag,
			entryOffset,
			valueOffset,
			dataOffset: external,
			dataLength: external === -1 ? 0 : byteLength,
		});
	}
	const nextIfdOffset = readU32(container, ifdOffset + 2 + count * TIFF_ENTRY_SIZE, littleEndian);
	return { entries, nextIfdOffset };
}

/** 解析 GPS IFD，算出它自身与它引用的外部数据占用的全部字节。 */
function buildGpsRegion(
	container: Buffer,
	gpsOffset: number,
	littleEndian: boolean,
	tiffStart: number,
	pointerValueOffset: number,
): GpsRegion {
	const { entries } = parseIfd(container, gpsOffset, littleEndian, tiffStart);
	const ranges: ByteRange[] = [
		// IFD 头（2 字节条目数）+ 全部条目 + next-IFD 指针（4 字节）。
		// GPSVersionID 等内联值就在条目里，这一段清零即可去掉。
		{ start: gpsOffset, end: gpsOffset + 2 + entries.length * TIFF_ENTRY_SIZE + 4 },
	];
	for (const entry of entries) {
		if (entry.dataOffset !== -1) {
			ranges.push({ start: entry.dataOffset, end: entry.dataOffset + entry.dataLength });
		}
	}
	return { pointerValueOffset, ranges, tagCount: entries.length };
}

/**
 * 在一个 TIFF 里找出全部 GPS 元数据区域。
 *
 * 遍历 IFD0 及其 next-IFD 链（IFD1 缩略图同样可能带 GPS 指针），逐个找
 * 0x8825 标签。GPS IFD 本身不再递归进 next-IFD 链——它的 next 字段已被并入
 * 清除范围，且 GPS IFD 不应再指向别的 IFD。
 */
function collectGpsRegions(container: Buffer, tiffStart: number): GpsRegion[] {
	if (tiffStart + 8 > container.length) {
		throw new ValidationError(EXIF_FAILURE_CODE, 'EXIF TIFF 头越界');
	}
	const first = container[tiffStart];
	const second = container[tiffStart + 1];
	const littleEndian = first === 0x49 && second === 0x49; // 'I','I'
	const bigEndian = first === 0x4d && second === 0x4d; // 'M','M'
	if (!littleEndian && !bigEndian) {
		// 字节序不认识就解不开，解不开就无法证明「没有 GPS」——拒。
		throw new ValidationError(EXIF_FAILURE_CODE, 'EXIF 字节序标记非法');
	}
	if (readU16(container, tiffStart + 2, littleEndian) !== TIFF_MAGIC) {
		throw new ValidationError(EXIF_FAILURE_CODE, 'EXIF TIFF 魔数非法');
	}

	const regions: GpsRegion[] = [];
	const visitedIfds = new Set<number>();
	const visitedGps = new Set<number>();
	let ifdRelative = readU32(container, tiffStart + 4, littleEndian);

	while (ifdRelative !== 0 && visitedIfds.size < MAX_IFD_WALK) {
		const ifdAbsolute = tiffStart + ifdRelative;
		if (visitedIfds.has(ifdAbsolute)) {
			break; // 环形链：停在这里，已收集到的区域照常清除
		}
		visitedIfds.add(ifdAbsolute);

		const { entries, nextIfdOffset } = parseIfd(container, ifdAbsolute, littleEndian, tiffStart);
		for (const entry of entries) {
			if (entry.tag !== TAG_GPS_IFD_POINTER) {
				continue;
			}
			const gpsRelative = readU32(container, entry.valueOffset, littleEndian);
			if (gpsRelative === 0) {
				continue; // 指针为 0 = 声明自己没有 GPS IFD
			}
			const gpsAbsolute = tiffStart + gpsRelative;
			if (visitedGps.has(gpsAbsolute)) {
				continue; // 多个 IFD 指向同一个 GPS IFD：只清一次
			}
			visitedGps.add(gpsAbsolute);
			regions.push(
				buildGpsRegion(container, gpsAbsolute, littleEndian, tiffStart, entry.valueOffset),
			);
		}
		ifdRelative = nextIfdOffset;
	}
	return regions;
}

/** 在容器内清掉一个 TIFF 的全部 GPS 元数据。返回被清零的 GPS 标签数。 */
function stripTiffGps(container: Buffer, tiffStart: number): { gpsTags: number; gpsIfds: number } {
	const regions = collectGpsRegions(container, tiffStart);
	let gpsTags = 0;
	for (const region of regions) {
		// ① GPS IFD 指针的值字段清零 → 指针变 0
		zeroRange(container, region.pointerValueOffset, 4);
		// ② GPS IFD 自身与它引用的外部数据整体清零。
		//    只清零、不重排字节：其它标签的数据偏移因此保持有效，不需要
		//    重建 TIFF，也就不会出现「重算偏移时算错一处就毁掉整张图」。
		for (const range of region.ranges) {
			zeroRange(container, range.start, range.end - range.start);
		}
		gpsTags += region.tagCount;
	}
	return { gpsTags, gpsIfds: regions.length };
}

// ---------------------------------------------------------------- CRC-32

/**
 * PNG 用的 CRC-32（CRC-32/ISO-HDLC，与 zlib 同一多项式）。
 *
 * PNG 块带 CRC，原位清零 eXIf 数据后 CRC 必然失配——不解码器可能因此丢弃整块
 * 或告警。改写后必须重算，否则「剥离成功」会以另一种方式破坏文件。
 */
const CRC32_TABLE: readonly number[] = (() => {
	const table: number[] = [];
	for (let n = 0; n < 256; n += 1) {
		let c = n;
		for (let k = 0; k < 8; k += 1) {
			c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table.push(c >>> 0);
	}
	return table;
})();

function crc32(buffer: Buffer): number {
	let crc = 0xffffffff;
	for (const byte of buffer) {
		const entry = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0;
		crc = entry ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

/** 重算并写回 PNG 块的 CRC 字段（位于块数据之后 4 字节）。 */
function rewritePngChunkCrc(container: Buffer, dataStart: number, dataEnd: number): void {
	const crc = crc32(container.subarray(dataStart - 4, dataEnd));
	container.writeUInt32BE(crc, dataEnd);
}

// ---------------------------------------------------------------- 容器遍历

/** 遍历 JPEG 的全部 APP1-Exif 段，回调给出 TIFF 在容器内的起始偏移。 */
function forEachJpegExif(bytes: Buffer, visit: (tiffStart: number) => void): void {
	let cursor = 2; // 跳过 SOI
	while (cursor < bytes.length) {
		if (bytes[cursor] !== JPEG_MARKER_PREFIX) {
			throw new ValidationError(EXIF_FAILURE_CODE, 'JPEG 段结构无法解析');
		}
		// 标记前允许任意个 0xFF 填充字节（JPEG 规范如此）。
		let markerAt = cursor + 1;
		while (markerAt < bytes.length && bytes[markerAt] === JPEG_MARKER_PREFIX) {
			markerAt += 1;
		}
		if (markerAt >= bytes.length) {
			throw new ValidationError(EXIF_FAILURE_CODE, 'JPEG 段结构无法解析');
		}
		const marker = bytes[markerAt] ?? 0;
		if (marker === JPEG_EOI || marker === JPEG_SOS) {
			return; // 到达图像数据，之后没有可寻址的段
		}
		if (isStandaloneJpegMarker(marker)) {
			cursor = markerAt + 1;
			continue;
		}
		if (markerAt + 3 > bytes.length) {
			throw new ValidationError(EXIF_FAILURE_CODE, 'JPEG 段长度字段越界');
		}
		const segmentLength = readU16BE(bytes, markerAt + 1);
		if (segmentLength < 2) {
			throw new ValidationError(EXIF_FAILURE_CODE, 'JPEG 段长度非法');
		}
		const payloadStart = markerAt + 3;
		const payloadEnd = markerAt + 1 + segmentLength; // 长度字段自身占 2 字节
		if (payloadEnd > bytes.length) {
			throw new ValidationError(EXIF_FAILURE_CODE, 'JPEG 段越界');
		}
		if (marker === JPEG_APP1 && hasExifPrefix(bytes, payloadStart)) {
			visit(payloadStart + EXIF_SEGMENT_PREFIX_LENGTH);
		}
		cursor = payloadEnd;
	}
}

function hasExifPrefix(bytes: Buffer, start: number): boolean {
	if (start + EXIF_SEGMENT_PREFIX_LENGTH > bytes.length) {
		return false;
	}
	// latin1 逐字节映射，因此 0x00 会变成 ' '，能与前缀字面量直接比对。
	return (
		bytes.toString('latin1', start, start + EXIF_SEGMENT_PREFIX_LENGTH) === EXIF_SEGMENT_PREFIX
	);
}

/** 遍历 PNG 的 eXIf 块，回调给出块数据区间（用于重算 CRC）。 */
function forEachPngExif(bytes: Buffer, visit: (dataStart: number, dataEnd: number) => void): void {
	let cursor = PNG_SIGNATURE_LENGTH;
	while (cursor < bytes.length) {
		if (cursor + 8 > bytes.length) {
			// 剩余字节不足一个块头：PNG 以 IEND 结束，此后的任何字节都不是块。
			// 直接停而不是抛错——尾部对齐填充不应让整张图被拒。
			return;
		}
		const length = readU32BE(bytes, cursor);
		const type = bytes.toString('latin1', cursor + 4, cursor + 8);
		const dataStart = cursor + 8;
		const dataEnd = dataStart + length;
		if (dataEnd + 4 > bytes.length) {
			throw new ValidationError(EXIF_FAILURE_CODE, 'PNG 块越界');
		}
		if (type === PNG_EXIF_CHUNK_TYPE) {
			visit(dataStart, dataEnd);
		}
		if (type === 'IEND') {
			return; // IEND 之后不再有块（PNG 规范）
		}
		cursor = dataEnd + 4;
	}
}

/** 遍历 WEBP 的 EXIF 块，回调给出块数据起始偏移。 */
function forEachWebpExif(bytes: Buffer, visit: (dataStart: number) => void): void {
	let cursor = WEBP_HEADER_LENGTH;
	while (cursor < bytes.length) {
		if (cursor + 8 > bytes.length) {
			throw new ValidationError(EXIF_FAILURE_CODE, 'WEBP 块头越界');
		}
		const type = bytes.toString('latin1', cursor, cursor + 4);
		const length = readU32LE(bytes, cursor + 4);
		const dataStart = cursor + 8;
		const dataEnd = dataStart + length;
		if (dataEnd > bytes.length) {
			throw new ValidationError(EXIF_FAILURE_CODE, 'WEBP 块越界');
		}
		if (type === WEBP_EXIF_CHUNK_TYPE) {
			visit(dataStart);
		}
		// RIFF 块按偶数长度对齐，奇数长度后有一个填充字节。
		cursor = dataEnd + (length % 2);
	}
}

// ---------------------------------------------------------------- 闸四入口

/**
 * 就地剥离缓冲区里的 GPS 定位元数据（**会修改传入的缓冲区**）。
 *
 * 三种承载形态一套 TIFF 解析器：
 *   jpg  —— APP1 段，载荷是 `Exif\0\0` + TIFF；段无校验和，原位清零即完成；
 *   png  —— eXIf 块，载荷就是 TIFF；块有 CRC，清零后必须重算；
 *   webp —— EXIF 块，载荷就是 TIFF；RIFF 块无校验和。
 * md / pdf 无 EXIF 概念，直接返回 no-op。
 *
 * @throws {ValidationError} 容器或 TIFF 结构无法解析时以 `E_MAGIC` 拒绝。
 */
export function stripExifGps(bytes: Buffer, extension: UploadExtension): ExifStripOutcome {
	if (extension === 'md' || extension === 'pdf') {
		return EXIF_NOOP_OUTCOME;
	}

	let exifSegments = 0;
	let gpsTags = 0;
	let gpsIfds = 0;

	if (extension === 'jpg') {
		forEachJpegExif(bytes, (tiffStart) => {
			exifSegments += 1;
			const result = stripTiffGps(bytes, tiffStart);
			gpsTags += result.gpsTags;
			gpsIfds += result.gpsIfds;
		});
	} else if (extension === 'png') {
		forEachPngExif(bytes, (dataStart, dataEnd) => {
			exifSegments += 1;
			const result = stripTiffGps(bytes, dataStart);
			gpsTags += result.gpsTags;
			gpsIfds += result.gpsIfds;
			rewritePngChunkCrc(bytes, dataStart, dataEnd);
		});
	} else {
		forEachWebpExif(bytes, (dataStart) => {
			exifSegments += 1;
			const result = stripTiffGps(bytes, dataStart);
			gpsTags += result.gpsTags;
			gpsIfds += result.gpsIfds;
		});
	}

	return {
		hadExif: exifSegments > 0,
		hadGps: gpsIfds > 0,
		gpsTagsRemoved: gpsTags,
		rewritten: gpsIfds > 0,
	};
}

/**
 * 只扫描、不修改：在副本上跑一遍剥离，把结果当扫描报告用。
 *
 * 供发布前复查（`assertPublishableBytes`）与前端展示「已剥离 N 项定位元数据」。
 */
export function scanExifGps(bytes: Buffer, extension: UploadExtension): ExifStripOutcome {
	return stripExifGps(Buffer.from(bytes), extension);
}

/**
 * 发布前断言：字节里不得再有任何 GPS 元数据。
 *
 * 这是「剥离前的原图不得进入 public/」的第二道防线——第一道是
 * `stripExifForPublish` 只写剥离后的字节，这一道在写盘后仍可复检。
 *
 * @throws {ValidationError} 仍能扫到 GPS 时以 `E_MAGIC` 拒绝。
 */
export function assertPublishableBytes(bytes: Buffer, extension: UploadExtension): void {
	const scan = scanExifGps(bytes, extension);
	if (scan.hadGps) {
		throw new ValidationError(EXIF_FAILURE_CODE, 'EXIF 定位元数据剥离失败');
	}
}

// ============================================================================
// 六、总入口
// ============================================================================

/** `validateUpload` 的入参。 */
export interface ValidateUploadInput {
	/** 文件字节。 */
	readonly bytes: Buffer;
	/** 用户提供的原始文件名；只用于取扩展名，不参与任何路径拼接。 */
	readonly originalName: string;
	/** 分段大小上限覆盖，测试用；缺省用 A02 共享契约表。 */
	readonly sizeLimits?: SizeLimits;
}

/** 四道闸全部通过后的结果。 */
export interface ValidateOutcome {
	/** 通过闸一的小写扩展名。 */
	readonly extension: UploadExtension;
	/** 文件字节数（剥离只改内容不改长度，故与输入一致）。 */
	readonly size: number;
	/** 闸四的处理结果。 */
	readonly exif: ExifStripOutcome;
	/**
	 * **允许继续流转的唯一字节**：与输入等长，图片的 GPS 元数据已清零。
	 * md / pdf 与输入内容相同（同一份副本）。原缓冲区不被修改。
	 */
	readonly cleanBytes: Buffer;
}

/**
 * 四道闸总入口（内存版，供单测与已持有字节的调用方使用）。
 *
 * 顺序固定为 扩展名 → 魔数 → 大小 → EXIF：前两道只看几十字节头部，成本恒定；
 * 大小闸排在魔数之后、EXIF 之前，保证不会为了剥离元数据而去解析一个超限文件。
 *
 * @throws {ValidationError} 任一道闸不过即抛，错误码见各类注释。
 */
export function validateUpload(input: ValidateUploadInput): ValidateOutcome {
	// 闸一
	const extension = checkExtension(input.originalName);

	// 闸二
	checkMagic(input.bytes, extension);

	// 闸三
	checkSize(input.bytes.byteLength, extension, input.sizeLimits);

	// 闸四：在副本上剥离，原缓冲区（对应 .staging 里的落盘文件）保持原样。
	const cleanBytes = Buffer.from(input.bytes);
	const exif = stripExifGps(cleanBytes, extension);

	// 剥离后复检文件头：清零只碰元数据区，容器签名必须仍然成立。
	// 若这一步失败，说明剥离逻辑自身有 bug——此时必须拒，而不是放行一个坏文件。
	checkMagic(cleanBytes, extension);
	if (exif.hadGps && scanExifGps(cleanBytes, extension).hadGps) {
		throw new ValidationError(EXIF_FAILURE_CODE, 'EXIF 定位元数据剥离失败');
	}

	return { extension, size: cleanBytes.byteLength, exif, cleanBytes };
}

/** `validateStoredFile` 的入参。 */
export interface ValidateStoredFileOptions {
	/** 待校验文件的绝对路径（A05 落盘的 `.staging/incoming/<uuid>`）。 */
	readonly path: string;
	/** 用户提供的原始文件名（取自 `UploadTask.originalName`，仅用于取扩展名）。 */
	readonly originalName: string;
	/**
	 * 读取上限；缺省用 A02 的请求体上限 32MB。
	 * 先用 stat 预检再读，避免把超大文件整体读进内存。
	 */
	readonly maxBytes?: number;
	/** 分段大小上限覆盖，测试用。 */
	readonly sizeLimits?: SizeLimits;
}

/**
 * 四道闸总入口（文件版）：读 `.staging/incoming/` 里的落盘文件并校验。
 *
 * 与 `validateUpload` 的分工：队列状态机（A07）在 `validating` 阶段拿到的是
 * `UploadTask`（只有元数据），字节要由本函数按 `storedName` 路径读回。
 *
 * @throws {ValidationError} 任一道闸不过即抛。
 */
export async function validateStoredFile(
	options: ValidateStoredFileOptions,
): Promise<ValidateOutcome> {
	const maxBytes = options.maxBytes ?? MAX_REQUEST_BODY_BYTES;
	const info = await stat(options.path);
	if (!info.isFile()) {
		throw new ValidationError('E_TYPE', '目标不是普通文件');
	}
	if (info.size > maxBytes) {
		throw new ValidationError('E_SIZE', `文件超过 ${maxBytes} 字节读取上限`);
	}
	const bytes = await readFile(options.path);
	return validateUpload({
		bytes,
		originalName: options.originalName,
		sizeLimits: options.sizeLimits,
	});
}

// ============================================================================
// 七、发布侧：唯一允许写 public/ 的通道
// ============================================================================

/** `stripExifForPublish` 的入参。 */
export interface StripForPublishOptions {
	/** 输入路径（staging 里的原件）。 */
	readonly inputPath: string;
	/** 输出路径（`public/img/<slug>/…`）。 */
	readonly outputPath: string;
	/**
	 * 显式扩展名。staging 文件名是 UUID、没有扩展名，无法从路径推断，
	 * 因此必须由调用方传入（来源是 `UploadTask.extension`）。
	 */
	readonly extension: UploadExtension;
}

/**
 * 读取 staging 原件 → 四道闸 → 剥离 GPS → **只把剥离后的字节**写到输出路径。
 *
 * 「剥离前的原图不得进入 public/」由本函数的形状保证：整个写盘动作只接触
 * `validateUpload` 返回的 `cleanBytes`，调用方没有任何参数能把原始字节送到
 * 输出路径。输入文件不被修改、不被删除。
 *
 * @throws {ValidationError} 任一道闸不过、或剥离后仍能扫到 GPS 时抛。
 */
export async function stripExifForPublish(
	options: StripForPublishOptions,
): Promise<ExifStripOutcome> {
	const bytes = await readFile(options.inputPath);
	const outcome = validateUpload({ bytes, originalName: `publish.${options.extension}` });
	await writeFileStripped(options.outputPath, outcome.cleanBytes, options.extension);
	return outcome.exif;
}

/** 写盘后复检：落盘再读回扫一次 GPS，确认磁盘上那一份也是干净的。 */
async function writeFileStripped(
	outputPath: string,
	cleanBytes: Buffer,
	extension: UploadExtension,
): Promise<void> {
	await writeFile(outputPath, cleanBytes);
	const onDisk = await readFile(outputPath);
	if (scanExifGps(onDisk, extension).hadGps) {
		throw new ValidationError(EXIF_FAILURE_CODE, 'EXIF 定位元数据剥离失败');
	}
}
