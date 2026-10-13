/**
 * admin 四道闸合成 fixture 生成器（A08 交付物二）
 *
 * 用途：把 `tools/admin/server/validate.test.ts` 里的 fixture 构造器固化成
 * **磁盘文件**，供人工排查、CI 复现与后续任务（A09/A13）复用，避免各处
 * 重写一份字节序逻辑。
 *
 * 安全铁律 4：产出**全部为合成数据**，不含任何真实照片、真实坐标、真实文件名。
 * GPS 有理数一律填 0/1 的假值；文本一律为虚构句子。
 *
 * 运行：`node --experimental-strip-types tools/admin/server/fixtures.admin.ts`
 *      （或先 `npm run test:admin` 跑单测，再用本脚本落盘）
 * 产出目录：`tests/fixtures/admin/`
 *
 * 与 upload.test.ts 的关系：A05 的 fixture 是「合成 Markdown 字符串」，
 * 本目录的 fixture 是「合成二进制容器」——两者互不重叠，可同时存在。
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// ---------------------------------------------------------------- 字节序工具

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

/** CRC-32（ISO-HDLC，与 PNG/zlib 同一多项式）。 */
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

// ---------------------------------------------------------------- 容器构造

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TIFF_MAGIC = 42;
const TAG_GPS_IFD_POINTER = 0x8825;

/** 结构完整的无 EXIF PNG（IHDR + IEND）。 */
function pngFile(): Buffer {
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(64, 0);
	ihdr.writeUInt32BE(64, 4);
	ihdr[8] = 8;
	ihdr[9] = 6;
	const chunk = Buffer.alloc(4 + 4 + 13 + 4);
	chunk.writeUInt32BE(13, 0);
	Buffer.from('IHDR', 'latin1').copy(chunk, 4);
	ihdr.copy(chunk, 8);
	chunk.writeUInt32BE(crc32Of(chunk.subarray(4, 8 + 13)), 8 + 13);
	const iend = Buffer.from([
		0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
	]);
	return Buffer.concat([PNG_SIGNATURE, chunk, iend]);
}

/** JPEG 头部：SOI + APP0(JFIF)。 */
function jpegHeader(): Buffer {
	const payload = Buffer.from([
		0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
	]);
	return Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from([0xff, 0xe0, 0x00, 0x10]), payload]);
}

/** 结构完整的无 EXIF WEBP（RIFF + VP8L）。 */
function webpFile(): Buffer {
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

function pdfFile(): Buffer {
	return Buffer.from('%PDF-1.4\n% 合成 PDF，仅含头部，无真实内容\n', 'latin1');
}

/** 含 GPS IFD 的合成 TIFF（II/MM 两种字节序）。 */
function tiffWithGps(littleEndian: boolean): Buffer {
	const byteOrder = littleEndian ? 'II' : 'MM';
	const gpsEntries = [
		{ tag: 0x0000, type: 1, count: 4, inline: Buffer.from([0x02, 0x03, 0x00, 0x00]) }, // GPSVersionID
		{ tag: 0x0001, type: 2, count: 2, inline: Buffer.from('N\0', 'latin1') }, // GPSLatitudeRef
		{ tag: 0x0002, type: 5, count: 3, inline: null }, // GPSLatitude → 外部
	];
	const rational = (() => {
		const b = Buffer.alloc(8);
		putU32Into(b, 0, 0, littleEndian);
		putU32Into(b, 4, 1, littleEndian);
		return b;
	})();
	const rationalBytes = Buffer.concat([rational, rational, rational]);

	const ifd0Offset = 8;
	const gpsIfdOffset = ifd0Offset + 2 + 12 + 4;
	const gpsExternalOffset = gpsIfdOffset + 2 + gpsEntries.length * 12 + 4;

	const entryCount = Buffer.alloc(2);
	putU16Into(entryCount, 0, gpsEntries.length, littleEndian);
	const gpsParts: Buffer[] = [entryCount];
	for (const entry of gpsEntries) {
		const b = Buffer.alloc(12);
		putU16Into(b, 0, entry.tag, littleEndian);
		putU16Into(b, 2, entry.type, littleEndian);
		putU32Into(b, 4, entry.count, littleEndian);
		if (entry.inline !== null) {
			entry.inline.copy(b, 8);
		} else {
			putU32Into(b, 8, gpsExternalOffset, littleEndian);
		}
		gpsParts.push(b);
	}
	gpsParts.push(Buffer.alloc(4)); // next IFD = 0
	gpsParts.push(rationalBytes);

	const head = Buffer.alloc(8);
	Buffer.from(byteOrder, 'latin1').copy(head, 0);
	putU16Into(head, 2, TIFF_MAGIC, littleEndian);
	putU32Into(head, 4, ifd0Offset, littleEndian);
	const ifd0 = Buffer.alloc(18);
	putU16Into(ifd0, 0, 1, littleEndian);
	putU16Into(ifd0, 2, TAG_GPS_IFD_POINTER, littleEndian);
	putU16Into(ifd0, 4, 4, littleEndian); // LONG
	putU32Into(ifd0, 6, 1, littleEndian);
	putU32Into(ifd0, 10, gpsIfdOffset, littleEndian);
	putU32Into(ifd0, 14, 0, littleEndian); // next IFD = 0

	return Buffer.concat([head, ifd0, ...gpsParts]);
}

/** 把 TIFF 包成 JPEG 的 APP1-Exif 段。 */
function jpegWithGps(littleEndian: boolean): Buffer {
	const tiff = tiffWithGps(littleEndian);
	const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
	const segment = Buffer.alloc(4 + payload.length);
	segment[0] = 0xff;
	segment[1] = 0xe1;
	segment.writeUInt16BE(payload.length + 2, 2);
	payload.copy(segment, 4);
	return Buffer.concat([jpegHeader(), segment, Buffer.from([0xff, 0xd9])]);
}

/** 把 TIFF 包成 PNG 的 eXIf 块（CRC 正确）。 */
function pngWithGps(littleEndian: boolean): Buffer {
	const tiff = tiffWithGps(littleEndian);
	const chunk = Buffer.alloc(4 + 4 + tiff.length + 4);
	chunk.writeUInt32BE(tiff.length, 0);
	Buffer.from('eXIf', 'latin1').copy(chunk, 4);
	tiff.copy(chunk, 8);
	chunk.writeUInt32BE(crc32Of(chunk.subarray(4, 8 + tiff.length)), 8 + tiff.length);
	const iend = Buffer.from([
		0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
	]);
	return Buffer.concat([PNG_SIGNATURE, chunk, iend]);
}

/** 把 TIFF 包成 WEBP 的 EXIF 块。 */
function webpWithGps(littleEndian: boolean): Buffer {
	const tiff = tiffWithGps(littleEndian);
	const chunk = Buffer.alloc(8 + tiff.length);
	Buffer.from('EXIF', 'latin1').copy(chunk, 0);
	chunk.writeUInt32LE(tiff.length, 4);
	tiff.copy(chunk, 8);
	const riff = Buffer.alloc(12 + chunk.length);
	Buffer.from('RIFF', 'latin1').copy(riff, 0);
	riff.writeUInt32LE(4 + chunk.length, 4);
	Buffer.from('WEBP', 'latin1').copy(riff, 8);
	chunk.copy(riff, 12);
	return riff;
}

// ---------------------------------------------------------------- 伪造魔数样本

const ZIP_HEADER = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
const ELF_HEADER = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]);
const GIF_HEADER = Buffer.from('GIF89a', 'latin1');
const PE_HEADER = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);

