/**
 * Workers 侧 multipart 解析与文件名净化（M1a）。
 *
 * 来源：tools/admin/server/upload.ts 的**纯解析部分**原样搬来——该文件模块顶部
 * `import ... from 'node:fs/promises'` / `'node:path'` 在 workerd 不存在，无法整体
 * import；但 parseMultipart / sanitizeFileName / extensionOf 等判定逻辑与落盘无关，
 * 逐字搬移即可，**判定零变化**（仍是「整批拒绝」「原名只作元数据」「超限拒绝」）。
 *
 * Buffer 由 compatibility_flags = ["nodejs_compat"] 提供（见 workers/admin/wrangler.toml）。
 *
 * 铁律（与 upload.ts 同源，AGENTS.md 安全铁律）：
 *   1. 上传 ≠ 发布：本模块只解析与净化，绝不写任何内容库；
 *   2. 原名只作元数据，绝不用于拼路径（落盘名由队列用 UUID/storedName）；
 *   3. 超限拒绝，不写一半（体积上限在读取阶段就中断）。
 */

import {
	MAX_FILES_PER_REQUEST,
	MAX_REQUEST_BODY_BYTES,
	ERROR_CATEGORY_BY_CODE,
	type ApiError,
	type ErrorCode,
} from '../../tools/admin/shared/types.ts';

/** 原始文件名长度上限（A05 硬约束：>100 字符拒绝）。 */
export const MAX_FILE_NAME_LENGTH = 100;

/** RFC 2046 规定 boundary 最长 70 字符。 */
const MAX_BOUNDARY_LENGTH = 70;

/** multipart 字节常量，避免散落魔法数。 */
const CR = 0x0d;
const LF = 0x0a;
const HYPHEN = 0x2d;

/**
 * 上传接收层的错误码（upload.ts 同款）。
 * E_TYPE / E_SIZE 在架构设计 §8 内；E_NAME / E_LIMIT 经 toApiError 就近映射 E_TYPE，
 * 保证响应体永远是合法 ApiError。
 */
export const UPLOAD_ERROR_CODES = {
	E_TYPE: 'E_TYPE',
	E_NAME: 'E_NAME',
	E_SIZE: 'E_SIZE',
	E_LIMIT: 'E_LIMIT',
} as const;

export type UploadErrorCode = (typeof UPLOAD_ERROR_CODES)[keyof typeof UPLOAD_ERROR_CODES];

const HTTP_STATUS_BY_CODE: Readonly<Record<UploadErrorCode, number>> = {
	E_TYPE: 400,
	E_NAME: 400,
	E_SIZE: 413,
	E_LIMIT: 400,
};

/** 上传被拒绝时抛出；`message` 固定文案，绝不回显用户文件名或内容。 */
export class UploadRejectedError extends Error {
	readonly code: UploadErrorCode;
	readonly status: number;

	constructor(code: UploadErrorCode, message: string) {
		super(message);
		this.name = 'UploadRejectedError';
		this.code = code;
		this.status = HTTP_STATUS_BY_CODE[code];
	}

	/** 转为线上契约 ApiError；E_NAME/E_LIMIT 就近映射 E_TYPE。 */
	toApiError(): ApiError {
		const code = (
			this.code === 'E_NAME' || this.code === 'E_LIMIT' ? 'E_TYPE' : this.code
		) as ErrorCode;
		return { code, category: ERROR_CATEGORY_BY_CODE[code], message: this.message };
	}
}

/** 控制字符判定：C0 区（U+0000–U+001F）与 DEL（U+007F）。 */
function hasControlChar(value: string): boolean {
	for (let index = 0; index < value.length; index += 1) {
		const code = value.charCodeAt(index);
		if (code <= 0x1f || code === 0x7f) {
			return true;
		}
	}
	return false;
}

