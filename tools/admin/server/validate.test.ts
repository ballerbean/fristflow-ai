/**
 * admin 文件校验四道闸与 EXIF 剥离测试（A08）
 *
 * 覆盖五类：
 *   1. 闸一 扩展名白名单——五个白名单成员通过，其余（含无扩展名、点结尾、
 *      大小写变体、双扩展名、HTML/SVG/EXE/ELF 伪装名）一律 E_TYPE。
 *   2. 闸二 魔数校验——**伪造魔数样本必须被拦**：ZIP/ELF/GIF/JPEG 改名成
 *      .png、.md；以及「扩展名匹配即通过」这一错误实现的反例。
 *   3. 闸三 大小限制——分段生效：图 ≤2MB、PDF ≤10MB、MD ≤512KB，
 *      含恰好等于上限（应通过）与超 1 字节（应拒绝）的边界。
 *   4. 闸四 EXIF 剥离——含 GPS 的合成 JPEG/PNG/WEBP 必须剥离定位元数据；
 *      剥离前原图不得进入 public/（由 stripExifForPublish 的写盘复检断言）；
 *      TIFF 结构无法解析时 fail-closed。
 *   5. 总入口——四道闸的顺序、cleanBytes 是唯一出口、错误只出码不出内容。
 *
 * 安全铁律 4：本文件所有输入均为**合成构造的字节**，不含任何真实工作内容、
 * 真实照片或真实坐标。GPS 坐标一律用 0x00/0x01 填充的假有理数。
 *
 * 运行方式：`node --test tools/admin/server/validate.test.ts`（Node 内置测试器，
 * 零新增依赖——AGENTS.md「不新增 npm 依赖」）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MAX_SIZE_BYTES_BY_EXTENSION, type UploadExtension } from '../shared/types.ts';
import {
	ValidationError,
	assertPublishableBytes,
	checkExtension,
	checkMagic,
	checkSize,
	detectFileKind,
	scanExifGps,
	stripExifForPublish,
	stripExifGps,
	validateStoredFile,
	validateUpload,
} from './validate.ts';

// ============================================================================
// 一、合成 fixture 构造器（全部虚构，无任何真实内容）
// ============================================================================

/** 合成 PNG 签名（真实 PNG 魔数，内容与任何真实图片无关）。 */
function pngHeader(): Buffer {
	return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
}

/**
 * 合成一个**结构完整**的 PNG：签名 + IHDR 块 + IEND 块。
 * IHDR 数据 13 字节，CRC 用测试侧独立实现算，保证与实现侧同多项式。
 */
function pngFile(): Buffer {
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(64, 0); // 宽
	ihdr.writeUInt32BE(64, 4); // 高
	ihdr[8] = 8; // 位深
	ihdr[9] = 6; // 颜色类型 RGBA
	const chunk = Buffer.alloc(4 + 4 + 13 + 4);
	chunk.writeUInt32BE(13, 0);
	Buffer.from('IHDR', 'latin1').copy(chunk, 4);
	ihdr.copy(chunk, 8);
	chunk.writeUInt32BE(crc32Of(chunk.subarray(4, 8 + 13)), 8 + 13);
	const iend = Buffer.from([
		0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
	]);
	return Buffer.concat([pngHeader(), chunk, iend]);
}

/** 在完整 PNG 后追加填充字节（用于构造「够大」的合法 PNG）。 */
function pngFileWithPadding(padding: number): Buffer {
	return Buffer.concat([pngFile(), Buffer.alloc(padding, 0x11)]);
}

/**
 * 合成 JPEG 头部：SOI(FFD8) + APP0(JFIF)。
 * APP0 段长度字段按规范写「载荷 14 + 长度字段 2 = 16」，载荷正好 14 字节。
 */
function jpegHeader(): Buffer {
	const app0Payload = Buffer.from([
		0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
	]);
	return Buffer.concat([
		Buffer.from([0xff, 0xd8]), // SOI
		Buffer.from([0xff, 0xe0, 0x00, 0x10]), // APP0 标记 + 段长 16
		app0Payload,
	]);
}

/**
 * 合成 WEBP：RIFF + 尺寸 + "WEBP" + VP8L 块（结构完整，无 EXIF）。
 * VP8L 块为 4 字节类型 + 4 字节小端长度 + 数据。
 */
function webpHeader(): Buffer {
	const vp8lData = Buffer.alloc(16, 0x2f);
	const chunk = Buffer.alloc(8 + vp8lData.length);
	Buffer.from('VP8L', 'latin1').copy(chunk, 0);
	chunk.writeUInt32LE(vp8lData.length, 4);
	vp8lData.copy(chunk, 8);
	const riff = Buffer.alloc(12 + chunk.length);
	Buffer.from('RIFF', 'latin1').copy(riff, 0);
	riff.writeUInt32LE(4 + chunk.length, 4);
	Buffer.from('WEBP', 'latin1').copy(riff, 8);
	chunk.copy(riff, 12);
	return riff;
}

/** 合成 PDF 头部。 */
function pdfHeader(): Buffer {
	return Buffer.from('%PDF-1.4\n', 'latin1');
}

/** 合成 ZIP（PK\x03\x04）——伪造魔数样本的「真实内容」。 */
function zipHeader(): Buffer {
	return Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
}

/** 合成 ELF（\x7fELF）——伪造魔数样本的「真实内容」。 */
function elfHeader(): Buffer {
	return Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]);
}

/** 合成 GIF89a 头。 */
function gifHeader(): Buffer {
	return Buffer.from('GIF89a', 'latin1');
}

/** 合成 UTF-8 文本（Markdown）。 */
function mdText(): string {
	return '# 合成标题\n\n合成正文，不含任何真实内容。\n';
}

/** 合成 GPS 坐标的有理数载荷（全零/全 1，不是真实坐标）。 */
function gpsRationalValue(littleEndian: boolean): Buffer {
	const buf = Buffer.alloc(8);
	if (littleEndian) {
		buf.writeUInt32LE(0, 0);
		buf.writeUInt32LE(1, 4);
	} else {
		buf.writeUInt32BE(0, 0);
		buf.writeUInt32BE(1, 4);
	}
	return buf;
}