// ---------------------------------------------------------------- 落盘

/** fixture 清单：相对路径 → 字节。命名即预期结果，人一眼能看出用途。 */
function buildFixtures(): Record<string, Buffer> {
	const pngPadding = 1024;
	return {
		// ---- 合法样本（应四闸全过）
		'valid/synthetic-note.md': Buffer.from(
			'# 合成标题\n\n合成正文，全部虚构，不含任何真实内容。\n',
			'utf8',
		),
		'valid/synthetic-image.png': Buffer.concat([pngFile(), Buffer.alloc(pngPadding, 0x11)]),
		'valid/synthetic-photo.jpg': jpegHeader(),
		'valid/synthetic-photo.webp': webpFile(),
		'valid/synthetic-doc.pdf': pdfFile(),

		// ---- 伪造魔数样本（应 E_MAGIC）
		'forged/png-actually-zip.png': ZIP_HEADER,
		'forged/png-actually-elf.png': ELF_HEADER,
		'forged/png-actually-gif.png': GIF_HEADER,
		'forged/png-actually-jpeg.png': jpegHeader(),
		'forged/md-actually-png.md': Buffer.concat([PNG_SIGNATURE, Buffer.alloc(64, 0x11)]),
		'md-actually-elf.md': ELF_HEADER,
		'jpg-actually-zip.jpg': ZIP_HEADER,
		'webp-actually-png.webp': PNG_SIGNATURE,
		'pdf-actually-png.pdf': PNG_SIGNATURE,
		'forged/png-actually-pe.png': PE_HEADER,

		// ---- 大小超限样本（应 E_SIZE；用可注入阈值测试，文件本身保持小体积）
		'oversize/md-just-over.md': Buffer.alloc(1024, 0x61), // 1KB，配 md: 1024 阈值即超
		'oversize/png-just-over.png': Buffer.concat([PNG_SIGNATURE, Buffer.alloc(2048, 0x11)]),

		// ---- 含 GPS 的合成图片（闸四必须剥离）
		'gps/synthetic-gps-photo.jpg': jpegWithGps(true),
		'gps/synthetic-gps-photo-be.jpg': jpegWithGps(false),
		'gps/synthetic-gps-image.png': pngWithGps(true),
		'gps/synthetic-gps-image-be.png': pngWithGps(false),
		'gps/synthetic-gps-image.webp': webpWithGps(true),

		// ---- 无 GPS 的合成图片（闸四 no-op，字节不得变）
		'clean/synthetic-clean-photo.jpg': jpegHeader(),
		'clean/synthetic-clean-image.png': pngFile(),
		'clean/synthetic-clean-image.webp': webpFile(),
	};
}

async function main(): Promise<void> {
	const outDir = join(process.cwd(), 'tests', 'fixtures', 'admin');
	const fixtures = buildFixtures();
	const manifest: Record<string, { bytes: number }> = {};

	for (const [relativePath, bytes] of Object.entries(fixtures)) {
		const target = join(outDir, relativePath);
		await mkdir(join(target, '..'), { recursive: true });
		await writeFile(target, bytes);
		manifest[relativePath] = { bytes: bytes.byteLength };
	}

	await writeFile(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

	// 汇总输出：供人工与 CI 快速核对产出数量与体积
	const counts = Object.keys(fixtures).reduce<Record<string, number>>((acc, key) => {
		const category = key.includes('/') ? key.slice(0, key.indexOf('/')) : '(root)';
		acc[category] = (acc[category] ?? 0) + 1;
		return acc;
	}, {});
	console.log(`已生成 ${Object.keys(fixtures).length} 个合成 fixture → ${outDir}`);
	for (const [category, count] of Object.entries(counts)) {
		console.log(`  ${category}: ${count}`);
	}
}

await main();
