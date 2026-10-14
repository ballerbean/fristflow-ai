/**
 * admin 本地服务入口（A03 交付物 1）。
 *
 * 设计依据：docs/admin-架构设计.md §2.1、§4.1、§5。
 *
 * 本文件的职责边界（只做组装与转发，不写业务逻辑）：
 *   - 绑 **仅环回** 地址 `127.0.0.1:4322`；
 *   - 组装中间件链：**环回校验 → 令牌鉴权 → 路由**；
 *   - 启动时生成随机令牌并打印到终端（**不写文件、不进日志**）；
 *   - 提供登录握手 `POST /api/login`（A04 前端据此判定令牌有效性）；
 *   - **A14 接线**：把 A05/A07/A08/A09/A12 五个模块组装成真实 handler，
 *     使 6 条业务路由（queue / upload / publish / retry / cancel）落到各自模块。
 *
 * 明确不做（避免越界到其它卡）：
 *   - **不实现**同源校验、CSRF、限流的判定逻辑本体——那是 A06 的 security.ts；
 *     本文件只负责**按正确顺序调用它**（鉴权之后、路由之前）。
 *   - **不实现**判定/扫描/转换/落盘的判定本体——分别归 validate.ts / pipeline.ts /
 *     upload.ts / queue.ts；本文件只把它们的入口按正确顺序串起来（接线）。
 *   - **不 import** src/ 下任何模块（硬约束），也不 import web/。
 *   - `POST /api/publish` 只做 **ready → published 的状态迁移 + 审计**；
 *     落盘 src/content/ 与 public/img/ 由 A15 负责，本文件不写任何站点文件。
 *
 * 安全取舍说明：令牌校验**先于**任何路由判定，因此对业务 API 路由而言，
 * 无令牌得到的是 401 而非 404——「无 token 一律 401」优先。
 * 非 API 路径（含 `/`）返回 404，不泄露内部结构。
 *
 * A06 接入后的中间件链（判序即语义）：
 *   环回校验 → 登录握手分流 → 令牌鉴权 → 同源 → CSRF → 限流 → 路由
 * 登录握手**不经过**安全中间件（此时还没有 CSRF token 可带），
 * 它单独走 login 级限流；登录成功后在响应体里下发 CSRF token。
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
	API_ROUTES,
	API_ROUTE_TABLE,
	SERVER_HOST,
	SERVER_PORT,
	type HttpMethod,
} from '../shared/protocol.ts';
import {
	ERROR_CATEGORY_BY_CODE,
	HTTP_STATUS_BY_CODE,
	MAX_REQUEST_BODY_BYTES,
	type ApiError,
	type ErrorCode,
	type Stage,
} from '../shared/types.ts';
import { AuditLog, type AuditLogOptions } from './audit.ts';
import { AuthGuard, generateToken, isLoopbackAddress } from './auth.ts';
import { handleEditorSave } from './editor.ts';
import { PipelineInputError, runConvert, runScanner, type PipelineDeps } from './pipeline.ts';
import { renderCard, type CardVariant } from './preview.ts';
import { QueueError, UploadQueue, type StageHandler } from './queue.ts';
import {
	createSecurityMiddleware,
	rejectRateLimited,
	SecurityGate,
	type SecurityGateOptions,
} from './security.ts';
import {
	extractBoundary,
	parseMultipart,
	readUploadBody,
	selectFileParts,
	storeUploadParts,
	UploadRejectedError,
	type StoredUpload,
} from './upload.ts';
import { ValidationError, checkExtension, validateStoredFile } from './validate.ts';

/** 登录握手路径。A04 的 auth-client.ts 的 LOGIN_PATH 与此一致。 */
export const LOGIN_PATH = '/api/login';

/** 编辑器保存路径（A11）。 */
export const EDITOR_SAVE_PATH = API_ROUTES.editorSave;

/** 卡片预览路径（A11）。 */
export const PREVIEW_PATH = API_ROUTES.preview;

/** 上传路径（A05）。 */
export const UPLOAD_PATH = API_ROUTES.upload;

/** 队列快照路径（A07）。 */
export const QUEUE_PATH = API_ROUTES.queue;

/** 发布路径（A14 接线；落盘由 A15 负责）。 */
export const PUBLISH_PATH = API_ROUTES.publish;

/** 请求体大小上限（编辑器提交的是 JSON，远小于 multipart 上传上限）。 */
const JSON_BODY_LIMIT_BYTES = 1024 * 1024;

/** 默认 staging 根目录：`.staging/incoming/`（已 gitignore，私有内容不落盘）。 */
const DEFAULT_INCOMING_DIR = '.staging/incoming';

/** 默认审计日志路径（与 audit.ts 的 DEFAULT_AUDIT_PATH 一致）。 */
const DEFAULT_AUDIT_PATH = 'data/audit/admin-audit.jsonl';

/** 发布接口上限：单次最多发布多少条（有界，避免一次请求遍历整队）。 */
const MAX_PUBLISH_BATCH = 20;