/** GPSVersionID（4 个 BYTE，内联在 IFD 条目值字段里）。 */
function gpsVersionIdValue(): Buffer {
	return Buffer.from([0x02, 0x03, 0x00, 0x00]);
}

/**
 * 构造一段 TIFF，含 IFD0 + GPS IFD。
 *
 * 布局（偏移均为 TIFF 相对偏移）：
 *   0x00  字节序 + 42 + IFD0 偏移(8)
 *   IFD0  1 条 0x8825 条目，值字段指向 GPS IFD
 *   GPS IFD  3 个条目：GPSVersionID(内联) / GPSLatitudeRef(内联) /
 *          GPSLatitude(外部数据 → 三段有理数)
 * 返回容器缓冲与 GPS IFD 的绝对偏移，供测试断言清零结果。
 */
function buildTiffWithGps(littleEndian: boolean): { tiff: Buffer; gpsIfdOffset: number } {
	const byteOrder = littleEndian ? 'II' : 'MM';

	// ---- GPS IFD 的三个条目
	const gpsEntries: { tag: number; type: number; count: number; inline: Buffer | null }[] = [
		{ tag: 0x0000, type: 1, count: 4, inline: gpsVersionIdValue() }, // GPSVersionID
		{ tag: 0x0001, type: 2, count: 2, inline: Buffer.from('N\0', 'latin1') }, // GPSLatitudeRef
		{ tag: 0x0002, type: 5, count: 3, inline: null }, // GPSLatitude → 3 个 RATIONAL
	];
	const rationalBytes = Buffer.concat([
		gpsRationalValue(littleEndian),
		gpsRationalValue(littleEndian),
		gpsRationalValue(littleEndian),
	]);

	const ifd0Offset = 8;
	// IFD0：2 字节条目数 + 1 个 12 字节条目 + 4 字节 next 指针
	const gpsIfdOffset = ifd0Offset + 2 + 12 + 4;
	const gpsHeaderSize = 2 + gpsEntries.length * 12 + 4;
	const gpsExternalOffset = gpsIfdOffset + gpsHeaderSize;

	// ---- 拼 GPS IFD
	const gpsParts: Buffer[] = [];
	gpsParts.push(putU16(gpsEntries.length, littleEndian));
	for (const entry of gpsEntries) {
		const entryBuf = Buffer.alloc(12);
		putU16Into(entryBuf, 0, entry.tag, littleEndian);
		putU16Into(entryBuf, 2, entry.type, littleEndian);
		putU32Into(entryBuf, 4, entry.count, littleEndian);
		if (entry.inline !== null) {
			entry.inline.copy(entryBuf, 8);
		} else {
			// RATIONAL 总长 24 > 4，值字段存 TIFF 相对偏移
			putU32Into(entryBuf, 8, gpsExternalOffset, littleEndian);
		}
		gpsParts.push(entryBuf);
	}
	gpsParts.push(Buffer.alloc(4)); // next IFD = 0
	gpsParts.push(rationalBytes); // GPSLatitude 的外部数据
	const gpsBuffer = Buffer.concat(gpsParts);

	// ---- 拼 TIFF 头 + IFD0
	const head = Buffer.alloc(8);
	Buffer.from(byteOrder, 'latin1').copy(head, 0);
	// TIFF 魔数 42 本身按字节序写：小端 2A 00，大端 00 2A。
	putU16Into(head, 2, TIFF_MAGIC, littleEndian);
	putU32Into(head, 4, ifd0Offset, littleEndian);

	const ifd0 = Buffer.alloc(2 + 12 + 4);
	putU16Into(ifd0, 0, 1, littleEndian); // 条目数
	const gpsPointer = Buffer.alloc(12);
	putU16Into(gpsPointer, 0, TAG_GPS_IFD_POINTER, littleEndian);
	putU16Into(gpsPointer, 2, 4, littleEndian); // LONG
	putU32Into(gpsPointer, 4, 1, littleEndian);
	putU32Into(gpsPointer, 8, gpsIfdOffset, littleEndian);
	gpsPointer.copy(ifd0, 2);
	ifd0.writeUInt32LE(0, 14); // next IFD = 0（0 的字节序无关）

	return { tiff: Buffer.concat([head, ifd0, gpsBuffer]), gpsIfdOffset };
}

// ---------------------------------------------------------------- 字节序小工具

/** 按字节序写 2 字节，返回新缓冲。 */
function putU16(value: number, littleEndian: boolean): Buffer {
	const buf = Buffer.alloc(2);
	putU16Into(buf, 0, value, littleEndian);
	return buf;
}

function putU16Into(target: Buffer, offset: number, value: number, littleEndian: boolean): void {
	if (littleEndian) {
		target.writeUInt16LE(value, offset);
	} else {
		target.writeUInt16BE(value, offset);
	}
}

function putU32Into(target: Buffer, offset: number, value: number, littleEndian: boolean): void {
	if (littleEndian) {
		target.writeUInt32LE(value, offset);
	} else {
		target.writeUInt32BE(value, offset);
	}
}

/** TIFF 魔数（IFD 头第 3–4 字节）。 */
const TIFF_MAGIC = 42;

/** EXIF TIFF 里的 GPS IFD 指针标签。 */
const TAG_GPS_IFD_POINTER = 0x8825;

/** 把 TIFF 包成 JPEG 的 APP1-Exif 段，前后补 SOI 与 EOI。 */
function buildJpegWithGps(littleEndian: boolean): Buffer {
	const { tiff } = buildTiffWithGps(littleEndian);
	const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
	const segment = Buffer.alloc(2 + 2 + payload.length);
	segment[0] = 0xff;
	segment[1] = 0xe1; // APP1
	segment.writeUInt16BE(payload.length + 2, 2);
	payload.copy(segment, 4);
	return Buffer.concat([jpegHeader(), segment, Buffer.from([0xff, 0xd9])]);
}

