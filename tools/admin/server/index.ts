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
 *   - **admin 融入主程序**：`createAdminHandler()` 把上述装配与请求处理打包成
 *     一个可挂载的 `(req, res) => void`，使 admin 既能独立监听 `:4322`
 *     （`startAdminServer`），也能作为 Astro dev server 的 middleware 挂在
 *     `:4321/admin/` 下（astro.config.mjs，dev-only）。两种模式共用同一份
 *     装配与同一道中间件链，判序与安全口径零差异。
 *
 * 明确不做（避免越界到其它卡）：
 *   - **不实现**同源校验、CSRF、限流的判定逻辑本体——那是 A06 的 security.ts；
 *     本文件只负责**按正确顺序调用它**（鉴权之后、路由之前）。
 *   - **不实现**判定/扫描/转换/落盘的判定本体——分别归 validate.ts / pipeline.ts /
 *     upload.ts / publish.ts；本文件只把它们的入口按正确顺序串起来（接线）。
 *   - **不 import** src/ 下任何模块（硬约束），也不 import web/。
 *   - `POST /api/publish` 做 **ready → published 的状态迁移 + 审计**，并调用
 *     `publish()` 真实落盘 src/content/ 与 public/img/（落盘逻辑全在 publish.ts，
 *     本文件不另写任何写盘代码）。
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
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
	API_ROUTES,
	API_ROUTE_TABLE,
	SERVER_HOST,
	SERVER_PORT,
	UPLOAD_DRAFT_FIELD_NAME,
	type HttpMethod,
} from '../shared/protocol.ts';
import {
	ERROR_CATEGORY_BY_CODE,
	HTTP_STATUS_BY_CODE,
	MAX_REQUEST_BODY_BYTES,
	type ApiError,
	type ErrorCode,
	type ManifestDraft,
	type Stage,
	type UploadTask,
	type VaultImportRequest,
} from '../shared/types.ts';
import { AuditLog, type AuditLogOptions } from './audit.ts';
import { AuthGuard, generateToken, isLoopbackAddress } from './auth.ts';
import { handleEditorSave } from './editor.ts';
import { PipelineInputError, runConvert, runScanner, type PipelineDeps } from './pipeline.ts';
import { renderCard, type CardVariant } from './preview.ts';
import { QueueError, UploadQueue, type StageHandler } from './queue.ts';
import {
	publish,
	PublishError,
	referencedImageNames,
	type PublishDeps,
	type PublishImage,
	type PublishItem,
} from './publish.ts';
import {
	createSecurityMiddleware,
	rejectRateLimited,
	SecurityGate,
	type SecurityGateOptions,
} from './security.ts';
import { serveStatic } from './static.ts';
import {
	extractBoundary,
	parseMultipart,
	readUploadBody,
	selectFileParts,
	selectTextParts,
	storeUploadParts,
	UploadRejectedError,
	type StoredUpload,
	type UploadPart,
} from './upload.ts';
import { ValidationError, checkExtension, validateStoredFile } from './validate.ts';
import { normalizeDraft, validateDraft } from '../shared/frontmatter.ts';
import {
	importCandidates,
	listCandidates,
	resolveVaultRoot,
	VaultInputError,
	VaultNotConfiguredError,
	type VaultDeps,
} from './vault.ts';

/** 登录握手路径。A04 的 auth-client.ts 的 LOGIN_PATH 与此一致。 */
export const LOGIN_PATH = '/api/login';

/** 编辑器保存路径（A11）。 */
export const EDITOR_SAVE_PATH = API_ROUTES.editorSave;

/** 卡片预览路径（A11）。 */
export const PREVIEW_PATH = API_ROUTES.preview;

/** 上传路径（A05）。 */
export const UPLOAD_PATH = API_ROUTES.upload;

/** 知识库候选列表路径（B2）。 */
export const VAULT_CANDIDATES_PATH = API_ROUTES.vaultCandidates;

/** 知识库入队路径（B2）。 */
export const VAULT_IMPORT_PATH = API_ROUTES.vaultImport;

/** 队列快照路径（A07）。 */
export const QUEUE_PATH = API_ROUTES.queue;