/** 令牌在终端打印时的标题行（唯一允许出现令牌的地方是 stdout）。 */
export const TOKEN_BANNER = 'admin 访问令牌（仅本次运行有效）：';

// ============================================================================
// 一、错误响应信封（§4.5）
// ============================================================================

/** 由错误码构造脱敏 ApiError；category 从共享表推导，避免两处漂移。 */
function apiError(code: ErrorCode, message: string): ApiError {
	return { code, category: ERROR_CATEGORY_BY_CODE[code], message };
}

/**
 * 写出统一错误信封。
 *
 * 脱敏铁律（§4.5）：`message` 只承载固定文案，**绝不回显**令牌、请求内容或
 * 用户输入的任何片段——因此本函数只接受错误码与已脱敏的固定说明。
 */
function sendError(
	res: ServerResponse,
	status: number,
	error: ApiError,
	headers?: Record<string, string>,
): void {
	const body = JSON.stringify({ error });
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
		...headers,
	});
	res.end(body);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
	});
	res.end(JSON.stringify(body));
}

/** 错误码 → HTTP 状态位；未登记的码（E_NAME/E_LIMIT 等模块内部码）就近映射。 */
function errorStatus(code: ErrorCode): number {
	return HTTP_STATUS_BY_CODE[code] ?? 400;
}

/**
 * 把任意模块抛出的异常收敛为脱敏 ApiError。
 *
 * 只认三种**契约内**错误（各模块的 ApiError 载体），其余一律归一为固定文案的
 * `E_STATE`——绝不回显异常 message（可能含本地路径或文件内容，§4.5 脱敏铁律）。
 */
function classifyUploadError(error: unknown): ApiError {
	if (error instanceof UploadRejectedError) return error.toApiError();
	if (error instanceof ValidationError) return error.toApiError();
	if (error instanceof QueueError) return error.toApiError();
	if (error instanceof PipelineInputError) {
		return apiError('E_CONVERT', '防线执行失败，详情见服务端审计日志（已脱敏）。');
	}
	return apiError('E_STATE', '处理请求时发生内部错误。');
}

// ============================================================================
// 一·二、A14 接线：把五个模块组装成队列的阶段处理器与路由处理器
// ============================================================================

/** startAdminServer 组装出来的一组模块实例，供路由处理器共享。 */
export interface AdminWiring {
	readonly queue: UploadQueue;
	readonly audit: AuditLog;
	/** Python 防线依赖（repoRoot / 解释器 / adapter 路径）。 */
	readonly pipeline: PipelineDeps;
	/** 上传落盘目录（`.staging/incoming/` 绝对路径），队列读回与校验共用。 */
	readonly incomingDir: string;
	/** 后台推进队列（幂等；处理至多 concurrency 个/轮，直到无 pending）。 */
	readonly pump: () => void;
}

/**
 * 构造后台推进器：反复调用 `queue.run()` 直到没有 pending 项。
 *
 * 为什么不是单次 `queue.run()`：`run()` 每轮只处理至多 `concurrency`（默认 2）个项，
 * 且自身有 `running` 守卫——两个上传几乎同时到达时，第二次的 `run()` 会因守卫
 * 直接返回 `[]`，那第二个项就永远停在 pending（queue.test.ts 亦确认「第三个仍在
 * pending 等下一轮」的语义）。因此这里做「排空循环 + 幂等重排」：
 *   - `scheduled` 同步置位/清除，保证任一时刻至多一条待跑的推进链；
 *   - 每轮结束后若仍有 pending（含本轮之外新入队的），再排一轮；
 *   - `run()` 的 `running` 守卫使并发调用天然无害（多余调用返回空数组）。
 */
function createQueuePump(queue: UploadQueue): () => void {
	let scheduled = false;
	const tick = async (): Promise<void> => {
		scheduled = false;
		try {
			await queue.run();
		} catch {
			// 单轮推进失败不抛到请求路径；失败项已由状态机标 failed，快照可观测。
		}
		if (queue.snapshot().items.some((item) => item.stage === 'pending')) {
			schedule();
		}
	};
	const schedule = (): void => {
		if (scheduled) return;
		scheduled = true;
		void tick();
	};
	return schedule;
}

/** 组装队列的阶段处理器：validating → A08 四闸；scanning → A09 scanner；
 * converting → A09 convert。
 *
 * **不在队列里做 policy 放行判定**：policy.decide 的入参是「主库相对路径」，
 * 而上传的队列项不带主库目录信息（A09 runPolicy 注释已声明该路径「必须由调用方
 * 给出」）。在没有主库路径映射之前，policy 只能落到「未知来源」的 deny-by-default，
 * 会把一切合法上传都判失败。因此本任务把 policy 判定留在 A15 落盘前（届时才有
 * 主库路径），队列里只跑 A08 + A09 的扫描/转换两道，使 ready 代表「已通过校验、
 * 无敏感命中、语法转换无误」。
 *
 * **scanning / converting 只对 Markdown（`.md`）生效**：A09 的 scanner 与 convert
 * 都是**文本**步骤（scanner.py 用 `read_text(encoding="utf-8")` 读文件），对二进制
 * 图片会因解码失败而报错。图片（png/jpg/webp/pdf）到 validating（A08 四闸）为止
 * 即算通过——它们的「内容安全」由 A08 的魔数/大小/EXIF 剥离保证，无需文本扫描。
 *
 * handler 只返回 ApiError（脱敏）或 null，**绝不改 item.stage**——那是状态机的
 * 独占职责（queue.ts 的 StageHandler 约定）。findings 暂不写回 UploadTask：
 * 命中即整项 failed，脱敏 context 只进审计计数（scan 事件记命中数）。
 */