/** 把 TIFF 包成 PNG 的 eXIf 块（PNG 块 = 4 字节长度 + 4 字节类型 + 数据 + 4 字节 CRC）。 */
function buildPngWithGps(littleEndian: boolean): Buffer {
	const { tiff } = buildTiffWithGps(littleEndian);
	const chunk = Buffer.alloc(4 + 4 + tiff.length + 4);
	chunk.writeUInt32BE(tiff.length, 0); // 长度字段只覆盖数据，不含长度/类型/CRC 自身
	Buffer.from('eXIf', 'latin1').copy(chunk, 4);
	tiff.copy(chunk, 8);
	// CRC 覆盖「块类型 + 块数据」
	const crc = crc32Of(chunk.subarray(4, 8 + tiff.length));
	chunk.writeUInt32BE(crc, 8 + tiff.length);
	// 尾随 IEND 块（长度 0、类型 IEND、CRC ae426082）
	const iend = Buffer.from([
		0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
	]);
	return Buffer.concat([pngHeader(), chunk, iend]);
}

/** 把 TIFF 包成 WEBP 的 EXIF 块（RIFF 容器，块为 "EXIF" + 4 字节小端长度 + 数据）。 */
function buildWebpWithGps(littleEndian: boolean): Buffer {
	const { tiff } = buildTiffWithGps(littleEndian);
	const chunk = Buffer.alloc(8 + tiff.length);
	Buffer.from('EXIF', 'latin1').copy(chunk, 0);
	chunk.writeUInt32LE(tiff.length, 4);
	tiff.copy(chunk, 8);
	const riffSize = 4 + chunk.length; // "WEBP" + 块
	const riff = Buffer.alloc(12 + chunk.length);
	Buffer.from('RIFF', 'latin1').copy(riff, 0);
	riff.writeUInt32LE(riffSize, 4);
	Buffer.from('WEBP', 'latin1').copy(riff, 8);
	chunk.copy(riff, 12);
	return riff;
}

