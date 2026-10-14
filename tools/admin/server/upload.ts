/**
 * admin 上传接收与临时区治理（A05）
 *
 * 定位：`POST /api/upload` 的安全接收层——multipart 解析、文件名净化、UUID 重命名落盘。
 * 依据 docs/admin-架构设计.md §5 防护 3/5、§7 数据流第 2 步。
 *
 * 本模块的铁律（与 AGENTS.md 安全铁律同源）：
 *   1. **上传 ≠ 发布**：本模块只把字节写进 `.staging/incoming/`（已被 .gitignore 覆盖），
 *      绝不写 `src/content/`。放行判定仍是 `scripts/publish/policy.py` 的职责。
 *   2. **原名只作元数据**：落盘文件名一律是 UUID，用户提供的原名不参与任何路径拼接。
 *      因此净化策略是「拒绝」而非「改写」——改写会把 `..\..\x.md` 洗成看似无害的 `x.md`，
 *      既掩盖攻击意图，又没有必要（路径本来就不用原名拼）。
 *   3. **超限拒绝，不写一半**：请求体上限在读取阶段就中断，落盘前完成全部校验；
 *      单文件先写 `.part` 再原子 rename，下游永远看不到半写文件。
 *   4. **零日志**：本模块不打印任何请求内容、原名、错误堆栈（审计与脱敏归 A12）。
 *   5. **不 import `src/` 下任何模块**（架构设计 §2.4 禁止跨层 import）。
 *
 * 与 A02 的契约关系：`UploadErrorCode` 中的 `E_TYPE`/`E_SIZE` 已在架构设计 §8 错误码表内；
 * `E_LIMIT`（单请求文件数超限）与 `E_NAME`（文件名未过净化）是本任务新增的两个码，
 * A02 扩充 `ErrorCode` 枚举时需一并纳入（见文末 NEW_ERROR_CODES）。
 */

import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import type { Readable } from 'node:stream';

// 注意 import 带显式 `.ts` 扩展名：本文件由 `node --test` 直接执行（无打包器），
// Node ESM 解析要求完整路径。允许向下依赖 shared/（架构设计 §2.4），禁止依赖 src/。
// 复用 A02 的常量而非自写一份数字，避免两处漂移（§6.1「复用而非重写」的精神）。
import {
	MAX_FILES_PER_REQUEST,
	MAX_REQUEST_BODY_BYTES,
	ERROR_CATEGORY_BY_CODE,
	type ApiError,
	type ErrorCode,
} from '../shared/types.ts';

// ---------------------------------------------------------------- 常量与限制

/** 单次请求允许的最大文件数（架构设计 §3.5：单次请求 ≤ 5；值来自 A02 契约）。 */
export const MAX_FILES_PER_REQUEST_UPLOAD = MAX_FILES_PER_REQUEST;

/** 请求体大小上限 32MB（架构设计 §5 防护 3：超限拒绝而非写一半；值来自 A02 契约）。 */
export const MAX_REQUEST_BYTES = MAX_REQUEST_BODY_BYTES;

/** 原始文件名长度上限（A05 硬约束：>100 字符拒绝）。 */
export const MAX_FILE_NAME_LENGTH = 100;

/** RFC 2046 规定 boundary 最长 70 字符。 */
const MAX_BOUNDARY_LENGTH = 70;

/** multipart 字节常量，避免在代码里散落魔法数。 */
const CR = 0x0d;
const LF = 0x0a;
const HYPHEN = 0x2d;

// ---------------------------------------------------------------- 错误模型

/**
 * 上传接收层的错误码。
 *
 * `E_TYPE` / `E_SIZE` 与架构设计 §8 错误码表一致；`E_LIMIT` / `E_NAME` 为本任务新增，
 * 需由 A02 补进 `shared/types.ts` 的 `ErrorCode` 枚举（见文末 NEW_ERROR_CODES）。
 * 两个新码在补入前不进入线上 ApiError 契约，仅在本模块内部用于拒绝请求。
 */
export const UPLOAD_ERROR_CODES = {
	/** 请求不是合法 multipart，或未携带任何文件字段。 */
	E_TYPE: 'E_TYPE',
	/** 文件名未通过净化（`..`/盘符/控制字符/超长/空名等）。 */
	E_NAME: 'E_NAME',
	/** 请求体超过大小上限。 */
	E_SIZE: 'E_SIZE',
	/** 单次请求文件数超过 5。 */
	E_LIMIT: 'E_LIMIT',
} as const;

export type UploadErrorCode = (typeof UPLOAD_ERROR_CODES)[keyof typeof UPLOAD_ERROR_CODES];

/** 错误码到 HTTP 状态位的映射（架构设计 §8 的 HTTP 列）。 */
const HTTP_STATUS_BY_CODE: Readonly<Record<UploadErrorCode, number>> = {
	E_TYPE: 400,
	E_NAME: 400,
	E_SIZE: 413,
	E_LIMIT: 400,
};