function buildStageHandlers(deps: {
	readonly audit: AuditLog;
	readonly pipeline: PipelineDeps;
	readonly incomingDir: string;
}): Partial<Record<Stage, StageHandler>> {
	const { audit, pipeline, incomingDir } = deps;

	const validating: StageHandler = async (item) => {
		try {
			await validateStoredFile({
				path: join(incomingDir, item.storedName),
				originalName: item.originalName,
			});
			return null;
		} catch (error) {
			const apiErr = classifyUploadError(error);
			audit.record({
				operation: 'validate',
				outcome: 'failure',
				route: null,
				errorCode: apiErr.code,
				count: 1,
			});
			return apiErr;
		}
	};

	const scanning: StageHandler = async (item) => {
		// 非 Markdown（图片/PDF）无文本可扫，验证阶段已过即放行。
		if (item.extension !== 'md') return null;
		try {
			const scan = await runScanner(pipeline, join(incomingDir, item.storedName));
			if (scan.count > 0) {
				audit.record({
					operation: 'scan',
					outcome: 'denied',
					route: null,
					errorCode: 'E_SCAN',
					count: scan.count,
				});
				return apiError('E_SCAN', `敏感扫描命中 ${scan.count} 处，本批中止。`);
			}
			return null;
		} catch (error) {
			return classifyUploadError(error);
		}
	};

	const converting: StageHandler = async (item) => {
		// 语法转换只针对 Markdown 正文；图片/PDF 无 wikilink 可转。
		if (item.extension !== 'md') return null;
		try {
			const text = await readFile(join(incomingDir, item.storedName), 'utf8');
			// routeMap/imageMap 为空：尚未落盘，不存在「已放行的引用目标」。
			// convert 对未放行 wikilink 报错而非静默降级（pipeline.ts 硬约束），
			// 因此含跨文引用的稿件会在本阶段转 failed，属预期。
			const converted = await runConvert(pipeline, text, {}, {});
			if (!converted.ok) {
				return apiError(
					'E_CONVERT',
					`存在未放行的引用目标 ${converted.errors.length} 处，发布中止。`,
				);
			}
			return null;
		} catch (error) {
			return classifyUploadError(error);
		}
	};

	return { validating, scanning, converting };
}

/**
 * POST /api/upload：接收 → 净化 → 落 `.staging/incoming/` → 入队。
 *
 * 组合 A05 的接收层（`extractBoundary`/`parseMultipart`/`storeUploadParts`）与
 * A07 的队列（`enqueue`），是**唯一**在此处组合两者、而判定逻辑各自留原模块的
 * 位置（接线，非业务）。成功 201 返回 shared 契约的 `UploadResponseBody`
 * （`{ accepted, rejected }`），与 A10 前端 queue-client 读取的字段一致。
 *
 * 拒绝语义：A05 是「整批拒绝」（任一名不合格即整批不落盘），故 `rejected` 在
 * 请求级失败时为空——被拒的是整个请求，错误在信封的 `error` 字段里。
 */
async function handleUploadRoute(
	req: IncomingMessage,
	res: ServerResponse,
	wiring: AdminWiring,
): Promise<void> {
	try {
		const boundary = extractBoundary(req.headers['content-type']);
		const body = await readUploadBody(req, MAX_REQUEST_BODY_BYTES);
		const parts = parseMultipart(body, boundary);
		// 闸一（扩展名白名单）在**落盘前**用 A08 的 checkExtension 跑一遍：
		// 队列项的 extension 字段是 UploadExtension 收窄类型，入队前必须已是
		// 白名单成员。checkExtension 只按扩展名判（几十字节头部），成本恒定，
		// 与 A08 的 validating 阶段重复一次是廉价且必要的（避免把非白名单项入队）。
		const files = selectFileParts(parts);
		for (const part of files) {
			checkExtension(part.fileName ?? '');
		}
		const stored: StoredUpload[] = await storeUploadParts(parts, {
			directory: wiring.incomingDir,
		});
		const accepted = wiring.queue.enqueue(
			stored.map((entry) => ({
				originalName: entry.originalName,
				storedName: entry.id,
				size: entry.size,
				extension: checkExtension(entry.originalName),
			})),
		);
		// 后台推进；不阻塞响应（前端靠轮询 GET /api/queue 看进度）。
		wiring.pump();
		wiring.audit.record({
			operation: 'upload',
			outcome: 'success',
			route: null,
			errorCode: null,
			count: accepted.length,
		});
		sendJson(res, 201, { ok: true, accepted, rejected: [] });
	} catch (error) {
		const apiErr = classifyUploadError(error);
		sendError(res, errorStatus(apiErr.code), apiErr);
	}
}