/** 独立的 CRC-32 实现（测试侧，不 import 被测模块的内部表）。 */
function crc32Of(buffer: Buffer): number {
	let crc = 0xffffffff;
	for (const byte of buffer) {
		let c = (crc ^ byte) & 0xff;
		for (let k = 0; k < 8; k += 1) {
			c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		crc = (crc >>> 8) ^ c;
	}
	return (crc ^ 0xffffffff) >>> 0;
}

/** 一个无 EXIF 的合成 JPEG（只有 SOI + EOI）。 */
function plainJpeg(): Buffer {
	return Buffer.concat([jpegHeader(), Buffer.from([0xff, 0xd9])]);
}

/** 一个含 EXIF 但**无 GPS IFD** 的合成 TIFF（只有 DeviceModel 之类）。 */
function buildTiffWithoutGps(littleEndian: boolean): Buffer {
	const byteOrder = littleEndian ? 'II' : 'MM';
	const ifd0Offset = 8;
	const entries = [
		// ASCII 类型 count 4：'SYN' + NUL 正好 4 字节，内联在值字段里。
		// 注意 TIFF 规则：值 >4 字节必须外置，这里刻意保持在 4 字节内联边界内。
		{ tag: 0x0110, type: 2, count: 4, inline: Buffer.from('SYN\0', 'latin1') }, // Model
		// SHORT 类型 count 1：2 字节，内联在值字段里（剩余 2 字节补零）
		{ tag: 0x0112, type: 3, count: 1, inline: Buffer.from([0x01, 0x00, 0x00, 0x00]) }, // Orientation
	];
	const head = Buffer.alloc(8);
	Buffer.from(byteOrder, 'latin1').copy(head, 0);
	putU16Into(head, 2, TIFF_MAGIC, littleEndian);
	putU32Into(head, 4, ifd0Offset, littleEndian);
	const ifd0 = Buffer.alloc(2 + entries.length * 12 + 4);
	putU16Into(ifd0, 0, entries.length, littleEndian);
	entries.forEach((entry, index) => {
		const entryBuf = Buffer.alloc(12);
		putU16Into(entryBuf, 0, entry.tag, littleEndian);
		putU16Into(entryBuf, 2, entry.type, littleEndian);
		putU32Into(entryBuf, 4, entry.count, littleEndian);
		(entry.inline as Buffer).copy(entryBuf, 8);
		entryBuf.copy(ifd0, 2 + index * 12);
	});
	ifd0.writeUInt32LE(0, 2 + entries.length * 12); // 0 的字节序无关
	return Buffer.concat([head, ifd0]);
}

// ============================================================================
// 二、断言辅助
// ============================================================================

/** 捕获同步抛出的 ValidationError 并核对错误码。 */
function expectRejected(fn: () => unknown): ValidationError {
	let caught: unknown;
	try {
		fn();
	} catch (error) {
		caught = error;
	}
	assert.ok(caught instanceof ValidationError, `期望 ValidationError，实际 ${String(caught)}`);
	return caught;
}

/** 捕获异步抛出的 ValidationError 并核对错误码。 */
async function expectRejectedAsync(fn: () => Promise<unknown>): Promise<ValidationError> {
	let caught: unknown;
	try {
		await fn();
	} catch (error) {
		caught = error;
	}
	assert.ok(caught instanceof ValidationError, `期望 ValidationError，实际 ${String(caught)}`);
	return caught;
}

/** 缓冲区内是否仍能扫到 GPS 字节（含 GPSVersionID 的 02 03 00 00 签名形态）。 */
function hasGpsSignature(bytes: Buffer): boolean {
	// GPS IFD 指针标签 0x8825 的值字段被清零后，GPS IFD 头应全零。
	// 这里用「GPSVersionID 值 02 03 00 00 出现在 IFD 条目里」做启发式复检。
	for (let i = 0; i + 4 <= bytes.length; i += 1) {
		if (
			bytes[i] === 0x02 &&
			bytes[i + 1] === 0x03 &&
			bytes[i + 2] === 0x00 &&
			bytes[i + 3] === 0x00
		) {
			return true;
		}
	}
	return false;
}

/** 取 PNG 里 eXIf 块的数据区间。 */
function pngExifRange(bytes: Buffer): { start: number; end: number } {
	let cursor = 8;
	while (cursor + 8 <= bytes.length) {
		const length = bytes.readUInt32BE(cursor);
		const type = bytes.toString('latin1', cursor + 4, cursor + 8);
		const dataStart = cursor + 8;
		const dataEnd = dataStart + length;
		if (type === 'eXIf') {
			return { start: dataStart, end: dataEnd };
		}
		cursor = dataEnd + 4;
	}
	throw new Error('合成 PNG 里没有 eXIf 块');
}

// ============================================================================
// 三、闸一：扩展名白名单
// ============================================================================

test('闸一：五个白名单成员全部通过（含双点与大小写变体）', () => {
	assert.equal(checkExtension('合成图.png'), 'png');
	assert.equal(checkExtension('photo.jpg'), 'jpg');
	assert.equal(checkExtension('photo.JPG'), 'jpg');
	assert.equal(checkExtension('a.b.c.png'), 'png');
	assert.equal(checkExtension('doc.md'), 'md');
	assert.equal(checkExtension('pic.webp'), 'webp');
	assert.equal(checkExtension('file.PDF'), 'pdf');
	assert.equal(checkExtension('UPPER.PNG'), 'png');
});

test('闸一：非白名单扩展名一律 E_TYPE', () => {
	const samples = [
		'archive.zip',
		'program.exe',
		'script.js',
		'style.css',
		'page.html',
		'image.gif',
		'image.bmp',
		'image.tiff',
		'doc.docx',
		'data.json',
		'noextension',
		'trailingdot.',
		'',
		'   ',
	];
	for (const sample of samples) {
		assert.equal(expectRejected(() => checkExtension(sample)).code, 'E_TYPE', sample);
	}
});

test('闸一：点开头的文件名取的是末段扩展名（.hidden.png → png）', () => {
	// 扩展名取自「最后一个点」，与是否隐藏文件无关；隐藏属性不是扩展名闸的职责
	// （A05 的文件名净化已另行拒绝以点开头的原名，此处只验证扩展名提取本身）。
	assert.equal(checkExtension('.hidden.png'), 'png');
});

test('闸一：错误消息不含原始文件名（脱敏铁律）', () => {
	const error = expectRejected(() => checkExtension('涉密-内部客户名单.xlsx'));
	assert.ok(!error.message.includes('涉密'), 'message 不得回显文件名');
	assert.ok(!error.message.includes('xlsx'), 'message 不得回显扩展名');
});

// ============================================================================
// 四、闸二：魔数校验（伪造魔数必须被拦）
// ============================================================================

test('闸二：合法组合全部通过', () => {
	checkMagic(pngHeader(), 'png');
	checkMagic(jpegHeader(), 'jpg');
	checkMagic(webpHeader(), 'webp');
	checkMagic(pdfHeader(), 'pdf');
	checkMagic(Buffer.from(mdText(), 'utf8'), 'md');
});

test('闸二：伪造魔数样本——扩展名 .png 实为 ZIP/ELF/GIF/JPEG，全部 E_MAGIC', () => {
	// 这是本任务最核心的验收点：不接受「扩展名匹配即通过」。
	const forgeries: [string, Buffer][] = [
		['png', zipHeader()],
		['png', elfHeader()],
		['png', gifHeader()],
		['png', jpegHeader()],
		['png', pdfHeader()],
		['png', Buffer.from(mdText(), 'utf8')],
	];
	for (const [extension, bytes] of forgeries) {
		assert.equal(
			expectRejected(() => checkMagic(bytes, extension as UploadExtension)).code,
			'E_MAGIC',
			extension,
		);
	}
});

test('闸二：伪造魔数样本——扩展名 .md 实为 PNG/ELF/JPEG，全部 E_MAGIC', () => {
	const forgeries = [pngHeader(), elfHeader(), jpegHeader(), zipHeader()];
	for (const bytes of forgeries) {
		assert.equal(expectRejected(() => checkMagic(bytes, 'md')).code, 'E_MAGIC');
	}
});

test('闸二：伪造魔数样本——.jpg/.webp/.pdf 内容错配全部 E_MAGIC', () => {
	assert.equal(expectRejected(() => checkMagic(zipHeader(), 'jpg')).code, 'E_MAGIC');
	assert.equal(expectRejected(() => checkMagic(webpHeader(), 'jpg')).code, 'E_MAGIC');
	assert.equal(expectRejected(() => checkMagic(pngHeader(), 'webp')).code, 'E_MAGIC');
	assert.equal(expectRejected(() => checkMagic(jpegHeader(), 'webp')).code, 'E_MAGIC');
	assert.equal(expectRejected(() => checkMagic(pngHeader(), 'pdf')).code, 'E_MAGIC');
	assert.equal(expectRejected(() => checkMagic(mdBuffer(), 'pdf')).code, 'E_MAGIC');
});

test('闸二：空文件与纯 NUL 文件被拒（不属于任何白名单类型）', () => {
	assert.equal(expectRejected(() => checkMagic(Buffer.alloc(0), 'md')).code, 'E_MAGIC');
	assert.equal(expectRejected(() => checkMagic(Buffer.alloc(64, 0x00), 'md')).code, 'E_MAGIC');
	assert.equal(expectRejected(() => checkMagic(Buffer.alloc(0), 'png')).code, 'E_MAGIC');
});

test('闸二：PDF 头部允许前导垃圾（ISO 32000），超范围则拒', () => {
	const withJunk = Buffer.concat([
		Buffer.alloc(500, 0x20),
		pdfHeader(),
		Buffer.from('rest', 'latin1'),
	]);
	checkMagic(withJunk, 'pdf');
	const tooMuchJunk = Buffer.concat([Buffer.alloc(2000, 0x20), pdfHeader()]);
	assert.equal(expectRejected(() => checkMagic(tooMuchJunk, 'pdf')).code, 'E_MAGIC');
});

test('闸二：detectFileKind 的判定表（与扩展名无关）', () => {
	assert.equal(detectFileKind(pngHeader()), 'png');
	assert.equal(detectFileKind(jpegHeader()), 'jpeg');
	assert.equal(detectFileKind(webpHeader()), 'webp');
	assert.equal(detectFileKind(pdfHeader()), 'pdf');
	assert.equal(detectFileKind(mdBuffer()), 'text');
	assert.equal(detectFileKind(zipHeader()), 'binary');
	assert.equal(detectFileKind(elfHeader()), 'binary');
	assert.equal(detectFileKind(Buffer.alloc(0)), 'binary');
});

function mdBuffer(): Buffer {
	return Buffer.from(mdText(), 'utf8');
}

// ============================================================================
// 五、闸三：大小限制（分段生效）
// ============================================================================

test('闸三：分段阈值来自 A02 共享契约表', () => {
	assert.equal(MAX_SIZE_BYTES_BY_EXTENSION.png, 2 * 1024 * 1024);
	assert.equal(MAX_SIZE_BYTES_BY_EXTENSION.jpg, 2 * 1024 * 1024);
	assert.equal(MAX_SIZE_BYTES_BY_EXTENSION.webp, 2 * 1024 * 1024);
	assert.equal(MAX_SIZE_BYTES_BY_EXTENSION.pdf, 10 * 1024 * 1024);
	assert.equal(MAX_SIZE_BYTES_BY_EXTENSION.md, 512 * 1024);
});

test('闸三：恰好等于上限应通过（边界含端点）', () => {
	checkSize(MAX_SIZE_BYTES_BY_EXTENSION.png, 'png');
	checkSize(MAX_SIZE_BYTES_BY_EXTENSION.pdf, 'pdf');
	checkSize(MAX_SIZE_BYTES_BY_EXTENSION.md, 'md');
	checkSize(0, 'png');
});

test('闸三：超过上限 1 字节即拒（E_SIZE）', () => {
	assert.equal(
		expectRejected(() => checkSize(MAX_SIZE_BYTES_BY_EXTENSION.png + 1, 'png')).code,
		'E_SIZE',
	);
	assert.equal(
		expectRejected(() => checkSize(MAX_SIZE_BYTES_BY_EXTENSION.md + 1, 'md')).code,
		'E_SIZE',
	);
	assert.equal(
		expectRejected(() => checkSize(MAX_SIZE_BYTES_BY_EXTENSION.pdf + 1, 'pdf')).code,
		'E_SIZE',
	);
});

test('闸三：分段生效——同一字节数对不同扩展名判定不同', () => {
	// 1.5MB：图超限（>2MB? 否），这里用 3MB 让图超限但 MD 更早已超限
	const threeMib = 3 * 1024 * 1024;
	assert.equal(expectRejected(() => checkSize(threeMib, 'png')).code, 'E_SIZE');
	assert.equal(expectRejected(() => checkSize(threeMib, 'md')).code, 'E_SIZE');
	// 512KB：MD 恰好通过，图也通过——说明阈值确实是分段的而非一刀切
	checkSize(512 * 1024, 'md');
	checkSize(512 * 1024, 'png');
	// 600KB：MD 超限，图通过
	assert.equal(expectRejected(() => checkSize(600 * 1024, 'md')).code, 'E_SIZE');
	checkSize(600 * 1024, 'png');
});

test('闸三：可注入更小阈值（测试与调优入口）', () => {
	const limits = { md: 10 };
	checkSize(10, 'md', limits);
	assert.equal(expectRejected(() => checkSize(11, 'md', limits)).code, 'E_SIZE');
});

test('闸三：错误消息只含扩展名与阈值，不含文件内容', () => {
	const error = expectRejected(() => checkSize(999, 'md', { md: 10 }));
	assert.match(error.message, /md/);
	assert.ok(!error.message.includes('合成'), '不得回显内容');
});

// ============================================================================
// 六、闸四：EXIF 剥离
// ============================================================================

test('闸四：含 GPS 的合成 JPEG（小端）必须剥离定位元数据', () => {
	const original = buildJpegWithGps(true);
	const outcome = stripExifGps(Buffer.from(original), 'jpg');
	assert.equal(outcome.hadExif, true);
	assert.equal(outcome.hadGps, true);
	assert.ok(outcome.gpsTagsRemoved >= 3, `应剥离 GPS 标签，实际 ${outcome.gpsTagsRemoved}`);
	assert.equal(outcome.rewritten, true);

	// 剥离后：GPS IFD 指针标签值字段与 GPS IFD 区段全零
	const stripped = Buffer.from(original);
	stripExifGps(stripped, 'jpg');
	assert.equal(scanExifGps(stripped, 'jpg').hadGps, false);
	assert.equal(hasGpsSignature(stripped), false, 'GPSVersionID 签名不得残留');
	// 容器结构仍然完整（SOI/EOI 未被动过）
	assert.equal(stripped[0], 0xff);
	assert.equal(stripped[1], 0xd8);
	assert.equal(stripped[stripped.length - 2], 0xff);
	assert.equal(stripped[stripped.length - 1], 0xd9);
	// 剥离不改长度
	assert.equal(stripped.length, original.length);
});

test('闸四：含 GPS 的合成 JPEG（大端 MM）同样剥离', () => {
	const original = buildJpegWithGps(false);
	const stripped = Buffer.from(original);
	const outcome = stripExifGps(stripped, 'jpg');
	assert.equal(outcome.hadGps, true);
	assert.equal(scanExifGps(stripped, 'jpg').hadGps, false);
	assert.equal(hasGpsSignature(stripped), false);
});

test('闸四：含 GPS 的合成 PNG 必须剥离，且 eXIf 块 CRC 被重算', () => {
	const original = buildPngWithGps(true);
	const range = pngExifRange(original);
	const beforeCrc = original.readUInt32BE(range.end);

	const stripped = Buffer.from(original);
	const outcome = stripExifGps(stripped, 'png');
	assert.equal(outcome.hadExif, true);
	assert.equal(outcome.hadGps, true);

	// 剥离后 GPS 全零，且 CRC 已重算（否则 PNG 解码器可能丢弃整块）
	assert.equal(scanExifGps(stripped, 'png').hadGps, false);
	assert.equal(hasGpsSignature(stripped), false);
	const afterCrc = stripped.readUInt32BE(range.end);
	assert.notEqual(afterCrc, beforeCrc, '清零后 CRC 必须更新');
	assert.equal(afterCrc, crc32Of(stripped.subarray(range.start - 4, range.end)), 'CRC 应为重算值');
	// 长度与块长不变
	assert.equal(stripped.length, original.length);
});

test('闸四：含 GPS 的合成 WEBP 必须剥离', () => {
	const original = buildWebpWithGps(true);
	const stripped = Buffer.from(original);
	const outcome = stripExifGps(stripped, 'webp');
	assert.equal(outcome.hadGps, true);
	assert.equal(scanExifGps(stripped, 'webp').hadGps, false);
	assert.equal(hasGpsSignature(stripped), false);
	// RIFF/WEBP 头未被破坏
	assert.equal(stripped.toString('latin1', 0, 4), 'RIFF');
	assert.equal(stripped.toString('latin1', 8, 12), 'WEBP');
});

test('闸四：无 GPS 的合成 EXIF 保持原样（rewritten=false）', () => {
	const tiff = buildTiffWithoutGps(true);
	const jpeg = Buffer.concat([
		jpegHeader(),
		(() => {
			const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
			const segment = Buffer.alloc(2 + 2 + payload.length);
			segment[0] = 0xff;
			segment[1] = 0xe1;
			segment.writeUInt16BE(payload.length + 2, 2);
			payload.copy(segment, 4);
			return segment;
		})(),
		Buffer.from([0xff, 0xd9]),
	]);

	const outcome = stripExifGps(Buffer.from(jpeg), 'jpg');
	assert.equal(outcome.hadExif, true);
	assert.equal(outcome.hadGps, false);
	assert.equal(outcome.gpsTagsRemoved, 0);
	assert.equal(outcome.rewritten, false);
	// 无 GPS 时输出与输入逐字节相同
	const copy = Buffer.from(jpeg);
	stripExifGps(copy, 'jpg');
	assert.ok(copy.equals(jpeg), '无 GPS 时不得改写任何字节');
});

test('闸四：完全无 EXIF 的图片返回 no-op，字节不变', () => {
	for (const [bytes, extension] of [
		[plainJpeg(), 'jpg'],
		[pngFile(), 'png'],
		[webpHeader(), 'webp'],
	] as const) {
		const copy = Buffer.from(bytes);
		const outcome = stripExifGps(copy, extension);
		assert.equal(outcome.hadExif, false);
		assert.equal(outcome.hadGps, false);
		assert.ok(copy.equals(bytes));
	}
});

test('闸四：md 与 pdf 无 EXIF 概念，直接 no-op', () => {
	const md = mdBuffer();
	assert.deepEqual(stripExifGps(Buffer.from(md), 'md'), {
		hadExif: false,
		hadGps: false,
		gpsTagsRemoved: 0,
		rewritten: false,
	});
	const pdf = pdfHeader();
	assert.deepEqual(stripExifGps(Buffer.from(pdf), 'pdf'), {
		hadExif: false,
		hadGps: false,
		gpsTagsRemoved: 0,
		rewritten: false,
	});
});

test('闸四：EXIF 结构无法解析时 fail-closed（拒而非放行）', () => {
	// APP1-Exif 段里的 TIFF 字节序标记是垃圾 → 拒
	const badTiff = Buffer.from('XX\u003a\u0000\u0000\u0000\u0008\u0000\u0000', 'latin1');
	const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), badTiff]);
	const segment = Buffer.alloc(2 + 2 + payload.length);
	segment[0] = 0xff;
	segment[1] = 0xe1;
	segment.writeUInt16BE(payload.length + 2, 2);
	payload.copy(segment, 4);
	const broken = Buffer.concat([jpegHeader(), segment, Buffer.from([0xff, 0xd9])]);

	assert.equal(expectRejected(() => stripExifGps(Buffer.from(broken), 'jpg')).code, 'E_MAGIC');
});