/**
 * 上传被拒绝时抛出。
 *
 * `message` 必须是脱敏文本：只描述规则与阈值，**绝不回显用户提供的文件名或内容**
 * （架构设计 §5 防护 7：日志脱敏；响应体同理）。
 */
export class UploadRejectedError extends Error {
	readonly code: UploadErrorCode;
	readonly status: number;

	constructor(code: UploadErrorCode, message: string) {
		super(message);
		this.name = 'UploadRejectedError';
		this.code = code;
		this.status = HTTP_STATUS_BY_CODE[code];
	}

	/**
	 * 转为线上契约的 ApiError 信封（§4.5）。
	 *
	 * `E_NAME` / `E_LIMIT` 尚未进入 A02 的 `ErrorCode` 枚举，此处按既有枚举成员
	 * 就近映射为 `E_TYPE` 后输出，保证响应体永远是合法 ApiError；本模块内部仍用
	 * 细粒度码做归因（A02 补枚举后即可直接透出，见文末 NEW_ERROR_CODES）。
	 */
	toApiError(): ApiError {
		const code = (
			this.code === 'E_NAME' || this.code === 'E_LIMIT' ? 'E_TYPE' : this.code
		) as ErrorCode;
		return { code, category: ERROR_CATEGORY_BY_CODE[code], message: this.message };
	}
}

// ---------------------------------------------------------------- 文件名净化

/**
 * 控制字符判定：C0 区（U+0000–U+001F）与 DEL（U+007F）。
 *
 * 用码位遍历而非正则：一是避免把不可见字节写进源文件，二是绕开 `no-control-regex`
 * ——那条规则的正则意图是防「用正则匹配控制字符」的滥用场景，而这里「文件名里出现
 * 控制字符就拒绝」正是该拒绝的场景，用码位比较表达更直接，也不引入 eslint-disable。
 */
function hasControlChar(value: string): boolean {
	for (let index = 0; index < value.length; index += 1) {
		const code = value.charCodeAt(index);
		if (code <= 0x1f || code === 0x7f) {
			return true;
		}
	}
	return false;
}