/**
 * POST /api/queue/:id/retry：把 failed 项重置为 pending（A07 `retry`）。
 */
function handleRetryRoute(res: ServerResponse, wiring: AdminWiring, id: string): void {
	try {
		const task = wiring.queue.retry(id);
		void wiring.queue.run();
		sendJson(res, 200, { task });
	} catch (error) {
		const apiErr = classifyUploadError(error);
		sendError(res, errorStatus(apiErr.code), apiErr);
	}
}

/**
 * POST /api/queue/:id/cancel：取消 ready 之前的项并清理临时文件（A07 `cancel`）。
 */
async function handleCancelRoute(
	res: ServerResponse,
	wiring: AdminWiring,
	id: string,
): Promise<void> {
	try {
		await wiring.queue.cancel(id);
		sendJson(res, 200, { ok: true });
	} catch (error) {
		const apiErr = classifyUploadError(error);
		sendError(res, errorStatus(apiErr.code), apiErr);
	}
}

/** 发布请求体的收窄解析；ids 非字符串数组则返回 null。 */
function parsePublishIds(parsed: unknown): string[] | null {
	if (typeof parsed !== 'object' || parsed === null) return null;
	const ids = (parsed as { ids?: unknown }).ids;
	if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_PUBLISH_BATCH) return null;
	if (!ids.every((id): id is string => typeof id === 'string' && id.length > 0)) return null;
	return ids;
}

/**
 * POST /api/publish：把已 ready 的队列项迁移到 published，并逐项写审计。
 *
 * **本任务只做状态流转，不落盘**（硬约束）：`ready → published` 的迁移 + 审计记录；
 * 真正的 src/content/ 与 public/img/ 落盘由 A15 负责。返回 shared 契约的
 * `PublishResponseBody`（`{ published, failed }`）。非 ready 的项按 E_STATE 逐项
 * 失败（不中断整批），与前端「逐项展示结果」的预期一致。
 */
async function handlePublishRoute(
	req: IncomingMessage,
	res: ServerResponse,
	wiring: AdminWiring,
): Promise<void> {
	let raw: string;
	try {
		raw = await readBody(req, JSON_BODY_LIMIT_BYTES);
	} catch {
		sendError(res, 413, apiError('E_SIZE', '请求体过大。'));
		return;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		sendError(res, 400, apiError('E_STATE', '请求体不是合法 JSON。'));
		return;
	}
	const ids = parsePublishIds(parsed);
	if (ids === null) {
		sendError(res, 400, apiError('E_STATE', '请求体缺少合规的 ids 列表。'));
		return;
	}

	const published: string[] = [];
	const failed: { id: string; error: ApiError }[] = [];
	for (const id of ids) {
		const item = wiring.queue.get(id);
		if (item === undefined) {
			failed.push({ id, error: apiError('E_STATE', '队列项不存在。') });
			continue;
		}
		try {
			// 状态迁移由 queue.transition 独占（含 LEGAL_TRANSITIONS 校验）；
			// from 传实际 stage，非 ready 会因迁移表不含 ready→published 而抛 E_STATE。
			wiring.queue.transition(id, item.stage, 'published');
			published.push(id);
			wiring.audit.record({
				operation: 'publish',
				outcome: 'success',
				route: null,
				errorCode: null,
				count: 1,
			});
		} catch (error) {
			const apiErr = classifyUploadError(error);
			failed.push({ id, error: apiErr });
			wiring.audit.record({
				operation: 'publish',
				outcome: 'failure',
				route: null,
				errorCode: apiErr.code,
				count: 1,
			});
		}
	}
	sendJson(res, 200, { published, failed });
}

// ============================================================================
// 二、中间件链：环回 → 鉴权 → 路由
// ============================================================================

/**
 * 提取 socket 远端地址。**只信 socket**，不读任何可伪造的头
 * （Host / X-Forwarded-For / X-Real-IP 一律不采信）。
 */
export function remoteAddressOf(req: IncomingMessage): string | undefined {
	return req.socket.remoteAddress ?? undefined;
}

/** 判定路径是否为已登记的 API 路由（含两条带参路由）。 */
function isRegisteredApiPath(pathname: string): boolean {
	if (API_ROUTE_TABLE.some((route) => route.path === pathname)) return true;
	return /^\/api\/queue\/[^/]+\/(retry|cancel)$/.test(pathname);
}

/** 已知路由要求的方法；未知路径返回 null。 */
function methodOfRegisteredRoute(pathname: string): HttpMethod | null {
	const exact = API_ROUTE_TABLE.find((route) => route.path === pathname);
	if (exact !== undefined) return exact.method;
	if (/^\/api\/queue\/[^/]+\/(retry|cancel)$/.test(pathname)) return 'POST';
	return null;
}