test('闸四：EXIF TIFF 魔数非法时 fail-closed', () => {
	const tiff = Buffer.from('II*\u0000\u0000\u0008\u0000\u0000', 'latin1'); // 42 写成 0
	const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
	const segment = Buffer.alloc(2 + 2 + payload.length);
	segment[0] = 0xff;
	segment[1] = 0xe1;
	segment.writeUInt16BE(payload.length + 2, 2);
	payload.copy(segment, 4);
	const broken = Buffer.concat([jpegHeader(), segment, Buffer.from([0xff, 0xd9])]);
	assert.equal(expectRejected(() => stripExifGps(Buffer.from(broken), 'jpg')).code, 'E_MAGIC');
});

test('闸四：GPS IFD 指针指向越界地址时 fail-closed', () => {
	const { tiff } = buildTiffWithGps(true);
	const tampered = Buffer.from(tiff);
	// IFD0 的 0x8825 条目值字段在 TIFF 相对偏移 8+2+8 = 18
	tampered.writeUInt32LE(0xffff, 18);
	const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tampered]);
	const segment = Buffer.alloc(2 + 2 + payload.length);
	segment[0] = 0xff;
	segment[1] = 0xe1;
	segment.writeUInt16BE(payload.length + 2, 2);
	payload.copy(segment, 4);
	const broken = Buffer.concat([jpegHeader(), segment, Buffer.from([0xff, 0xd9])]);
	assert.equal(expectRejected(() => stripExifGps(Buffer.from(broken), 'jpg')).code, 'E_MAGIC');
});