/** Windows 文件名保留字符。冒号一并纳入，盘符因此被覆盖。 */
const WINDOWS_RESERVED_CHARS = /[<>:"|?*]/;

/** Windows 保留设备名（大小写不敏感）。 */
const RESERVED_DEVICE_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * 校验并返回可安全作为元数据保存的原始文件名（拒绝而非改写，upload.ts 同款）。
 * @throws {UploadRejectedError} code 为 E_NAME，message 不含原始文件名。
 */
export function sanitizeFileName(raw: string): string {
	if (typeof raw !== 'string' || raw.trim().length === 0) {
		throw new UploadRejectedError('E_NAME', '文件名为空');
	}
	if (raw.length > MAX_FILE_NAME_LENGTH) {
		throw new UploadRejectedError('E_NAME', `文件名长度超过 ${MAX_FILE_NAME_LENGTH} 字符`);
	}
	if (hasControlChar(raw)) {
		throw new UploadRejectedError('E_NAME', '文件名含控制字符');
	}
	if (raw.includes('..')) {
		throw new UploadRejectedError('E_NAME', '文件名含 .. 路径片段');
	}
	if (raw.includes('/') || raw.includes('\\')) {
		throw new UploadRejectedError('E_NAME', '文件名含路径分隔符');
	}
	if (/^[A-Za-z]:/.test(raw)) {
		throw new UploadRejectedError('E_NAME', '文件名含盘符');
	}
	if (WINDOWS_RESERVED_CHARS.test(raw)) {
		throw new UploadRejectedError('E_NAME', '文件名含 Windows 保留字符');
	}
	if (raw !== raw.trim()) {
		throw new UploadRejectedError('E_NAME', '文件名首尾含空白字符');
	}
	if (raw.startsWith('.')) {
		throw new UploadRejectedError('E_NAME', '文件名以点开头');
	}
	const baseName = raw.slice(0, raw.lastIndexOf('.') === -1 ? raw.length : raw.lastIndexOf('.'));
	if (RESERVED_DEVICE_NAMES.test(baseName)) {
		throw new UploadRejectedError('E_NAME', '文件名使用 Windows 保留设备名');
	}
	return raw;
}

/** 取小写扩展名（不含点）；无扩展名/点开头/点结尾返回空串。 */
export function extensionOf(fileName: string): string {
	const dot = fileName.lastIndexOf('.');
	if (dot <= 0 || dot === fileName.length - 1) {
		return '';
	}
	return fileName.slice(dot + 1).toLowerCase();
}

/** 解析出的一个 multipart 部分。`fileName` 为 undefined 表示普通表单字段。 */
export interface UploadPart {
	readonly fieldName: string;
	readonly fileName: string | undefined;
	readonly contentType: string | undefined;
	readonly data: Buffer;
}

/** 从 Content-Type 头取出 boundary。 */
export function extractBoundary(contentType: string | undefined): string {
	if (typeof contentType !== 'string' || !/^\s*multipart\/form-data\s*(;|$)/i.test(contentType)) {
		throw new UploadRejectedError('E_TYPE', 'Content-Type 不是 multipart/form-data');
	}
	const match = /;[ \t]*boundary[ \t]*=[ \t]*(?:"([^"]+)"|([^\s;]+))/i.exec(contentType);
	const boundary = (match?.[1] ?? match?.[2] ?? '').trim();
	if (boundary.length === 0 || boundary.length > MAX_BOUNDARY_LENGTH) {
		throw new UploadRejectedError('E_TYPE', 'boundary 缺失或长度非法');
	}
	return boundary;
}

/** 解析 Content-Disposition 头，取出 name 与 filename。 */
function parseContentDisposition(value: string): { name?: string; fileName?: string } {
	const result: { name?: string; fileName?: string } = {};
	const pattern = /;[ \t]*([A-Za-z*]+)[ \t]*=[ \t]*(?:"([^"]*)"|([^;]*))/g;
	let match = pattern.exec(value);
	while (match !== null) {
		const key = (match[1] ?? '').toLowerCase();
		const fieldValue = (match[2] ?? match[3] ?? '').trim();
		if (key === 'name') {
			result.name = fieldValue;
		} else if (key === 'fileName' || key === 'filename') {
			result.fileName = fieldValue;
		}
		match = pattern.exec(value);
	}
	return result;
}

/** 从 from 起读一行（兼容 CRLF 与 LF），返回行文本与下一行起始偏移。 */
function readLine(body: Buffer, from: number): { text: string; next: number } {
	const lf = body.indexOf(LF, from);
	if (lf === -1) {
		return { text: body.toString('utf8', from), next: body.length };
	}
	let end = lf;
	if (end > from && body[end - 1] === CR) {
		end -= 1;
	}
	return { text: body.toString('utf8', from, end), next: lf + 1 };
}

/** 查找真正的分隔符位置（必须位于行首，抗内容伪造）。 */
function findDelimiter(body: Buffer, delimiter: Buffer, from: number): number {
	let cursor = Math.max(0, from);
	for (;;) {
		const at = body.indexOf(delimiter, cursor);
		if (at === -1) {
			return -1;
		}
		if (at === 0 || body[at - 1] === LF) {
			return at;
		}
		cursor = at + 1;
	}
}