/** 解析 `/api/queue/:id/(retry|cancel)`；不匹配返回 null。id 已做解码。 */
function matchQueueItemAction(pathname: string): { id: string; action: 'retry' | 'cancel' } | null {
	const match = /^\/api\/queue\/([^/]+)\/(retry|cancel)$/.exec(pathname);
	if (match === null) return null;
	const rawId = match[1];
	const action = match[2];
	if (rawId === undefined || (action !== 'retry' && action !== 'cancel')) return null;
	// 路径段由 buildRetryPath/buildCancelPath 用 encodeURIComponent 编码；
	// 解码失败（畸形转义）按「未知路径」处理，不进业务层。
	try {
		return { id: decodeURIComponent(rawId), action };
	} catch {
		return null;
	}
}

/** 读取请求体文本（有界：超限即拒，不读一半）。 */
function readBody(req: IncomingMessage, limitBytes: number): Promise<string> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		let total = 0;
		req.on('data', (chunk: Buffer) => {
			total += chunk.length;
			if (total > limitBytes) {
				reject(new Error('body too large'));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on('end', () => {
			resolve(Buffer.concat(chunks).toString('utf8'));
		});
		req.on('error', reject);
	});
}

/**
 * POST /api/editor/save：编辑器保存（A11）。
 *
 * 双校验的服务端一半：handleEditorSave 与前端共用 shared/frontmatter.ts 的
 * validateDraft。**不落盘**——保存只是把结构化草稿交回前端（随后由 A12 挂到
 * 队列项上），落盘 src/content/ 仍是 published 阶段的职责（铁律 7）。
 */
function handleEditorSaveRoute(req: IncomingMessage, res: ServerResponse): void {
	void (async () => {
		let raw: string;
		try {
			raw = await readBody(req, JSON_BODY_LIMIT_BYTES);
		} catch {
			sendError(res, 413, apiError('E_SIZE', '请求体过大。'));
			return;
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			sendError(res, 400, apiError('E_STATE', '请求体不是合法 JSON。'));
			return;
		}
		const result = handleEditorSave(parsed);
		if (!result.ok) {
			// 字段级错误上屏：message 是 shared/frontmatter.ts 生成的脱敏文案。
			sendJson(res, 400, { ok: false, errors: result.errors });
			return;
		}
		sendJson(res, 200, { ok: true, markdown: result.markdown });
	})();
}

/**
 * POST /api/preview：卡片预览（A11）。
 *
 * 服务端渲染真实的 src/components/ContentCard.astro 并返回 HTML 片段。
 * 失败不阻塞编辑：返回 200 + error 字段，让前端在预览区显示脱敏原因，
 * 表单本身仍可提交（预览是辅助信息，不是提交前提）。
 */
async function handlePreviewRoute(req: IncomingMessage, res: ServerResponse): Promise<void> {
	let raw: string;
	try {
		raw = await readBody(req, JSON_BODY_LIMIT_BYTES);
	} catch {
		sendError(res, 413, apiError('E_SIZE', '请求体过大。'));
		return;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		sendError(res, 400, apiError('E_STATE', '请求体不是合法 JSON。'));
		return;
	}
	const draft = extractPreviewDraft(parsed);
	if (draft === null) {
		sendError(res, 400, apiError('E_STATE', '请求体缺少合规的 draft 对象。'));
		return;
	}
	const variant = extractVariant(parsed);
	const result = await renderCard(draft, variant);
	// 预览失败也返回 200：前端按 error 字段展示，不当成请求失败。
	sendJson(res, 200, { html: result.html, error: result.error });
}

/** 从预览请求体提取 draft；不合规返回 null。 */
function extractPreviewDraft(parsed: unknown): ManifestDraftLike | null {
	if (typeof parsed !== 'object' || parsed === null) {
		return null;
	}
	const candidate = parsed as { draft?: unknown };
	const draft = candidate.draft;
	if (typeof draft !== 'object' || draft === null) {
		return null;
	}
	const d = draft as Record<string, unknown>;
	if (
		typeof d.title !== 'string' ||
		typeof d.date !== 'string' ||
		typeof d.summary !== 'string' ||
		typeof d.slug !== 'string' ||
		!Array.isArray(d.tags)
	) {
		return null;
	}
	return {
		title: d.title,
		date: d.date,
		type: typeof d.type === 'string' ? (d.type as ManifestDraftLike['type']) : 'note',
		summary: d.summary,
		tags: d.tags.filter((tag): tag is string => typeof tag === 'string'),
		publish: d.publish === true,
		draft: d.draft !== false,
		reviewed: d.reviewed === true,
		slug: d.slug,
		route: typeof d.route === 'string' ? d.route : '',
	};
}

/** 预览请求里的 draft 形态（与 shared 的 ManifestDraft 结构一致）。 */
interface ManifestDraftLike {
	title: string;
	date: string;
	type: 'note' | 'case' | 'life' | 'resume';
	summary: string;
	tags: string[];
	publish: boolean;
	draft: boolean;
	reviewed: boolean;
	slug: string;
	route: string;
}