test('闸四：assertPublishableBytes 对仍含 GPS 的字节抛错', () => {
	const withGps = buildJpegWithGps(true);
	assert.equal(
		expectRejected(() => assertPublishableBytes(Buffer.from(withGps), 'jpg')).code,
		'E_MAGIC',
	);
	// 剥离后则通过
	const stripped = Buffer.from(withGps);
	stripExifGps(stripped, 'jpg');
	assert.doesNotThrow(() => assertPublishableBytes(stripped, 'jpg'));
});

// ============================================================================
// 七、总入口 validateUpload
// ============================================================================

test('总入口：合法合成 PNG 四闸全过，cleanBytes 与输入等长', () => {
	const bytes = pngFileWithPadding(1024);
	const outcome = validateUpload({ bytes, originalName: '合成图.png' });
	assert.equal(outcome.extension, 'png');
	assert.equal(outcome.size, bytes.byteLength);
	assert.equal(outcome.exif.hadExif, false);
	assert.equal(outcome.cleanBytes.byteLength, bytes.byteLength);
	// 原缓冲区不被修改（validateUpload 在副本上剥离）
	assert.ok(bytes.equals(pngFileWithPadding(1024)));
});

test('总入口：合法合成 MD 四闸全过', () => {
	const bytes = mdBuffer();
	const outcome = validateUpload({ bytes, originalName: '合成笔记.md' });
	assert.equal(outcome.extension, 'md');
	assert.equal(outcome.exif.rewritten, false);
	assert.ok(outcome.cleanBytes.equals(bytes));
});