/**
 * 解析 multipart/form-data 请求体（upload.ts 的 parseMultipart 逐字搬移）。
 * @throws {UploadRejectedError} 结构不合法时以 E_TYPE 拒绝。
 */
export function parseMultipart(body: Buffer, boundary: string): UploadPart[] {
	const delimiter = Buffer.from(`--${boundary}`, 'utf8');
	const parts: UploadPart[] = [];

	let cursor = findDelimiter(body, delimiter, 0);
	if (cursor === -1) {
		throw new UploadRejectedError('E_TYPE', 'multipart 请求体缺少 boundary 分隔符');
	}
	cursor += delimiter.length;

	while (cursor <= body.length) {
		if (body[cursor] === HYPHEN && body[cursor + 1] === HYPHEN) {
			break;
		}
		if (body[cursor] === CR && body[cursor + 1] === LF) {
			cursor += 2;
		} else if (body[cursor] === LF) {
			cursor += 1;
		} else {
			throw new UploadRejectedError('E_TYPE', 'multipart 分隔符后缺少行结束符');
		}

		const headers = new Map<string, string>();
		for (;;) {
			const line = readLine(body, cursor);
			cursor = line.next;
			if (line.text === '') {
				break;
			}
			const colon = line.text.indexOf(':');
			if (colon > 0) {
				headers.set(
					line.text.slice(0, colon).trim().toLowerCase(),
					line.text.slice(colon + 1).trim(),
				);
			}
		}

		const contentStart = cursor;
		const nextDelimiter = findDelimiter(body, delimiter, contentStart);
		if (nextDelimiter === -1) {
			throw new UploadRejectedError('E_TYPE', 'multipart 请求体缺少结束分隔符');
		}

		let contentEnd = nextDelimiter;
		if (contentEnd > contentStart && body[contentEnd - 1] === LF) {
			contentEnd -= 1;
			if (contentEnd > contentStart && body[contentEnd - 1] === CR) {
				contentEnd -= 1;
			}
		}

		const disposition = parseContentDisposition(headers.get('content-disposition') ?? '');
		parts.push({
			fieldName: disposition.name ?? '',
			fileName: disposition.fileName,
			contentType: headers.get('content-type'),
			data: body.subarray(contentStart, contentEnd),
		});

		cursor = nextDelimiter + delimiter.length;
	}

	if (parts.length === 0) {
		throw new UploadRejectedError('E_TYPE', 'multipart 请求体未解析出任何部分');
	}
	return parts;
}

/** 挑出文件部分并施加请求级数量限制（upload.ts 同款）。 */
export function selectFileParts(parts: readonly UploadPart[]): UploadPart[] {
	const files = parts.filter(
		(part) => typeof part.fileName === 'string' && part.fileName.length > 0,
	);
	if (files.length === 0) {
		throw new UploadRejectedError('E_TYPE', '请求中未携带任何文件字段');
	}
	if (files.length > MAX_FILES_PER_REQUEST) {
		throw new UploadRejectedError('E_LIMIT', `单次请求最多 ${MAX_FILES_PER_REQUEST} 个文件`);
	}
	return files;
}

/** 挑出普通表单字段（无 filename）——上传里可选的 draft 文本字段。 */
export function selectTextParts(parts: readonly UploadPart[]): UploadPart[] {
	return parts.filter((part) => typeof part.fileName !== 'string' || part.fileName.length === 0);
}

/**
 * 读取请求体文本，累计超过 `maxBytes` 立即拒绝（先拒绝、后解析，不读一半）。
 * Web 形态：直接吃 `Request.arrayBuffer()`（stream 由运行时读），超限在拿到字节后判。
 */
export async function readBodyBounded(
	request: Request,
	maxBytes = MAX_REQUEST_BODY_BYTES,
): Promise<Buffer> {
	const declared = Number(request.headers.get('content-length') ?? '');
	if (Number.isFinite(declared) && declared > maxBytes) {
		throw new UploadRejectedError('E_SIZE', `请求体超过 ${maxBytes} 字节上限`);
	}
	const buf = Buffer.from(await request.arrayBuffer());
	if (buf.byteLength > maxBytes) {
		throw new UploadRejectedError('E_SIZE', `请求体超过 ${maxBytes} 字节上限`);
	}
	return buf;
}