/** 从预览请求体提取变体；缺省或非法值回落 default。 */
function extractVariant(parsed: unknown): CardVariant {
	if (typeof parsed !== 'object' || parsed === null) {
		return 'default';
	}
	const variant = (parsed as { variant?: unknown }).variant;
	if (variant === 'compact' || variant === 'minimal' || variant === 'featured') {
		return variant;
	}
	return 'default';
}

/** 鉴权失败的统一出口：401 + 固定脱敏文案，**绝不回显令牌**。 */
function rejectUnauthorized(
	res: ServerResponse,
	reason: 'missing' | 'invalid' | 'locked',
	retryAfterMs: number,
): void {
	if (reason === 'locked') {
		sendError(res, 401, apiError('E_AUTH', '尝试次数过多，登录已暂时锁定，请稍后再试。'), {
			'Retry-After': String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
		});
		return;
	}
	// 缺失与错误用同一文案，不向调用方区分，减少试探信息。
	sendError(res, 401, apiError('E_AUTH', '需要有效的访问令牌。'));
}

/**
 * 处理一个请求。导出以便单测直接驱动（无需真实监听端口）。
 *
 * 判序即语义：
 *   1. 非环回来源 → 403。
 *   2. 登录握手 POST /api/login → 走 AuthGuard + login 级限流，成功 200
 *      （响应体带一次性 CSRF token）否则 401。
 *   3. 其余 API 路径 → 先过令牌鉴权；再过安全中间件（同源 → CSRF → 限流）；
 *      过闸后：已登记路由 → 对应业务处理器（A14 接线），未知 → 404。
 *   4. 非 API 路径 → 404（不泄露内部结构，也无令牌要求）。
 *
 * 登录握手为什么不过安全中间件：浏览器发起登录时手里还没有 CSRF token
 * （token 正是登录成功后才下发的），要求它携带会形成死锁。登录由
 * 「环回 + 令牌 + login 级限流 + AuthGuard 的失败锁定」四道闸保护，
 * 其中限流与锁定正是为它准备的。
 *
 * wiring 缺省时（A03 骨架形态 / A11 e2e 只驱动编辑器与预览），业务路由回落
 * 「未实现」501——但那不是生产形态：`startAdminServer` 恒组装完整 wiring。
 */