test('总入口：含 GPS 的合成 JPEG 通过四闸，cleanBytes 已剥离', () => {
	const bytes = buildJpegWithGps(true);
	const outcome = validateUpload({ bytes, originalName: '合成照片.jpg' });
	assert.equal(outcome.extension, 'jpg');
	assert.equal(outcome.exif.hadGps, true);
	assert.equal(scanExifGps(outcome.cleanBytes, 'jpg').hadGps, false, 'cleanBytes 必须已剥离');
	assert.equal(hasGpsSignature(outcome.cleanBytes), false);
	// 原输入仍是带 GPS 的（staging 原件不动）
	assert.equal(scanExifGps(bytes, 'jpg').hadGps, true);
});

test('总入口：闸的短路顺序——类型错时连大小都不看', () => {
	// 一个超大的 .zip：先被闸一拦下（E_TYPE），不会走到闸三
	const huge = Buffer.concat([
		zipHeader(),
		Buffer.alloc(MAX_SIZE_BYTES_BY_EXTENSION.png + 10, 0x00),
	]);
	assert.equal(
		expectRejected(() => validateUpload({ bytes: huge, originalName: 'x.zip' })).code,
		'E_TYPE',
	);
});

test('总入口：魔数错时不会走到大小闸', () => {
	const huge = Buffer.concat([
		zipHeader(),
		Buffer.alloc(MAX_SIZE_BYTES_BY_EXTENSION.png + 10, 0x00),
	]);
	assert.equal(
		expectRejected(() => validateUpload({ bytes: huge, originalName: 'x.png' })).code,
		'E_MAGIC',
	);
});

test('总入口：大小超限走 E_SIZE', () => {
	const bytes = Buffer.concat([
		pngHeader(),
		Buffer.alloc(MAX_SIZE_BYTES_BY_EXTENSION.png + 1, 0x00),
	]);
	assert.equal(
		expectRejected(() => validateUpload({ bytes, originalName: 'x.png' })).code,
		'E_SIZE',
	);
});

test('总入口：ValidationError.toApiError 给出合法信封（code + category）', () => {
	const error = expectRejected(() => checkExtension('x.zip'));
	const apiError = error.toApiError();
	assert.equal(apiError.code, 'E_TYPE');
	assert.equal(apiError.category, 'validation');
	assert.equal(typeof apiError.message, 'string');
});

// ============================================================================
// 八、文件版入口 validateStoredFile 与发布通道 stripExifForPublish
// ============================================================================