/** 发布路径（A14 接线；落盘经 publish.ts 真实执行）。 */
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

/** startAdminServer / createAdminHandler 组装出来的一组模块实例，供路由处理器共享。 */
export interface AdminWiring {
	readonly queue: UploadQueue;
	readonly audit: AuditLog;
	/** Python 防线依赖（repoRoot / 解释器 / adapter 路径）。 */
	readonly pipeline: PipelineDeps;
	/** 上传落盘目录（`.staging/incoming/` 绝对路径），队列读回与校验共用。 */
	readonly incomingDir: string;
	/** 后台推进队列（幂等；处理至多 concurrency 个/轮，直到无 pending）。 */
	readonly pump: () => void;
	/**
	 * 知识库导入依赖（B2）；`ADMIN_VAULT_ROOT` 未配置时为 null——
	 * 此时两条 vault 路由返回「功能未配置」，而不是猜一个路径静默工作。
	 */
	readonly vault: VaultDeps | null;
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
 * **决策 1：上传时携带 manifest**。multipart 里除文件外可带一个 draft 文本字段
 * （编辑器产出的 `ManifestDraft` JSON）。服务端用 `validateDraft()` **重新校验**
 * 后挂到入队项上（不信任前端构造）；校验不通过或缺失时**不挂**（保持 null），
 * 由发布阶段的 deny-by-default 拦下。挂上的草稿随条目流转到发布阶段。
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
		// 决策 1：取出可选的 draft 文本字段（编辑器产出的 ManifestDraft JSON），
		// 服务端**重新校验**后才挂到条目上——不信任前端随意构造。
		const manifest = parseUploadDraft(selectTextParts(parts));
		const stored: StoredUpload[] = await storeUploadParts(parts, {
			directory: wiring.incomingDir,
		});
		const accepted = wiring.queue.enqueue(
			stored.map((entry) => ({
				originalName: entry.originalName,
				storedName: entry.id,
				size: entry.size,
				extension: checkExtension(entry.originalName),
				manifest,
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

/** 上传时携带的 draft 字段名（协议常量，与前端 queue-client 一致）。 */
export const UPLOAD_DRAFT_FIELD = UPLOAD_DRAFT_FIELD_NAME;

/**
 * 从 multipart 文本字段里解析可选的 draft，并用 `validateDraft` 重新校验。
 *
 * 返回挂到队列项上的 `ManifestDraft | null`：
 *   - 无 draft 字段 / JSON 解析失败 / 结构不合规 / `validateDraft` 不通过 → **null**
 *     （不挂草稿；发布时因缺 type/slug 被拒，失效方向是漏发，安全）；
 *   - 通过校验 → `normalizeDraft` 归一后返回（route 重算、source 去空白、
 *     publish/draft 按 reviewed 收紧）。
 *
 * **绝不信任前端构造**：校验与归一都用 shared/frontmatter.ts 的同一份实现
 * （与编辑器保存的双校验同源），服务端是真正的门。
 */
function parseUploadDraft(parts: readonly UploadPart[]): ManifestDraft | null {
	const part = parts.find((entry) => entry.fieldName === UPLOAD_DRAFT_FIELD);
	if (part === undefined) {
		return null;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(part.data.toString('utf8'));
	} catch {
		return null;
	}
	const draft = extractEditorDraft(parsed);
	if (draft === null) {
		return null;
	}
	const validation = validateDraft(draft);
	if (!validation.ok) {
		return null;
	}
	return normalizeDraft(draft);
}

/**
 * 从上传 draft JSON 里提取草稿对象；结构不合规返回 null。
 *
 * 与 server/editor.ts 的 extractDraft 同组必要条件（REQUIRED_FIELDS 的字符串项 +
 * tags），额外携带 source。抽成独立函数而非 import editor.ts 的私有实现，
 * 是为了让上传路径只依赖 shared/frontmatter.ts 这一份校验实现。
 */
function extractEditorDraft(value: unknown): ManifestDraft | null {
	if (typeof value !== 'object' || value === null) {
		return null;
	}
	const d = value as Partial<ManifestDraft>;
	const stringFieldsOk =
		typeof d.title === 'string' &&
		typeof d.date === 'string' &&
		typeof d.summary === 'string' &&
		typeof d.slug === 'string' &&
		typeof d.route === 'string' &&
		typeof d.type === 'string';
	const tagsOk = Array.isArray(d.tags) && d.tags.every((tag) => typeof tag === 'string');
	if (!stringFieldsOk || !tagsOk) {
		return null;
	}
	const tags: string[] = [];
	for (const tag of d.tags as unknown[]) {
		if (typeof tag === 'string') {
			tags.push(tag);
		}
	}
	return {
		title: d.title as string,
		date: d.date as string,
		type: d.type as ManifestDraft['type'],
		summary: d.summary as string,
		tags,
		publish: d.publish === true,
		draft: d.draft !== false,
		reviewed: d.reviewed === true,
		slug: d.slug as string,
		route: d.route as string,
		...(typeof d.source === 'string' ? { source: d.source } : {}),
	};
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
 * 从队列项构造 `PublishItem`：正文 + 该篇引用的图片（硬约束 3）。
 *
 * **图片按「被引用才复制」**：`imageByOriginalName` 是 staging 里**全部**图片
 * 的 `originalName → 落盘文件名` 映射（来自队列快照）；对正文跑
 * `referencedImageNames()` 取引用名，逐名映射到 `PublishImage`。未被正文引用的
 * 图片**不进 images**——否则会把 incoming 目录整个倒进 `public/`（铁律 6）。
 *
 * `storedName`/`extension` 恒有值；`source` 从 manifest 带出（缺失则不传，
 * 交 publish 的 preflight 走 deny-by-default）。
 */
function toPublishItem(
	item: UploadTask,
	imageByOriginalName: ReadonlyMap<string, string>,
	incomingDir: string,
): PublishItem {
	const manifest = item.manifest;
	const images: PublishImage[] = [];
	if (item.extension === 'md') {
		const text = readStagingText(incomingDir, item.storedName);
		for (const name of referencedImageNames(text)) {
			const storedName = imageByOriginalName.get(name);
			if (storedName !== undefined) {
				images.push({ storedName, originalName: name });
			}
		}
	}
	return {
		id: item.id,
		storedName: item.storedName,
		...(manifest?.source !== undefined && manifest.source.length > 0
			? { source: manifest.source }
			: {}),
		type: manifest?.type ?? 'note',
		slug: manifest?.slug ?? '',
		...(images.length > 0 ? { images } : {}),
	};
}

/** 同步读 staging 正文（读失败返回空串——图片过滤退化为「零图片」，不会误发）。 */
function readStagingText(incomingDir: string, storedName: string): string {
	try {
		return readFileSync(join(incomingDir, storedName), 'utf8');
	} catch {
		return '';
	}
}

/**
 * staging 里全部图片的 `originalName → storedName` 映射（来自队列快照）。
 *
 * 用队列项而不是扫目录：队列项本就携带 originalName 与 storedName（A05 落盘时
 * 已记下），无需再猜文件名。仅收 png/jpg/webp（可发布的图片扩展名）。
 */
function buildImageMap(wiring: AdminWiring): Map<string, string> {
	const map = new Map<string, string>();
	for (const item of wiring.queue.snapshot().items) {
		if (item.extension === 'png' || item.extension === 'jpg' || item.extension === 'webp') {
			map.set(item.originalName, item.storedName);
		}
	}
	return map;
}

/** 由 wiring 组装 publish() 的依赖（repoRoot + Python 解释器/适配器 + incomingDir）。 */
function publishDeps(wiring: AdminWiring): PublishDeps {
	return {
		repoRoot: wiring.pipeline.repoRoot,
		incomingDir: wiring.incomingDir,
		...(wiring.pipeline.python !== undefined ? { python: wiring.pipeline.python } : {}),
		...(wiring.pipeline.adapter !== undefined ? { adapter: wiring.pipeline.adapter } : {}),
	};
}

/**
 * POST /api/publish：把已 ready 的队列项**真实落盘**（TM-001 的最后一段链路）。
 *
 * 流程（判序即语义）：
 *   ① 逐项前置检查——非 ready → E_STATE；manifest 缺 type/slug → E_STATE。
 *      两类都是**逐项失败**（不中断整批，与前端逐项展示结果的预期一致），
 *      且**不兜底猜测**（硬约束 2）。
 *   ② 对通过前置检查的项构造 `PublishItem`（图片按被引用筛选，硬约束 3），
 *      一次性交给 `publish()`——**落盘逻辑完全走 publish.ts 原路径**，本文件
 *      不另写任何写盘代码（硬约束 1）。preflight 的 policy 再判定 + scan 再扫描
 *      + 冲突预检 + 原子写全部由 publish.ts 执行。
 *   ③ 成功项：状态迁移 ready → published（queue.transition 独占）+ audit 记录
 *      **内容路径**；失败项：audit 记录**脱敏错误码**。
 *
 * 整批中止语义（E_POLICY/E_SCAN/E_CONFLICT）：publish() 抛 PublishError 时
 * **零内容写入**，本函数把该批全部候选项按同一错误码记入 failed（逐项），
 * 与「整批不落盘」一致。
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

	// —— ① 逐项前置检查，收集可发布的项 ——
	const candidates: UploadTask[] = [];
	for (const id of ids) {
		const item = wiring.queue.get(id);
		if (item === undefined) {
			failed.push({ id, error: apiError('E_STATE', '队列项不存在。') });
			continue;
		}
		if (item.stage !== 'ready') {
			failed.push({ id, error: apiError('E_STATE', '仅 ready 的项可发布。') });
			continue;
		}
		if (item.manifest === null || item.manifest.slug.length === 0) {
			// 缺 slug（或整份 manifest）即拒绝——**不兜底猜测**（硬约束 2）。
			failed.push({ id, error: apiError('E_STATE', '缺少 manifest（slug），无法确定落盘路径。') });
			continue;
		}
		candidates.push(item);
	}

	if (candidates.length > 0) {
		// —— ② 交给 publish() 真实落盘（唯一写盘路径，硬约束 1） ——
		const imageByOriginalName = buildImageMap(wiring);
		const publishItems = candidates.map((item) =>
			toPublishItem(item, imageByOriginalName, wiring.incomingDir),
		);
		try {
			const result = await publish(publishDeps(wiring), publishItems);
			const byId = new Map(result.items.map((entry) => [entry.id, entry]));
			for (const item of candidates) {
				const entry = byId.get(item.id);
				if (entry?.ok === true && entry.contentRelPath !== null) {
					// 状态迁移由 queue.transition 独占（含 LEGAL_TRANSITIONS 校验）。
					wiring.queue.transition(item.id, 'ready', 'published');
					published.push(item.id);
					wiring.audit.record({
						operation: 'publish',
						outcome: 'success',
						// audit 记录**内容路径**（元数据，非正文；脱敏铁律允许）。
						route: `/${entry.contentRelPath}`,
						errorCode: null,
						count: 1,
					});
				} else {
					const apiErr = entry?.error ?? apiError('E_STATE', '落盘失败。');
					failed.push({ id: item.id, error: apiErr });
					wiring.audit.record({
						operation: 'publish',
						outcome: 'failure',
						route: null,
						errorCode: apiErr.code,
						count: 1,
					});
				}
			}
		} catch (error) {
			// publish() 抛错 = 整批中止（零内容写入）：本批候选项全部按同一码失败。
			const apiErr =
				error instanceof PublishError
					? error.toApiError()
					: apiError('E_STATE', '落盘失败，详情见服务端审计日志（已脱敏）。');
			const denied = apiErr.code === 'E_POLICY' || apiErr.code === 'E_SCAN';
			for (const item of candidates) {
				failed.push({ id: item.id, error: apiErr });
				wiring.audit.record({
					operation: 'publish',
					outcome: denied ? 'denied' : 'failure',
					route: null,
					errorCode: apiErr.code,
					count: 1,
				});
			}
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

/**
 * GET /api/vault/candidates：知识库公开候选列表（B2）。
 *
 * 只返元数据（source/title/date/reason）——契约见 shared/types.ts 的
 * VaultCandidate：列表阶段不读 vault 正文，私有内容连内存都不进。
 * `ADMIN_VAULT_ROOT` 未配置 → 501「功能未配置」（不猜路径）。
 */
function handleVaultCandidatesRoute(res: ServerResponse, wiring: AdminWiring): void {
	void (async () => {
		if (wiring.vault === null) {
			sendError(res, 501, apiError('E_STATE', new VaultNotConfiguredError().message));
			return;
		}
		try {
			const candidates = await listCandidates(wiring.vault);
			sendJson(res, 200, { candidates });
		} catch {
			// 防线起不来/返回结构不符契约：脱敏 500，详情只进服务端审计日志。
			wiring.audit.record({
				operation: 'vault.candidates',
				outcome: 'failure',
				route: VAULT_CANDIDATES_PATH,
				errorCode: 'E_CONVERT',
				count: null,
			});
			sendError(res, 500, apiError('E_CONVERT', '防线执行失败，详情见服务端审计日志（已脱敏）。'));
			return;
		}
		// 只读列表也记一条：操作可观测；只记路由，不记候选路径清单。
		wiring.audit.record({
			operation: 'vault.candidates',
			outcome: 'success',
			route: VAULT_CANDIDATES_PATH,
			errorCode: null,
			count: null,
		});
	})();
}

/**
 * POST /api/vault/import：从知识库入队（B2）。
 *
 * 逐篇失败不连坐（与 /api/upload 的 rejected 语义一致）：响应恒为 200，
 * accepted/rejected 分区。「整批中止」属于 scanning 命中与 publish 预检，
 * 那条语义在 queue.ts 与 publish.ts 里，本路由不碰它。
 */
function handleVaultImportRoute(
	req: IncomingMessage,
	res: ServerResponse,
	wiring: AdminWiring,
): void {
	void (async () => {
		if (wiring.vault === null) {
			sendError(res, 501, apiError('E_STATE', new VaultNotConfiguredError().message));
			return;
		}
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
		const requests = extractImportRequests(parsed);
		if (requests === null) {
			sendError(res, 400, apiError('E_STATE', '请求体缺少合规的 requests 数组。'));
			return;
		}
		let outcome;
		try {
			outcome = await importCandidates(wiring.vault, requests);
		} catch (error) {
			if (error instanceof VaultInputError) {
				sendError(res, 400, apiError('E_STATE', error.message));
				return;
			}
			sendError(res, 500, apiError('E_CONVERT', '防线执行失败，详情见服务端审计日志（已脱敏）。'));
			return;
		}
		// 入队成功即推进队列（与上传通路同一动作）；推进失败不阻断响应，
		// 失败项已由状态机标 failed，快照可观测。
		wiring.pump();
		wiring.audit.record({
			operation: 'vault.import',
			outcome: 'success',
			route: VAULT_IMPORT_PATH,
			errorCode: null,
			count: outcome.accepted.length + outcome.rejected.length,
		});
		sendJson(res, 200, { accepted: outcome.accepted, rejected: outcome.rejected });
	})();
}

/** 从请求体取出 requests 数组（逐项只认 source/slug/type 三个键）。 */
function extractImportRequests(parsed: unknown): readonly VaultImportRequest[] | null {
	if (typeof parsed !== 'object' || parsed === null) {
		return null;
	}
	const requests = (parsed as { requests?: unknown }).requests;
	if (!Array.isArray(requests) || requests.length === 0) {
		return null;
	}
	const items: VaultImportRequest[] = [];
	for (const entry of requests) {
		if (typeof entry !== 'object' || entry === null) {
			return null;
		}
		const record = entry as { source?: unknown; slug?: unknown; type?: unknown };
		if (typeof record.source !== 'string' || typeof record.slug !== 'string') {
			return null;
		}
		items.push({
			source: record.source,
			slug: record.slug,
			...(record.type === 'note' ||
			record.type === 'case' ||
			record.type === 'life' ||
			record.type === 'resume'
				? { type: record.type }
				: {}),
		});
	}
	return items;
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
 * 「未实现」501——但那不是生产形态：`createAdminHandler` 恒组装完整 wiring。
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
			// —— B2：知识库导入两条路由（候选列表只读；入队走既有队列）——
			if (pathname === VAULT_CANDIDATES_PATH && method === 'GET') {
				handleVaultCandidatesRoute(res, wiring);
				return;
			}
			if (pathname === VAULT_IMPORT_PATH && method === 'POST') {
				handleVaultImportRoute(req, res, wiring);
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

	// —— 非 API：admin 前端静态资源（A17 补缺）——
	// 在此之前 `/` 与静态文件一律 404，导致 `npm run admin` 起来后浏览器
	// 只有一个 JSON 错误、没有界面可点。静态服务仍受上方环回闸保护
	// （handleRequest 第一道），此处只做文件解析与送达。
	serveStatic(req, res);
}

// ============================================================================
// 三、服务启动
// ============================================================================

/** 打印到终端的信息集合。抽成纯函数，便于测试断言「令牌只出现在这里」。
 *
 * `entryPath` 可选：admin 挂在某个子路径下时（dev 挂载场景，Astro dev server
 * 把它挂在 `/admin/`），把它拼到监听地址后，使横幅给出的就是**可直接打开的
 * 完整入口**。缺省为空 = 独立模式（`:4322` 根路径），横幅与历史完全一致。
 */
export function startupBanner(token: string, host: string, port: number, entryPath = ''): string[] {
	return [
		'──────────────────────────────────────────────',
		'admin 本地服务已启动（仅环回可达）',
		`  监听：http://${host}:${port}${entryPath}`,
		`  ${TOKEN_BANNER} ${token}`,
		'  该令牌仅在本次运行有效；不写入任何文件，也不进入日志。',
		'  浏览器打开上面的地址，把令牌粘贴进登录表单即可。',
		'──────────────────────────────────────────────',
	];
}

/**
 * `createAdminHandler` 的产物：一个可直接挂载的请求处理器。
 *
 * 形态是「函数 + 只读属性」而不是「返回对象再取 `.handler`」：调用方最常见的
 * 用法就是把它整个交出去——`http.createServer(createAdminHandler(opts))`、
 * `middlewares.use('/admin', createAdminHandler(opts))`，多一层解包只会让
 * 这些自然写法变啰嗦。而令牌（横幅要打印）与三道闸/队列/审计（测试与运维要
 * 观测）又必须在组装之后仍可读，故以只读属性挂在同一个函数上。
 */
export type AdminHandler = ((req: IncomingMessage, res: ServerResponse) => void) & {
	/** 本次运行的访问令牌（**只在此处与终端横幅出现**，不写文件、不进日志）。 */
	readonly token: string;
	/** 三道安全闸（同源 / CSRF / 限流）。 */
	readonly security: SecurityGate;
	/** 队列状态机（A07）。 */
	readonly queue: UploadQueue;
	/** 审计日志（A12）。 */
	readonly audit: AuditLog;
};

/**
 * `createAdminHandler` 的可注入选项。
 *
 * 就是 `AdminServerOptions` 去掉「监听地址与日志出口」三项——handler 自己不
 * 监听端口，也不需要打印横幅（那是启动方的事），其余装配参数完全一致。
 */
export interface AdminHandlerOptions extends Omit<AdminServerOptions, 'port' | 'host' | 'log'> {
	/**
	 * 期望来源（同源白名单），透传给 SecurityGate。
	 * 缺省 `:4322` 两项（shared/protocol.ts 的 ALLOWED_ORIGINS）——即独立模式
	 * 行为零变化；dev 挂载时由 astro.config.mjs 注入 `:4321` 两项。
	 */
	readonly expectedOrigins?: readonly string[];
}

/**
 * 组装 vault 导入依赖（B2）；`ADMIN_VAULT_ROOT` 缺省返回 null。
 *
 * 与 guard/security/wiring 一样只在 createAdminHandler 里组装一份，
 * 独立模式与 dev 挂载模式共用。env 可注入（测试与未来的多库场景），
 * 缺省读 process.env——**路径本身不进任何日志**。
 */
function buildVaultDeps(
	pipeline: PipelineDeps,
	incomingDir: string,
	queue: UploadQueue,
	env: Readonly<Record<string, string | undefined>> = process.env,
): VaultDeps | null {
	const vaultRoot = resolveVaultRoot(env);
	if (vaultRoot === null) {
		return null;
	}
	return { ...pipeline, vaultRoot, incomingDir, queue };
}

/**
 * 组装一个**可挂载**的 admin 请求处理器（admin 融入主程序的挂载点）。
 *
 * 设计依据：docs/admin融入主程序与数据填充方案.md 方案 A1。
 *
 * **这是唯一的组装处**：guard / security / wiring 的装配代码只此一份，
 * 独立模式（`startAdminServer`）与 dev 挂载模式（astro.config.mjs 的 Vite
 * middleware）共用它。两份装配代码一旦漂移，「哪个模式开了 CSRF」「哪个模式
 * 落错目录」这类问题就会在无人察觉时出现——而那正是本任务最需要避免的。
 *
 * 返回值直接转调既有 `handleRequest`（判序一字不改：环回 → 鉴权 → 安全闸 → 路由），
 * 因此 `.staging/incoming`、`data/audit` 等相对路径仍按进程 cwd 解析——
 * 两种模式的 cwd 都是仓库根（`npm run admin` 与 `astro dev` 均从仓库根启动）。
 *
 * options 不传时与独立模式完全一致：白名单 `:4322` 两项、目录取默认值。
 */
export function createAdminHandler(options: AdminHandlerOptions = {}): AdminHandler {
	const token = options.token ?? generateToken();
	const guard = new AuthGuard({
		token,
		...(options.now !== undefined ? { now: options.now } : {}),
	});
	const security = new SecurityGate({
		...(options.now !== undefined ? { now: options.now } : {}),
		...options.security,
		// 专用字段放在最后：调用方同时给两处时期望源以这里为准（更明确的那个赢）。
		...(options.expectedOrigins !== undefined ? { expectedOrigins: options.expectedOrigins } : {}),
	});

	// —— 组装 wiring（与 startAdminServer 同一份逻辑，不复制第二份）——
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
		// B2：vault 根来自环境变量 ADMIN_VAULT_ROOT（仅本机）。缺省时两条 vault
		// 路由返回「功能未配置」——不猜路径，写死的「看起来像主库」的默认值会让
		// 功能在错误的库上静默工作，那是私有内容意外泄露最可能的入口。
		vault: buildVaultDeps(pipeline, incomingDir, queue),
	};

	const handle = (req: IncomingMessage, res: ServerResponse): void => {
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
	};

	return Object.assign(handle, { token, security, queue, audit });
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
 * 创建并启动 admin 服务（**独立模式**，`:4322`）。
 *
 * 绑定地址**恒为环回**：默认 SERVER_HOST（127.0.0.1）。host 参数仅测试可覆盖，
 * 且调用方一旦传入非环回地址将被拒绝——避免有人用「可配置」把服务开上公网。
 *
 * 本函数只是 `createAdminHandler` 的薄封装：组装（guard/security/wiring）与
 * 请求处理都在那里，这里只负责「绑环回端口 + 崩溃恢复 + 打印横幅」。
 * admin 融入主程序后，同一个 handler 也被 astro.config.mjs 挂到 dev server 上
 * （docs/admin融入主程序与数据填充方案.md 方案 A1/A2）。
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
	const log = options.log ?? ((line: string) => process.stdout.write(`${line}\n`));

	// 组装只此一处（与 dev 挂载模式共用）；options 里多余的 port/host/log 被忽略。
	const admin = createAdminHandler(options);

	const server = createServer(admin);

	return new Promise<AdminServer>((resolvePromise, rejectPromise) => {
		server.once('error', rejectPromise);
		// 崩溃恢复：读 .staging/queue.json 重建队列（非终态回 pending），
		// 再监听端口——避免「端口已开但队列未恢复」的窗口。
		void admin.queue.restore().finally(() => {
			server.listen(port, host, () => {
				const addressInfo = server.address();
				const actualPort =
					typeof addressInfo === 'object' && addressInfo !== null ? addressInfo.port : port;
				for (const line of startupBanner(admin.token, host, actualPort)) log(line);
				resolvePromise({
					address: host,
					port: actualPort,
					token: admin.token,
					security: admin.security,
					queue: admin.queue,
					audit: admin.audit,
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