export function handleRequest(
	req: IncomingMessage,
	res: ServerResponse,
	guard: AuthGuard,
	security?: SecurityGate,
	wiring?: AdminWiring,
): void {
	const address = remoteAddressOf(req);
	if (!isLoopbackAddress(address)) {
		// 非环回：一律拒绝，且不回显来源地址。
		sendError(res, 403, apiError('E_AUTH', '仅接受来自本机环回地址的请求。'));
		return;
	}

	const method = req.method ?? 'GET';
	const url = new URL(req.url ?? '/', `http://${SERVER_HOST}:${SERVER_PORT}`);
	const pathname = url.pathname;

	// —— 登录握手 ——
	if (pathname === LOGIN_PATH) {
		if (method !== 'POST') {
			sendError(res, 405, apiError('E_AUTH', '登录握手只接受 POST。'));
			return;
		}
		// login 级限流：登录是令牌枚举与密码喷射的主战场，故分级最严
		//（5 次/分钟，见 ratelimit.ts 的 DEFAULT_LIMITS.login）。
		// 与 AuthGuard 的「5 次失败锁 15 分钟」叠加：前者按频率、后者按失败。
		//
		// 判序说明（两个闸的配额都是 5，谁先生效取决于调用形状）：
		//   限流在前——它计的是「所有到达的登录尝试」（含成功），
		//   而 AuthGuard 计的是「连续失败」。把限流放在前面意味着：
		//   即使攻击者手里有正确令牌，也无法用它在 1 分钟内刷进第 6 次；
		//   反过来，若 AuthGuard 先判，则「5 次失败即锁」会在第 5 次触发，
		//   而限流要到第 6 次才触发——前者的窗口更长、更早拦下爆破。
		//   两者叠加后的实际效果：第 5 次失败同时触发锁定与配额耗尽，
		//   第 6 次起两种拒绝（401+Retry-After / 429+Retry-After）都可能出现，
		//   由请求到达顺序决定。这对使用方无差别——都是「稍后再试」。
		if (security !== undefined) {
			const verdict = security.hitRateLimit('login', remoteAddressOf(req) ?? 'unknown');
			if (!verdict.allowed) {
				rejectRateLimited(res, verdict.retryAfterMs);
				return;
			}
		}
		const auth = guard.verifyHeader(req.headers.authorization);
		if (!auth.ok) {
			rejectUnauthorized(res, auth.reason, auth.retryAfterMs);
			return;
		}
		// 200 即代表令牌有效；A04 据此写入 sessionStorage。
		// CSRF token 只出现在这个响应体里——它是「登录成功的证明」，
		// 也是此后所有写操作的钥匙。响应体不含登录令牌本身。
		if (security !== undefined) {
			const csrf = security.issueCsrf();
			sendJson(res, 200, { ok: true, csrfToken: csrf.token });
			return;
		}
		sendJson(res, 200, { ok: true });
		return;
	}

	// —— 其余 API：先鉴权 ——
	if (pathname.startsWith('/api/')) {
		const auth = guard.verifyHeader(req.headers.authorization);
		if (!auth.ok) {
			rejectUnauthorized(res, auth.reason, auth.retryAfterMs);
			return;
		}
		if (security !== undefined) {
			// 同源 → CSRF → 限流。三道闸都在 security.ts 内，
			// 这里只按顺序调用；任一不过，它已直接写好 403/429 响应。
			const outcome = createSecurityMiddleware({ gate: security })(req, res, pathname);
			if (!outcome.ok) return;
		}
		if (!isRegisteredApiPath(pathname)) {
			sendError(res, 404, apiError('E_STATE', '未知的 API 路径。'));
			return;
		}
		const expected = methodOfRegisteredRoute(pathname);
		if (expected !== null && expected !== method) {
			sendError(res, 405, apiError('E_STATE', `该路径只接受 ${expected}。`));
			return;
		}
		// —— A11 编辑器两条路由 ——
		// 读 body 后交给对应处理器；处理器只做纯校验/渲染，不落盘。
		if (pathname === EDITOR_SAVE_PATH) {
			handleEditorSaveRoute(req, res);
			return;
		}
		if (pathname === PREVIEW_PATH) {
			void handlePreviewRoute(req, res);
			return;
		}
		// —— A14 接线：五条业务路由（A05/A07/A12） ——
		// 全部经 wiring 转发到各自模块；index.ts 不实现任何判定本体。
		if (wiring !== undefined) {
			if (pathname === QUEUE_PATH && method === 'GET') {
				sendJson(res, 200, { state: wiring.queue.snapshot() });
				return;
			}
			if (pathname === UPLOAD_PATH && method === 'POST') {
				void handleUploadRoute(req, res, wiring);
				return;
			}
			if (pathname === PUBLISH_PATH && method === 'POST') {
				void handlePublishRoute(req, res, wiring);
				return;
			}
			const itemAction = matchQueueItemAction(pathname);
			if (itemAction !== null && method === 'POST') {
				if (itemAction.action === 'retry') {
					handleRetryRoute(res, wiring, itemAction.id);
				} else {
					void handleCancelRoute(res, wiring, itemAction.id);
				}
				return;
			}
		}
		// 已登记、鉴权通过，但 wiring 未组装（骨架形态）——回落「未实现」。
		sendError(res, 501, apiError('E_STATE', '该接口尚未实现。'));
		return;
	}

	// —— 非 API：404 ——
	sendError(res, 404, apiError('E_STATE', '未找到该资源。'));
}

// ============================================================================
// 三、服务启动
// ============================================================================

/** 打印到终端的信息集合。抽成纯函数，便于测试断言「令牌只出现在这里」。 */
export function startupBanner(token: string, host: string, port: number): string[] {
	return [
		'──────────────────────────────────────────────',
		'admin 本地服务已启动（仅环回可达）',
		`  监听：http://${host}:${port}`,
		`  ${TOKEN_BANNER} ${token}`,
		'  该令牌仅在本次运行有效；不写入任何文件，也不进入日志。',
		'  浏览器打开上面的地址，把令牌粘贴进登录表单即可。',
		'──────────────────────────────────────────────',
	];
}

export interface AdminServerOptions {
	/** 覆盖令牌（测试用）；缺省时随机生成。 */
	token?: string;
	/** 覆盖时钟（测试用，透传给 AuthGuard 与 SecurityGate）。 */
	now?: () => number;
	/** 覆盖端口（测试用）。 */
	port?: number;
	/** 覆盖监听地址（测试用）；生产恒为 127.0.0.1。 */
	host?: string;
	/** 启动横幅的输出目标；缺省写 stdout。测试注入以捕获输出。 */
	log?: (line: string) => void;
	/**
	 * 安全闸配置（A06）。缺省时用生产默认（2 小时 CSRF TTL、分级限流默认值）。
	 * 传 `undefined` 表示启用；**不传 null**——null 会让安全闸整个关掉，
	 * 那在本地面向单用户的工具里同样是不可接受的降级。
	 */
	security?: SecurityGateOptions;
	/**
	 * staging 根目录（A05 落盘 / A07 队列读回 / A08 校验共用）。缺省
	 * `.staging/incoming`（已 gitignore）。测试注入临时目录以隔离文件系统。
	 */
	incomingDir?: string;
	/**
	 * 队列快照持久化路径（A07）。缺省 `<incomingDir>/../queue.json`。
	 * 测试可指向临时文件或关持久化（见 queuePersist）。
	 */
	queueSnapshotPath?: string;
	/** 是否持久化队列快照（A07）。缺省 true；测试可关。 */
	queuePersist?: boolean;
	/** 审计日志配置（A12）。缺省写 `data/audit/admin-audit.jsonl`。 */
	audit?: AuditLogOptions;
	/** Python 防线依赖（A09）。缺省 repoRoot=进程 cwd、解释器=python。 */
	pipeline?: Partial<PipelineDeps>;
	/**
	 * 队列阶段处理器覆盖（测试用）。缺省由 buildStageHandlers 组装真实处理器
	 * （A08 四闸 + A09 扫描/转换）。测试注入 no-op 以隔离文件系统与 Python。
	 */
	stageHandlers?: Partial<Record<Stage, StageHandler>>;
}