test('文件版：.staging 里的合成文件可校验（合法/伪造/超限三条路径）', async () => {
	const base = await mkdtemp(join(tmpdir(), 'a08-validate-'));
	try {
		const goodPath = join(base, 'good.png');
		await writeFile(goodPath, pngFileWithPadding(512));
		const good = await validateStoredFile({ path: goodPath, originalName: '合成图.png' });
		assert.equal(good.extension, 'png');

		const forgedPath = join(base, 'forged.png');
		await writeFile(forgedPath, zipHeader());
		const forged = await expectRejectedAsync(() =>
			validateStoredFile({ path: forgedPath, originalName: '合成图.png' }),
		);
		assert.equal(forged.code, 'E_MAGIC');

		const bigPath = join(base, 'big.md');
		await writeFile(bigPath, Buffer.alloc(MAX_SIZE_BYTES_BY_EXTENSION.md + 1, 0x61));
		const big = await expectRejectedAsync(() =>
			validateStoredFile({ path: bigPath, originalName: '合成笔记.md' }),
		);
		assert.equal(big.code, 'E_SIZE');
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});

test('文件版：读取上限先于大小闸生效（超 32MB 的合法 PNG → E_SIZE）', async () => {
	const base = await mkdtemp(join(tmpdir(), 'a08-validate-'));
	try {
		const path = join(base, 'huge.png');
		// 内容合法但超过读取上限；用小 maxBytes 注入以模拟
		await writeFile(path, pngFileWithPadding(4096));
		const error = await expectRejectedAsync(() =>
			validateStoredFile({ path, originalName: 'x.png', maxBytes: 1024 }),
		);
		assert.equal(error.code, 'E_SIZE');
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});

test('发布通道：stripExifForPublish 只写剥离后的字节（原图不进 public/）', async () => {
	const base = await mkdtemp(join(tmpdir(), 'a08-publish-'));
	try {
		const inputPath = join(base, 'incoming-uuid');
		const outputPath = join(base, 'public-img-slug.jpg');
		const withGps = buildJpegWithGps(true);
		await writeFile(inputPath, withGps);

		const outcome = await stripExifForPublish({
			inputPath,
			outputPath,
			extension: 'jpg',
		});
		assert.equal(outcome.hadGps, true, '应报告剥离了 GPS');

		// 落盘的那一份必须已剥离
		const written = await readFile(outputPath);
		assert.equal(scanExifGps(written, 'jpg').hadGps, false, 'public/ 里的图不得含 GPS');
		assert.equal(hasGpsSignature(written), false);
		assert.equal(written.length, withGps.length);

		// staging 原件保持原样（不被修改、不被删除）
		const original = await readFile(inputPath);
		assert.ok(original.equals(withGps), 'staging 原件必须保持原样');
		assert.equal(scanExifGps(original, 'jpg').hadGps, true);
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});

test('发布通道：伪造魔数不得进入 public/（不写任何文件）', async () => {
	const base = await mkdtemp(join(tmpdir(), 'a08-publish-'));
	try {
		const inputPath = join(base, 'incoming-uuid');
		const outputPath = join(base, 'public-img.png');
		await writeFile(inputPath, zipHeader());

		const error = await expectRejectedAsync(() =>
			stripExifForPublish({ inputPath, outputPath, extension: 'png' }),
		);
		assert.equal(error.code, 'E_MAGIC');
		await assert.rejects(() => readFile(outputPath), '不得写出任何文件');
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});

test('发布通道：PNG 含 GPS 时落盘件 CRC 正确且无 GPS', async () => {
	const base = await mkdtemp(join(tmpdir(), 'a08-publish-'));
	try {
		const inputPath = join(base, 'incoming-uuid');
		const outputPath = join(base, 'public-img.png');
		await writeFile(inputPath, buildPngWithGps(false));

		await stripExifForPublish({ inputPath, outputPath, extension: 'png' });
		const written = await readFile(outputPath);
		const range = pngExifRange(written);
		assert.equal(
			written.readUInt32BE(range.end),
			crc32Of(written.subarray(range.start - 4, range.end)),
		);
		assert.equal(scanExifGps(written, 'png').hadGps, false);
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});

test('发布通道：md 直通（无 EXIF 概念，字节原样落盘）', async () => {
	const base = await mkdtemp(join(tmpdir(), 'a08-publish-'));
	try {
		const inputPath = join(base, 'incoming-uuid');
		const outputPath = join(base, 'public-note.md');
		const text = Buffer.from(mdText(), 'utf8');
		await writeFile(inputPath, text);

		const outcome = await stripExifForPublish({
			inputPath,
			outputPath,
			extension: 'md',
		});
		assert.deepEqual(outcome, {
			hadExif: false,
			hadGps: false,
			gpsTagsRemoved: 0,
			rewritten: false,
		});
		const written = await readFile(outputPath);
		assert.ok(written.equals(text));
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});

// ============================================================================
// 九、磁盘 fixture 回归（tests/fixtures/admin/）
// ============================================================================

/**
 * 磁盘 fixture 的用途是「人工排查 + CI 复现 + A09/A13 复用」，因此这里逐类读回
 * 并断言四道闸的判定与 fixture 的命名一致。若哪天 fixture 生成器与 validate.ts
 * 漂移（例如 TIFF 字节序写错），本节会先失败。
 */
test('磁盘 fixture：valid/ 全部四闸通过', async () => {
	const dir = fixtureDir('valid');
	for (const [fileName, extension] of [
		['synthetic-note.md', 'md'],
		['synthetic-image.png', 'png'],
		['synthetic-photo.jpg', 'jpg'],
		['synthetic-photo.webp', 'webp'],
		['synthetic-doc.pdf', 'pdf'],
	] as const) {
		const bytes = await readFile(join(dir, fileName));
		const outcome = validateUpload({ bytes, originalName: fileName });
		assert.equal(outcome.extension, extension, fileName);
		assert.equal(outcome.exif.hadExif, false, fileName);
	}
});

test('磁盘 fixture：forged/ 全部被闸二拦下（E_MAGIC）', async () => {
	const forged = [
		'forged/png-actually-zip.png',
		'forged/png-actually-elf.png',
		'forged/png-actually-gif.png',
		'forged/png-actually-jpeg.png',
		'forged/png-actually-pe.png',
		'forged/md-actually-png.md',
		'md-actually-elf.md',
		'jpg-actually-zip.jpg',
		'webp-actually-png.webp',
		'pdf-actually-png.pdf',
	];
	for (const relativePath of forged) {
		const bytes = await readFile(join(FIXTURES_DIR, relativePath));
		const error = expectRejected(() =>
			validateUpload({ bytes, originalName: relativePath.split('/').pop() ?? relativePath }),
		);
		assert.equal(error.code, 'E_MAGIC', relativePath);
	}
});

test('磁盘 fixture：gps/ 全部检出 GPS 且可剥离', async () => {
	const gpsFiles: [string, UploadExtension][] = [
		['gps/synthetic-gps-photo.jpg', 'jpg'],
		['gps/synthetic-gps-photo-be.jpg', 'jpg'],
		['gps/synthetic-gps-image.png', 'png'],
		['gps/synthetic-gps-image-be.png', 'png'],
		['gps/synthetic-gps-image.webp', 'webp'],
	];
	for (const [relativePath, extension] of gpsFiles) {
		const bytes = await readFile(join(FIXTURES_DIR, relativePath));
		// 剥离前：能扫到 GPS
		assert.equal(scanExifGps(Buffer.from(bytes), extension).hadGps, true, relativePath);
		// 剥离后：扫不到，且容器头未被破坏
		const outcome = validateUpload({
			bytes,
			originalName: relativePath.split('/').pop() ?? relativePath,
		});
		assert.equal(outcome.exif.hadGps, true, relativePath);
		assert.equal(scanExifGps(outcome.cleanBytes, extension).hadGps, false, relativePath);
		assert.equal(
			detectFileKind(outcome.cleanBytes.subarray(0, 12)) !== 'binary',
			true,
			relativePath,
		);
		assert.equal(outcome.cleanBytes.byteLength, bytes.byteLength, relativePath);
	}
});

test('磁盘 fixture：clean/ 无 GPS，剥离不改写任何字节', async () => {
	const cleanFiles = [
		'clean/synthetic-clean-photo.jpg',
		'clean/synthetic-clean-image.png',
		'clean/synthetic-clean-image.webp',
	];
	for (const relativePath of cleanFiles) {
		const bytes = await readFile(join(FIXTURES_DIR, relativePath));
		const outcome = validateUpload({
			bytes,
			originalName: relativePath.split('/').pop() ?? relativePath,
		});
		assert.equal(outcome.exif.hadGps, false, relativePath);
		assert.equal(outcome.exif.rewritten, false, relativePath);
		assert.ok(outcome.cleanBytes.equals(bytes), relativePath);
	}
});

test('磁盘 fixture：oversize/ 在注入阈值后走 E_SIZE', async () => {
	const md = await readFile(join(FIXTURES_DIR, 'oversize/md-just-over.md'));
	assert.equal(md.byteLength, 1024);
	// 阈值取 1023（文件 1024 字节 > 1023）→ E_SIZE；验证阈值是注入的而非硬编码
	assert.equal(
		expectRejected(() =>
			validateUpload({ bytes: md, originalName: 'x.md', sizeLimits: { md: 1023 } }),
		).code,
		'E_SIZE',
	);
	// 阈值取 1024（恰好等于）→ 通过，说明判定用的是「>」而非「>=」
	const outcome = validateUpload({ bytes: md, originalName: 'x.md', sizeLimits: { md: 1024 } });
	assert.equal(outcome.extension, 'md');
	// 默认阈值下同一文件也合法（512KB 远大于 1KB）
	assert.equal(validateUpload({ bytes: md, originalName: 'x.md' }).extension, 'md');
});

/** fixture 目录：`<cwd>/tests/fixtures/admin`。 */
const FIXTURES_DIR = join(process.cwd(), 'tests', 'fixtures', 'admin');

function fixtureDir(sub: string): string {
	return join(FIXTURES_DIR, sub);
}