/** Windows 文件名保留字符。冒号一并纳入，盘符因此被覆盖，但仍单独给出可读归因。 */
const WINDOWS_RESERVED_CHARS = /[<>:"|?*]/;

/** Windows 保留设备名（大小写不敏感）。 */
const RESERVED_DEVICE_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * 校验并返回可安全作为元数据保存的原始文件名。
 *
 * 拒绝清单（A05 硬约束 + Windows 平台加固）：
 *   空名 / 纯空白、>100 字符、控制字符、`..`、路径分隔符（`/` `\`）、盘符（`C:`）、
 *   Windows 保留字符、首尾空白、以点开头（隐藏文件）、保留设备名。
 *
 * @throws {UploadRejectedError} code 为 `E_NAME`，message 不含原始文件名。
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

/**
 * 取小写扩展名（不含点），供 A08 校验闸一使用。
 * 无扩展名、以点开头、以点结尾时返回空串。
 */
export function extensionOf(fileName: string): string {
	const dot = fileName.lastIndexOf('.');
	if (dot <= 0 || dot === fileName.length - 1) {
		return '';
	}
	return fileName.slice(dot + 1).toLowerCase();
}

// ---------------------------------------------------------------- multipart 解析

/** 解析出的一个 multipart 部分。`fileName` 为 undefined 表示普通表单字段而非文件。 */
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
		} else if (key === 'filename') {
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

/**
 * 查找真正的分隔符位置。
 *
 * 分隔符必须位于行首（偏移 0 或前一位是 LF）；文件内容里出现的同类字节序列
 * 若不是行首，则视为数据而非分隔符——这是 multipart 抗内容伪造的基本要求。
 */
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
 * 解析 multipart/form-data 请求体。
 *
 * 手写解析而非引入依赖：一是 AGENTS.md「不新增 npm 依赖」；二是上传路径是安全边界，
 * 解析器必须可审计、可控，且对「内容中伪造分隔符」有明确行为。
 *
 * @throws {UploadRejectedError} 结构不合法时以 `E_TYPE` 拒绝。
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
		// 结束分隔符：--boundary--
		if (body[cursor] === HYPHEN && body[cursor + 1] === HYPHEN) {
			break;
		}
		// 分隔符之后必须是行结束符
		if (body[cursor] === CR && body[cursor + 1] === LF) {
			cursor += 2;
		} else if (body[cursor] === LF) {
			cursor += 1;
		} else {
			throw new UploadRejectedError('E_TYPE', 'multipart 分隔符后缺少行结束符');
		}

		// 逐行读头部，空行结束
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

		// 内容末尾要剥掉分隔符前的 CRLF（或 LF）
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

/** 从解析结果中挑出文件部分并施加请求级数量限制。 */
export function selectFileParts(parts: readonly UploadPart[]): UploadPart[] {
	// `filename` 缺失或为空串都视为普通表单字段（RFC 7578：文本字段不带 filename）。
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

/**
 * 从解析结果中挑出普通表单字段（无 filename）。
 *
 * 用途：`POST /api/upload` 的 multipart 里除文件外可带一个 draft 文本字段
 * （编辑器产出的 ManifestDraft JSON）。**本函数只负责取出字段，不做解析与校验**——
 * draft 的合法性由 index.ts 用 shared/frontmatter.ts 的 validateDraft 判定
 * （服务端重新校验，不信任前端构造）。
 */
export function selectTextParts(parts: readonly UploadPart[]): UploadPart[] {
	return parts.filter((part) => typeof part.fileName !== 'string' || part.fileName.length === 0);
}

/** 把流里的数据块统一转成 Buffer，拒绝无法识别的类型（不用 any）。 */
function toBuffer(chunk: unknown): Buffer {
	if (Buffer.isBuffer(chunk)) {
		return chunk;
	}
	if (typeof chunk === 'string') {
		return Buffer.from(chunk);
	}
	if (chunk instanceof Uint8Array) {
		return Buffer.from(chunk);
	}
	throw new Error('上传流产生了无法识别的数据块');
}

/**
 * 读取请求体，累计字节数超过 `maxBytes` 立即中断并拒绝。
 *
 * 关键点是「先拒绝、后落盘」：超限时销毁流并抛出，调用方尚未开始任何写入，
 * 因此不会出现写了一半的临时文件（架构设计 §5 防护 3）。
 */
export async function readUploadBody(
	source: Readable,
	maxBytes: number = MAX_REQUEST_BYTES,
): Promise<Buffer> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of source) {
		const piece = toBuffer(chunk);
		total += piece.byteLength;
		if (total > maxBytes) {
			source.destroy();
			throw new UploadRejectedError('E_SIZE', `请求体超过 ${maxBytes} 字节上限`);
		}
		chunks.push(piece);
	}
	return Buffer.concat(chunks, total);
}

// ---------------------------------------------------------------- 落盘

/** 落盘选项。 */
export interface UploadStoreOptions {
	/** 落盘目录（建议传 `.staging/incoming/` 的绝对路径）。 */
	readonly directory: string;
	/** 存储 ID 生成器，测试可注入固定值。默认 `crypto.randomUUID`。 */
	readonly generateId?: () => string;
	/** 目录不存在时是否自动创建，默认 true。 */
	readonly createDirectory?: boolean;
}

/** 一次成功落盘的结果。原名只作为元数据存在。 */
export interface StoredUpload {
	/** 存储 ID（UUID），同时是落盘文件名。 */
	readonly id: string;
	/** 通过净化的原始文件名（仅元数据，不参与路径拼接）。 */
	readonly originalName: string;
	/** 小写扩展名（不含点），供 A08 校验闸一使用。 */
	readonly extension: string;
	/** 文件字节数。 */
	readonly size: number;
	/** 落盘绝对路径。 */
	readonly path: string;
}

/** 纵深防御：即使 ID 生成器被注入异常值，也绝不允许路径越出落盘目录。 */
function assertInsideDirectory(id: string, directory: string): void {
	const target = resolve(directory, id);
	const relativePath = relative(directory, target);
	if (relativePath !== id || relativePath.startsWith('..') || isAbsolute(relativePath)) {
		// 不回显被注入的 ID，只说明发生了什么。
		throw new Error('存储 ID 越出落盘目录，已拒绝落盘');
	}
}

/** 单文件落盘：先写 `.part`，再原子 rename，避免下游看到半写文件。 */
async function landFile(
	part: UploadPart,
	originalName: string,
	directory: string,
	generateId: () => string,
): Promise<StoredUpload> {
	const id = generateId();
	assertInsideDirectory(id, directory);
	const target = resolve(directory, id);
	const temporary = `${target}.part`;
	try {
		await writeFile(temporary, part.data);
		await rename(temporary, target);
	} catch (error) {
		await rm(temporary, { force: true }).catch(() => undefined);
		throw error;
	}
	return {
		id,
		originalName,
		extension: extensionOf(originalName),
		size: part.data.byteLength,
		path: target,
	};
}

/**
 * 上传主流程：选文件 → 全量净化 → 逐个 UUID 重命名落盘。
 *
 * 「全量净化再落盘」是有意的批语义：任一名不合格即整批拒绝，目录里不会留下半批文件
 * （与架构设计 §3.2 的整批中止语义一致）。落盘中途失败时回滚本次已写入的文件，
 * 保证「取消 / failed 零残留」。
 */
export async function storeUploadParts(
	parts: readonly UploadPart[],
	options: UploadStoreOptions,
): Promise<StoredUpload[]> {
	const files = selectFileParts(parts);
	const validated = files.map((part) => ({
		part,
		originalName: sanitizeFileName(part.fileName ?? ''),
	}));

	const directory = resolve(options.directory);
	if (options.createDirectory !== false) {
		await mkdir(directory, { recursive: true });
	}
	const generateId = options.generateId ?? randomUUID;

	const stored: StoredUpload[] = [];
	try {
		for (const item of validated) {
			stored.push(await landFile(item.part, item.originalName, directory, generateId));
		}
	} catch (error) {
		await Promise.all(
			stored.map((entry) => rm(entry.path, { force: true }).catch(() => undefined)),
		);
		throw error;
	}
	return stored;
}

// ---------------------------------------------------------------- HTTP 入口

/** `POST /api/upload` 路由选项。 */
export interface UploadRouteOptions extends UploadStoreOptions {
	/** 允许的最大请求体字节数，默认取 A02 契约的 32MB。 */
	readonly maxRequestBytes?: number;
}

/** 上传路由的处理器签名，供 A03 的中间件链挂载。 */
export type UploadRequestHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

/** 统一响应信封：成功 `{ ok: true, ... }`，失败 `{ ok: false, error: ApiError }`（§4.5）。 */
function respondJson(res: ServerResponse, status: number, payload: unknown): void {
	const text = JSON.stringify(payload);
	res.writeHead(status, {
		'content-type': 'application/json; charset=utf-8',
		'content-length': Buffer.byteLength(text),
		'cache-control': 'no-store',
	});
	res.end(text);
}

/**
 * 生成 `POST /api/upload` 处理器。
 *
 * 鉴权、CSRF 同源校验、限流由 A03/A06 的中间件在更外层完成，本处理器只负责
 * 「接收 → 净化 → 落 `.staging/incoming/`」，**不做任何放行判定**。
 *
 * 响应体契约（A02 `shared/protocol.ts` 的 `UploadResponseBody`）：
 *   - 成功 201：`{ ok: true, uploads }`，uploads 是落盘结果（含 UUID、原名元数据）。
 *   - 拒绝：`{ ok: false, error }`，error 是合法 ApiError（脱敏 message）。
 * 本处理器不直接构造 UploadTask 也不入队——那是 A07 的 queue.ts 的职责；
 * 调用方（A03 接线处）拿 `uploads` 调 `queue.enqueue()`。
 */
export function createUploadHandler(options: UploadRouteOptions): UploadRequestHandler {
	const maxRequestBytes = options.maxRequestBytes ?? MAX_REQUEST_BYTES;

	return async (req, res) => {
		try {
			if (req.method !== 'POST') {
				res.setHeader('Allow', 'POST');
				respondJson(res, 405, {
					ok: false,
					error: {
						code: 'E_TYPE',
						category: 'validation',
						message: '仅支持 POST',
					} satisfies ApiError,
				});
				return;
			}

			// 声明式预检：Content-Length 超限直接拒，不必等 body 流完
			const declaredLength = Number(req.headers['content-length']);
			if (Number.isFinite(declaredLength) && declaredLength > maxRequestBytes) {
				throw new UploadRejectedError('E_SIZE', `请求体超过 ${maxRequestBytes} 字节上限`);
			}

			const boundary = extractBoundary(req.headers['content-type']);
			const body = await readUploadBody(req, maxRequestBytes);
			const parts = parseMultipart(body, boundary);
			const uploads = await storeUploadParts(parts, options);

			respondJson(res, 201, { ok: true, uploads });
		} catch (error) {
			if (error instanceof UploadRejectedError) {
				respondJson(res, error.status, { ok: false, error: error.toApiError() });
				return;
			}
			// 未预期错误：不回显堆栈与任何请求细节（架构设计 §5 防护 7）
			respondJson(res, 500, {
				ok: false,
				error: {
					code: 'E_TYPE',
					category: 'validation',
					message: '服务端内部错误',
				} satisfies ApiError,
			});
		}
	};
}

/**
 * A02 扩充 `ErrorCode` 枚举时需纳入的新错误码。
 *
 * 这两个码目前只在本模块内部做归因与单测断言；对外响应经 `toApiError()`
 * 就近映射为 `E_TYPE`，因此响应体始终是 A02 已定义的合法 ApiError。
 * A02 若把二者补进 `ERROR_CODES` 与 `HTTP_STATUS_BY_CODE`，即可改为直接透出，
 * 本文件无需改动（`toApiError` 的映射条件届时可删）。
 */
export const NEW_ERROR_CODES: readonly UploadErrorCode[] = ['E_LIMIT', 'E_NAME'];