export interface AdminServer {
	/** 实际监听的地址与端口。 */
	readonly address: string;
	readonly port: number;
	/** 本次运行的令牌（供测试使用；生产不在任何地方留存）。 */
	readonly token: string;
	/** 三道安全闸（同源 / CSRF / 限流），供测试驱动与运维观测。 */
	readonly security: SecurityGate;
	/** 队列状态机（A07），供测试驱动与运维观测。 */
	readonly queue: UploadQueue;
	/** 审计日志（A12），供测试驱动与运维观测。 */
	readonly audit: AuditLog;
	/** 底层 http.Server，供测试关闭。 */
	readonly server: ReturnType<typeof createServer>;
	/** 关闭服务。 */
	close(): Promise<void>;
}

/**
 * 创建并启动 admin 服务。
 *
 * 绑定地址**恒为环回**：默认 SERVER_HOST（127.0.0.1）。host 参数仅测试可覆盖，
 * 且调用方一旦传入非环回地址将被拒绝——避免有人用「可配置」把服务开上公网。
 */
export function startAdminServer(options: AdminServerOptions = {}): Promise<AdminServer> {
	const host = options.host ?? SERVER_HOST;
	if (!isLoopbackAddress(host)) {
		return Promise.reject(
			new Error(
				`拒绝绑定非环回地址 ${host}：admin 只允许监听 127.0.0.1（docs/admin-架构设计.md §2.1）。`,
			),
		);
	}
	const port = options.port ?? SERVER_PORT;
	const token = options.token ?? generateToken();
	const guard = new AuthGuard({
		token,
		...(options.now !== undefined ? { now: options.now } : {}),
	});
	const security = new SecurityGate({
		...(options.now !== undefined ? { now: options.now } : {}),
		...options.security,
	});
	const log = options.log ?? ((line: string) => process.stdout.write(`${line}\n`));

	// —— A14 组装：把 A05/A07/A08/A09/A12 接成一套可用的 wiring ——
	const incomingDir = options.incomingDir ?? DEFAULT_INCOMING_DIR;
	const audit = new AuditLog(options.audit ?? { path: DEFAULT_AUDIT_PATH });
	const pipeline: PipelineDeps = {
		repoRoot: process.cwd(),
		sourceRoot: incomingDir,
		...options.pipeline,
	};
	const queue = new UploadQueue({
		incomingDir,
		...(options.queueSnapshotPath !== undefined ? { snapshotPath: options.queueSnapshotPath } : {}),
		...(options.queuePersist !== undefined ? { persist: options.queuePersist } : {}),
		handlers: options.stageHandlers ?? buildStageHandlers({ audit, pipeline, incomingDir }),
	});
	const wiring: AdminWiring = {
		queue,
		audit,
		pipeline,
		incomingDir,
		pump: createQueuePump(queue),
	};

	const server = createServer((req, res) => {
		try {
			handleRequest(req, res, guard, security, wiring);
		} catch {
			// 兜底：任何未预期异常都归一为脱敏 500，绝不回显异常细节（可能含路径）。
			if (!res.headersSent) {
				sendError(res, 500, apiError('E_STATE', '服务内部错误。'));
			} else {
				res.end();
			}
		}
	});

	return new Promise<AdminServer>((resolvePromise, rejectPromise) => {
		server.once('error', rejectPromise);
		// 崩溃恢复：读 .staging/queue.json 重建队列（非终态回 pending），
		// 再监听端口——避免「端口已开但队列未恢复」的窗口。
		void queue.restore().finally(() => {
			server.listen(port, host, () => {
				const addressInfo = server.address();
				const actualPort =
					typeof addressInfo === 'object' && addressInfo !== null ? addressInfo.port : port;
				for (const line of startupBanner(token, host, actualPort)) log(line);
				resolvePromise({
					address: host,
					port: actualPort,
					token,
					security,
					queue,
					audit,
					server,
					close: () =>
						new Promise<void>((done) => {
							server.close(() => done());
						}),
				});
			});
		});
	});
}

// 仅在被直接运行时才启动（被测试 import 时不产生副作用）。
if (import.meta.main) {
	startAdminServer().catch((error: unknown) => {
		const reason = error instanceof Error ? error.message : '未知错误';
		process.stderr.write(`admin 服务启动失败：${reason}\n`);
		process.exitCode = 1;
	});
}
