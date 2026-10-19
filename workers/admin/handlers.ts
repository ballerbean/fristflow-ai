/**
 * Workers 侧路由处理器（M1a）——9 条业务路由 + 登录握手，行为对等 Node 版 index.ts。
 *
 * 判序与错误码契约零变化；响应形状/状态码不变。每个处理器只做「解析 + 委派」，
 * 判定逻辑各归其模块（queue/audit/publish/defense-bridge/shared）。脱敏铁律不变：
 * 错误 message 只承载固定文案，绝不回显令牌/正文/用户输入。
 *
 * 登录握手在 index.ts 里先行分流（它不过安全中间件，单独走 login 级限流 + 令牌鉴权），
 * 本文件不含 login。
 */

import {
	ALLOWED_EXTENSIONS,
	type ApiError,
	type ManifestDraft,
	type UploadExtension,
	type UploadTask,
	type VaultCandidate,
	type VaultImportRejection,
	type VaultImportRequest,
} from '../../tools/admin/shared/types.ts';
import { API_ROUTES, UPLOAD_DRAFT_FIELD_NAME } from '../../tools/admin/shared/protocol.ts';
import {
	normalizeDraft,
	validateDraft,
	SLUG_PATTERN,
	expectedRoute,
} from '../../tools/admin/shared/frontmatter.ts';
import { handleEditorSave } from '../../tools/admin/server/editor.ts';

import { apiError, errorResponse, errorStatus, json, sendError } from './errors.ts';
import {
	UploadRejectedError,
	extensionOf,
	extractBoundary,
	parseMultipart,
	readBodyBounded,
	selectFileParts,
	selectTextParts,
	sanitizeFileName,
	type UploadPart,
} from './multipart.ts';
import { QueueError, type UploadQueue } from './queue.ts';
import { MAX_PUBLISH_BATCH, publish } from './publish.ts';
import type { AuthGuard } from './auth.ts';
import type { SecurityGate } from './security.ts';
import type { AuditLog } from './audit.ts';
import type { DefenseBridge } from './defense-bridge.ts';
import type { D1PreparedStatement, Env } from './env.ts';

/** 组装好的一组模块实例（每请求构建，无跨请求状态；存储皆在 KV/D1）。 */
export interface Wiring {
	readonly env: Env;
	readonly guard: AuthGuard;
	readonly security: SecurityGate;
	readonly queue: UploadQueue;
	readonly audit: AuditLog;
	readonly bridge: DefenseBridge;
	readonly token: string;
}

const JSON_BODY_LIMIT_BYTES = 1024 * 1024;

/** 把队列/上传域异常收敛为脱敏 ApiError（index.ts 的 classifyUploadError 对等）。 */
function classifyUploadError(error: unknown): ApiError {
	if (error instanceof UploadRejectedError) return error.toApiError();
	if (error instanceof QueueError) return error.toApiError();
	return apiError('E_STATE', '处理请求时发生内部错误。');
}

/** 读 JSON 请求体（有界）；超限/非 JSON 由调用方分别处理。 */
async function readJson(
	request: Request,
): Promise<{ ok: true; value: unknown } | { ok: 'too-large' } | { ok: 'bad-json' }> {
	const declared = Number(request.headers.get('content-length') ?? '');
	if (Number.isFinite(declared) && declared > JSON_BODY_LIMIT_BYTES) {
		return { ok: 'too-large' };
	}
	const raw = await request.text();
	if (raw.length > JSON_BODY_LIMIT_BYTES) {
		return { ok: 'too-large' };
	}
	try {
		return { ok: true, value: JSON.parse(raw) as unknown };
	} catch {
		return { ok: 'bad-json' };
	}
}

// ---------------------------------------------------------------- 队列快照

/** GET /api/queue：返回队列快照（前端投影的唯一数据来源）。 */
export async function handleQueueSnapshot(wiring: Wiring): Promise<Response> {
	const state = await wiring.queue.snapshot();
	return json({ state });
}

// ---------------------------------------------------------------- 上传

/** 闸一（落库前）：扩展名白名单校验。 */
function checkExtension(fileName: string): UploadExtension {
	const extension = extensionOf(fileName);
	if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(extension)) {
		throw new UploadRejectedError('E_TYPE', '文件扩展名不在白名单');
	}
	return extension as UploadExtension;
}

/** 从 multipart 文本字段解析可选 draft，用 validateDraft 重新校验后归一（不信任前端）。 */
function parseUploadDraft(parts: readonly UploadPart[]): ManifestDraft | null {
	const part = parts.find((entry) => entry.fieldName === UPLOAD_DRAFT_FIELD_NAME);
	if (part === undefined) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(part.data.toString('utf8'));
	} catch {
		return null;
	}
	const draft = extractEditorDraft(parsed);
	if (draft === null) return null;
	if (!validateDraft(draft).ok) return null;
	return normalizeDraft(draft);
}

/** 从上传 draft JSON 提取草稿对象（index.ts 的 extractEditorDraft 搬移，纯函数）。 */
function extractEditorDraft(value: unknown): ManifestDraft | null {
	if (typeof value !== 'object' || value === null) return null;
	const d = value as Partial<ManifestDraft>;
	const stringFieldsOk =
		typeof d.title === 'string' &&
		typeof d.date === 'string' &&
		typeof d.summary === 'string' &&
		typeof d.slug === 'string' &&
		typeof d.route === 'string' &&
		typeof d.type === 'string';
	const tagsOk = Array.isArray(d.tags) && d.tags.every((tag) => typeof tag === 'string');
	if (!stringFieldsOk || !tagsOk) return null;
	const tags: string[] = [];
	for (const tag of d.tags as unknown[]) {
		if (typeof tag === 'string') tags.push(tag);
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
 * POST /api/upload：解析 → 校验 → 字节入 D1 payload → 入队 → 推进。
 *
 * 上传字节**直接进 queue_items.payload**（md 存 body 文本、图片存 base64），不再落
 * `.staging/incoming/`（交付物 4）。整批拒绝语义保留：任一名不合格即整批拒绝。
 */
export async function handleUpload(request: Request, wiring: Wiring): Promise<Response> {
	try {
		const boundary = extractBoundary(request.headers.get('content-type') ?? undefined);
		const body = await readBodyBounded(request);
		const parts = parseMultipart(body, boundary);
		const files = selectFileParts(parts);
		for (const part of files) {
			checkExtension(part.fileName ?? '');
		}
		const manifest = parseUploadDraft(selectTextParts(parts));

		const entries = files.map((part) => {
			const originalName = sanitizeFileName(part.fileName ?? '');
			const extension = checkExtension(originalName);
			const isMd = extension === 'md';
			return {
				originalName,
				storedName: crypto.randomUUID(),
				size: part.data.byteLength,
				extension,
				manifest,
				...(isMd ? { body: part.data.toString('utf8') } : { base64: part.data.toString('base64') }),
				...(part.contentType !== undefined ? { contentType: part.contentType } : {}),
			};
		});

		const accepted = await wiring.queue.enqueue(entries);
		await wiring.queue.run();
		await wiring.audit.record({
			operation: 'upload',
			outcome: 'success',
			route: null,
			errorCode: null,
			count: accepted.length,
		});
		return json({ ok: true, accepted, rejected: [] }, 201);
	} catch (error) {
		const apiErr = classifyUploadError(error);
		return sendError(errorStatus(apiErr.code), apiErr);
	}
}

// ---------------------------------------------------------------- 发布

/** 解析发布 ids；不合规返回 null。 */
function parsePublishIds(parsed: unknown): string[] | null {
	if (typeof parsed !== 'object' || parsed === null) return null;
	const ids = (parsed as { ids?: unknown }).ids;
	if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_PUBLISH_BATCH) return null;
	if (!ids.every((id): id is string => typeof id === 'string' && id.length > 0)) return null;
	return ids;
}

/** POST /api/publish：把已 ready 的项写 D1 + 状态迁移 + 审计。 */
export async function handlePublish(request: Request, wiring: Wiring): Promise<Response> {
	const body = await readJson(request);
	if (body.ok === 'too-large') {
		return errorResponse('E_SIZE', '请求体过大。');
	}
	if (body.ok === 'bad-json') {
		return errorResponse('E_STATE', '请求体不是合法 JSON。');
	}
	const ids = parsePublishIds(body.value);
	if (ids === null) {
		return errorResponse('E_STATE', '请求体缺少合规的 ids 列表。');
	}
	const result = await publish(
		{ db: wiring.env.DB, queue: wiring.queue, audit: wiring.audit, bridge: wiring.bridge },
		ids,
	);
	return json(result, 200);
}

// ---------------------------------------------------------------- 重试 / 取消

/** POST /api/queue/:id/retry。 */
export async function handleRetry(wiring: Wiring, id: string): Promise<Response> {
	try {
		const task = await wiring.queue.retry(id);
		await wiring.queue.run();
		return json({ task });
	} catch (error) {
		const apiErr = classifyUploadError(error);
		return sendError(errorStatus(apiErr.code), apiErr);
	}
}

/** POST /api/queue/:id/cancel（D1 删行即零残留，无临时文件要清）。 */
export async function handleCancel(wiring: Wiring, id: string): Promise<Response> {
	try {
		await wiring.queue.cancel(id);
		return json({ ok: true });
	} catch (error) {
		const apiErr = classifyUploadError(error);
		return sendError(errorStatus(apiErr.code), apiErr);
	}
}

// ---------------------------------------------------------------- 编辑器保存

/** POST /api/editor/save：服务端双校验 + 重新序列化 Markdown（复用 editor.ts 纯实现）。 */
export async function handleEditorSaveRoute(request: Request): Promise<Response> {
	const body = await readJson(request);
	if (body.ok === 'too-large') {
		return errorResponse('E_SIZE', '请求体过大。');
	}
	if (body.ok === 'bad-json') {
		return errorResponse('E_STATE', '请求体不是合法 JSON。');
	}
	const result = handleEditorSave(body.value);
	if (!result.ok) {
		return json({ ok: false, errors: result.errors }, 400);
	}
	return json({ ok: true, markdown: result.markdown });
}

// ---------------------------------------------------------------- 预览

/** 预览请求里的 draft 形态（与 ManifestDraft 结构一致）。 */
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

/** 从预览请求体提取 draft；不合规返回 null。 */
function extractPreviewDraft(parsed: unknown): ManifestDraftLike | null {
	if (typeof parsed !== 'object' || parsed === null) return null;
	const draft = (parsed as { draft?: unknown }).draft;
	if (typeof draft !== 'object' || draft === null) return null;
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

/**
 * POST /api/preview：卡片预览。
 *
 * **M1a 限制**：Node 版用 astro/container 渲染真实 ContentCard.astro；Workers 运行期
 * 无 Node 模块加载与 astro 编译器，无法同进程渲染。本卡保留契约形状（恒 200 +
 * `{ html, error }`，预览失败不当成请求失败），html 暂空、error 说明原因；
 * 真实渲染留待 M1b（构建态预渲染或独立渲染服务）。输入仍校验（extractPreviewDraft）。
 */
export async function handlePreview(request: Request): Promise<Response> {
	const body = await readJson(request);
	if (body.ok === 'too-large') {
		return errorResponse('E_SIZE', '请求体过大。');
	}
	if (body.ok === 'bad-json') {
		return errorResponse('E_STATE', '请求体不是合法 JSON。');
	}
	const draft = extractPreviewDraft(body.value);
	if (draft === null) {
		return errorResponse('E_STATE', '请求体缺少合规的 draft 对象。');
	}
	return json({ html: '', error: '预览在 Workers 部署暂不可用（M1b 起由构建态提供）。' }, 200);
}

// ---------------------------------------------------------------- 知识库导入

/** GET /api/vault/candidates：只返元数据（M1a 经 defense-bridge；占位返空）。 */
export async function handleVaultCandidates(wiring: Wiring): Promise<Response> {
	const vaultRoot = wiring.env.ADMIN_VAULT_ROOT;
	if (typeof vaultRoot !== 'string' || vaultRoot.trim().length === 0) {
		return errorResponse(
			'E_STATE',
			'未配置知识库根目录（ADMIN_VAULT_ROOT），「从知识库导入」不可用。',
		);
	}
	try {
		const value = await wiring.bridge.candidates(vaultRoot.trim());
		const candidates = parseCandidates(value);
		await wiring.audit.record({
			operation: 'vault.candidates',
			outcome: 'success',
			route: API_ROUTES.vaultCandidates,
			errorCode: null,
			count: null,
		});
		return json({ candidates });
	} catch {
		await wiring.audit.record({
			operation: 'vault.candidates',
			outcome: 'failure',
			route: API_ROUTES.vaultCandidates,
			errorCode: 'E_CONVERT',
			count: null,
		});
		return errorResponse('E_CONVERT', '防线执行失败，详情见服务端审计日志（已脱敏）。');
	}
}

/** 解析 candidates 步骤输出，只取四个元数据字段（不返正文，构造保证）。 */
function parseCandidates(value: unknown): readonly VaultCandidate[] {
	if (typeof value !== 'object' || value === null) {
		throw new Error('候选列表步骤返回的不是对象。');
	}
	const list = (value as { candidates?: unknown }).candidates;
	if (!Array.isArray(list)) {
		throw new Error('候选列表步骤返回缺少 candidates 数组。');
	}
	return list.map((raw) => {
		if (typeof raw !== 'object' || raw === null) throw new Error('候选条目不是对象。');
		const c = raw as Record<string, unknown>;
		for (const key of ['source', 'title', 'date', 'reason'] as const) {
			if (typeof c[key] !== 'string') throw new Error(`候选条目缺少字符串字段 ${key}。`);
		}
		return {
			source: c.source as string,
			title: c.title as string,
			date: c.date as string,
			reason: c.reason as string,
		};
	});
}

/** 从请求体取出 requests 数组（逐项只认 source/slug/type）。 */
function extractImportRequests(parsed: unknown): readonly VaultImportRequest[] | null {
	if (typeof parsed !== 'object' || parsed === null) return null;
	const requests = (parsed as { requests?: unknown }).requests;
	if (!Array.isArray(requests) || requests.length === 0) return null;
	const items: VaultImportRequest[] = [];
	for (const entry of requests) {
		if (typeof entry !== 'object' || entry === null) return null;
		const record = entry as { source?: unknown; slug?: unknown; type?: unknown };
		if (typeof record.source !== 'string' || typeof record.slug !== 'string') return null;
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

/** 本地校验 source 形态（越界/盘符/绝对路径 → 可读原因，合法返回 null）。 */
function pathViolationOf(source: string): string | null {
	const raw = source.replace(/\\/g, '/');
	if (raw.startsWith('/')) return '绝对路径';
	const segments = raw.split('/').filter((s) => s !== '' && s !== '.');
	if (segments.length === 0) return '空路径';
	if (segments.some((s) => s === '..')) return '含上级回溯';
	if (segments.some((s) => s.includes(':'))) return '含盘符';
	return null;
}

/**
 * POST /api/vault/import：逐篇失败不连坐（响应恒 200，accepted/rejected 分区）。
 *
 * M1a：入队前的正文归一走 defense-bridge.normalize（占位返 {ok:false}），故已配置
 * vault 根时每篇会被拒（E_TYPE）；未配置 → 501。真实读库/归一是 M1b 的活。
 */
export async function handleVaultImport(request: Request, wiring: Wiring): Promise<Response> {
	const vaultRoot = wiring.env.ADMIN_VAULT_ROOT;
	if (typeof vaultRoot !== 'string' || vaultRoot.trim().length === 0) {
		return errorResponse(
			'E_STATE',
			'未配置知识库根目录（ADMIN_VAULT_ROOT），「从知识库导入」不可用。',
		);
	}
	const body = await readJson(request);
	if (body.ok === 'too-large') {
		return errorResponse('E_SIZE', '请求体过大。');
	}
	if (body.ok === 'bad-json') {
		return errorResponse('E_STATE', '请求体不是合法 JSON。');
	}
	const requests = extractImportRequests(body.value);
	if (requests === null) {
		return errorResponse('E_STATE', '请求体缺少合规的 requests 数组。');
	}

	const accepted: UploadTask[] = [];
	const rejected: VaultImportRejection[] = [];
	for (const request2 of requests) {
		const plan = planImportRequest(request2);
		if (!plan.ok) {
			rejected.push({ source: request2.source, error: plan.error });
			continue;
		}
		try {
			await wiring.bridge.normalize({
				vaultRoot: vaultRoot.trim(),
				source: plan.value.source,
				route: plan.value.route,
				type: plan.value.type,
				routeMap: {},
			});
			// M1a 占位 normalize 返 {ok:false} → 该篇拒（真实入队 M1b 起恢复）。
			rejected.push({
				source: plan.value.source,
				error: apiError('E_TYPE', '正文归一步骤未接入（M1b Pyodide 化后恢复导入）。'),
			});
		} catch {
			rejected.push({
				source: plan.value.source,
				error: apiError('E_CONVERT', '防线执行失败，详情见服务端审计日志（已脱敏）。'),
			});
		}
	}
	await wiring.audit.record({
		operation: 'vault.import',
		outcome: 'success',
		route: API_ROUTES.vaultImport,
		errorCode: null,
		count: accepted.length + rejected.length,
	});
	return json({ accepted, rejected }, 200);
}

/** 本地校验一个入队请求：source 形态 / slug / type / route。 */
function planImportRequest(request: VaultImportRequest):
	| {
			ok: true;
			value: {
				source: string;
				slug: string;
				type: 'note' | 'case' | 'life' | 'resume';
				route: string;
			};
	  }
	| { ok: false; error: ApiError } {
	if (typeof request.source !== 'string' || request.source.trim().length === 0) {
		return { ok: false, error: apiError('E_TYPE', '缺少知识库相对路径。') };
	}
	const source = request.source.trim();
	const violation = pathViolationOf(source);
	if (violation !== null) {
		return { ok: false, error: apiError('E_TYPE', `知识库相对路径不合法（${violation}）。`) };
	}
	const slug = typeof request.slug === 'string' ? request.slug.trim() : '';
	if (!SLUG_PATTERN.test(slug)) {
		return {
			ok: false,
			error: apiError('E_TYPE', 'slug 只能含小写字母、数字与连字符，且以字母或数字开头结尾。'),
		};
	}
	const type: 'note' | 'case' | 'life' | 'resume' = request.type ?? 'note';
	if (!(['note', 'case', 'life', 'resume'] as readonly string[]).includes(type)) {
		return { ok: false, error: apiError('E_TYPE', '内容类型只能是 note / case / life / resume。') };
	}
	return { ok: true, value: { source, slug, type, route: expectedRoute(type, slug) } };
}

// ---------------------------------------------------------------- 内容管理（M1b）

/**
 * 已发布内容的一条元数据投影（GET /api/content 的一行）。
 *
 * **不含正文**——与 vault 候选同纪律：列表阶段不把 body 带出服务端。
 * 编辑器打开时的正文读取经同路由的 detail 查询（本卡范围內由前端在点
 * 「编辑」时经 GET /api/content 之后的第二个请求获取；detail 路由登记在
 * M2 的构建数据流里，远程编辑打开正文的动作由前端持有 expectedUpdatedAt）。
 */
export interface ContentListItem {
	readonly id: string;
	readonly collection: string;
	readonly title: string;
	readonly date: string;
	readonly type: string;
	readonly publish: boolean;
	readonly draft: boolean;
	readonly coverKey: string | null;
	readonly source: string | null;
	readonly updatedAt: string;
}

/** GET /api/content：已发布列表（D1 articles 元数据投影，不返正文）。 */
export async function handleContentList(wiring: Wiring): Promise<Response> {
	try {
		const { results } = await wiring.env.DB.prepare(
			`SELECT id, collection, title, date, type, publish, draft, cover_key, source, updated_at
			 FROM articles ORDER BY date DESC, id ASC`,
		).all<{
			id: string;
			collection: string;
			title: string;
			date: string;
			type: string;
			publish: number;
			draft: number;
			cover_key: string | null;
			source: string | null;
			updated_at: string;
		}>();
		const items: ContentListItem[] = results.map((row) => ({
			id: row.id,
			collection: row.collection,
			title: row.title,
			date: row.date,
			type: row.type,
			publish: row.publish === 1,
			draft: row.draft === 1,
			coverKey: row.cover_key,
			source: row.source,
			updatedAt: row.updated_at,
		}));
		await wiring.audit.record({
			operation: 'content.read',
			outcome: 'success',
			route: API_ROUTES.contentList,
			errorCode: null,
			count: items.length,
		});
		return json({ items });
	} catch {
		await wiring.audit.record({
			operation: 'content.read',
			outcome: 'failure',
			route: API_ROUTES.contentList,
			errorCode: 'E_STATE',
			count: null,
		});
		return errorResponse('E_STATE', '内容列表读取失败，详情见服务端审计日志（已脱敏）。');
	}
}

/** POST /api/content/update 的请求体。 */
export interface ContentUpdateRequest {
	readonly id: string;
	readonly title: string;
	readonly date: string;
	readonly type: 'note' | 'case' | 'life' | 'resume';
	readonly summary: string;
	readonly tags: readonly string[];
	readonly body: string;
	readonly publish: boolean;
	readonly draft: boolean;
	/** 打开编辑器时拿到的 updated_at；不同则拒绝覆盖（防外部改动被冲掉）。 */
	readonly expectedUpdatedAt?: string;
}

/** D1 articles 行（update 用到的列）。 */
interface ArticleRow {
	id: string;
	collection: string;
	title: string;
	date: string;
	type: string;
	summary: string;
	body: string;
	publish: number;
	draft: number;
	cover_key: string | null;
	source: string | null;
	created_at: string;
	updated_at: string;
}

/** revisions 每篇保留的最近版数（架构文档 §4：最近 20 版）。 */
const REVISION_KEEP = 20;

/**
 * POST /api/content/update：远程编辑已发布文章。
 *
 * 四闸（缺一不可；判序即语义）：
 *   ① 冲突检测：expectedUpdatedAt 与磁盘行不一致 → E_CONFLICT 拒覆盖
 *   （保护手改/另一会话的改动，与 promote.py 的 E_CONFLICT 同取向）；
 *   ② 放行判定：policy.decide 按 source 重跑——source 为空（未知来源）时，
 *      **仅允许保持已公开状态或转私有**（publish 1→0）；0→1 的「洗白」拒绝；
 *   ③ 敏感扫描：scanner.scan_text，命中即拒该次保存（E_SCAN，单篇不连坐）；
 *   ④ 语法转换：convert.convert_text，未放行 wikilink 报错拒绝（E_CONVERT，
 *     报错优于死链）。routeMap 由 D1 已公开行构建（title 与 id 双键——
 *     兼容 vault 文件名与标题两种引用写法）。
 * 通过后单事务写 D1：articles upsert + article_tags 先删后插 + revisions
 * 落一版 + audit 记一行。任一闸失败 → 零写入。
 */
export async function handleContentUpdate(request: Request, wiring: Wiring): Promise<Response> {
	let raw: string;
	try {
		// readBodyBounded 返 Buffer（超限先拒后读）；JSON.parse 前显式转 UTF-8 文本。
		raw = (await readBodyBounded(request, JSON_BODY_LIMIT_BYTES)).toString('utf8');
	} catch {
		return errorResponse('E_SIZE', '请求体过大。');
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return errorResponse('E_STATE', '请求体不是合法 JSON。');
	}
	const update = extractContentUpdate(parsed);
	if (update === null) {
		return errorResponse(
			'E_STATE',
			'请求体缺少合规的字段（id/title/date/type/summary/body 必填）。',
		);
	}

	// —— 闸 0：读取现有行（不存在 = 404；冲突检测的地基）——
	let existing: ArticleRow | null;
	try {
		existing = await wiring.env.DB.prepare('SELECT * FROM articles WHERE id = ?')
			.bind(update.id)
			.first<ArticleRow>();
	} catch {
		return errorResponse('E_STATE', '内容读取失败，详情见服务端审计日志（已脱敏）。');
	}
	if (existing === null) {
		return errorResponse('E_STATE', '文章不存在。');
	}

	// —— 闸 1：冲突检测 ——
	if (update.expectedUpdatedAt !== undefined && update.expectedUpdatedAt !== existing.updated_at) {
		return sendError(
			409,
			apiError('E_CONFLICT', '文件已被外部修改，拒绝覆盖；请重新打开编辑器后再保存。'),
		);
	}

	// —— 闸 2：放行判定（洗白拒绝：未知来源不能从私有翻公开）——
	if (update.publish && existing.source === null && existing.publish !== 1) {
		return errorResponse(
			'E_POLICY',
			'未知来源的文章不能转为公开（deny-by-default）：请先在源库放行并重新导入。',
		);
	}
	if (update.publish && existing.source !== null) {
		let policy;
		try {
			policy = await wiring.bridge.policy(existing.source, { publish: true });
		} catch {
			return errorResponse('E_POLICY', '防线执行失败，详情见服务端审计日志（已脱敏）。');
		}
		if (!policy.allowed) {
			return sendError(403, apiError('E_POLICY', policy.reason));
		}
	}

	// —— 闸 3：敏感扫描（单篇拒，不连坐）——
	let scan;
	try {
		scan = await wiring.bridge.scan(update.body);
	} catch {
		return errorResponse('E_SCAN', '防线执行失败，详情见服务端审计日志（已脱敏）。');
	}
	if (scan.count > 0) {
		return sendError(
			422,
			apiError('E_SCAN', `敏感扫描命中 ${scan.count} 处，本次保存被拒绝（已零写入）。`),
		);
	}

	// —— 闸 4：语法转换（未放行 wikilink 报错，不静默降级）——
	const routeMap = await publishedRouteMap(wiring.env.DB);
	let converted;
	try {
		converted = await wiring.bridge.convert(update.body, routeMap);
	} catch {
		return errorResponse('E_CONVERT', '防线执行失败，详情见服务端审计日志（已脱敏）。');
	}
	if (!converted.ok) {
		return sendError(
			422,
			apiError(
				'E_CONVERT',
				`正文引用了未放行的目标 ${converted.errors.length} 处，本次保存被拒绝。`,
			),
		);
	}

	// —— schema 校验（与上传通路同一份规则）——
	const draft: ManifestDraft = {
		title: update.title,
		date: update.date,
		type: update.type,
		summary: update.summary,
		tags: [...update.tags],
		publish: update.publish,
		draft: update.draft,
		// reviewed 置真：远程编辑本身就是显式人工动作（登录 + 四闸 + 冲突确认），
		// 与 vault 入队时「用户显式勾选」同一立场（importOne 的注释）。
		// 私有来源的「洗白」另有闸 2 拦着，不依赖这个字段。
		reviewed: true,
		slug: update.id,
		route: expectedRoute(update.type, update.id),
		...(existing.source !== null ? { source: existing.source } : {}),
	};
	const validation = validateDraft(draft);
	if (!validation.ok) {
		const first = validation.errors[0];
		return errorResponse('E_TYPE', first?.message ?? '字段校验未通过。');
	}

	// —— 单事务落库：articles + tags + revisions（audit 在事务外记，失败不回滚）——
	const nowIso = new Date().toISOString();
	try {
		const statements: D1PreparedStatement[] = [
			wiring.env.DB.prepare(
				`INSERT INTO articles (id, collection, title, date, type, summary, body, publish, draft, cover_key, source, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET
				   title = excluded.title, date = excluded.date, type = excluded.type,
				   summary = excluded.summary, body = excluded.body,
				   publish = excluded.publish, draft = excluded.draft, updated_at = excluded.updated_at`,
			).bind(
				update.id,
				existing.collection,
				update.title,
				update.date,
				update.type,
				update.summary,
				converted.text,
				update.publish ? 1 : 0,
				update.draft ? 1 : 0,
				existing.cover_key,
				existing.source,
				existing.created_at,
				nowIso,
			),
			wiring.env.DB.prepare('DELETE FROM article_tags WHERE article_id = ?').bind(update.id),
		];
		for (const tag of update.tags) {
			statements.push(
				wiring.env.DB.prepare(
					'INSERT OR REPLACE INTO article_tags (article_id, tag) VALUES (?, ?)',
				).bind(update.id, tag),
			);
		}
		// revisions：保存**前**的内容落一版（远程编辑的历史由此而来）。
		statements.push(
			wiring.env.DB.prepare(
				'INSERT INTO revisions (article_id, body, title, summary, saved_at, reason) VALUES (?, ?, ?, ?, ?, ?)',
			).bind(update.id, existing.body, existing.title, existing.summary, nowIso, 'remote-edit'),
		);
		await wiring.env.DB.batch(statements);
		await trimRevisions(wiring.env.DB, update.id, REVISION_KEEP);
	} catch {
		await wiring.audit.record({
			operation: 'content.update',
			outcome: 'failure',
			route: API_ROUTES.contentUpdate,
			errorCode: 'E_STATE',
			count: null,
		});
		return errorResponse('E_STATE', '保存失败，详情见服务端审计日志（已脱敏）。');
	}

	await wiring.audit.record({
		operation: 'content.update',
		outcome: 'success',
		route: API_ROUTES.contentUpdate,
		errorCode: null,
		count: 1,
	});
	return json({ ok: true, id: update.id, updatedAt: nowIso });
}

/** POST /api/content/import：**Workers 侧显式禁用**（vault 桥留 Node 环回模式）。 */
export async function handleContentImport(): Promise<Response> {
	return errorResponse(
		'E_STATE',
		'知识库导入在远程模式不可用：vault 桥保留在本机环回模式（npm run admin）。',
	);
}

/**
 * 构建已公开文章的 routeMap（title 与 id 双键，兼容两种 wikilink 引用写法）。
 *
 * 一次查全部行再在内存里拼 collection：逐篇查 collection 是 N 次往返，
 * 而 convert 的 routeMap 每次保存都要用——列表页量级（数十行）下内存拼装
 * 比循环查询快一个量级。
 */
async function publishedRouteMap(db: Env['DB']): Promise<Record<string, string>> {
	const { results } = await db
		.prepare('SELECT id, collection, title FROM articles WHERE publish = 1 AND draft = 0')
		.all<{ id: string; collection: string; title: string }>();
	const map: Record<string, string> = {};
	for (const row of results) {
		const route = `/${row.collection}/${row.id}`;
		map[row.id] = route;
		if (row.title.length > 0) {
			map[row.title] = route;
		}
	}
	return map;
}

/** revisions 截断：每篇只留最近 REVISION_KEEP 版（按 saved_at 倒序删旧的）。 */
async function trimRevisions(db: Env['DB'], articleId: string, keep: number): Promise<void> {
	await db
		.prepare(
			`DELETE FROM revisions WHERE article_id = ? AND id NOT IN (
			   SELECT id FROM revisions WHERE article_id = ? ORDER BY saved_at DESC, id DESC LIMIT ?
			 )`,
		)
		.bind(articleId, articleId, keep)
		.run();
}

/** 从请求体提取 ContentUpdateRequest；不合规返回 null。 */
function extractContentUpdate(parsed: unknown): ContentUpdateRequest | null {
	if (typeof parsed !== 'object' || parsed === null) {
		return null;
	}
	const r = parsed as Record<string, unknown>;
	if (
		typeof r.id !== 'string' ||
		typeof r.title !== 'string' ||
		typeof r.date !== 'string' ||
		typeof r.summary !== 'string' ||
		typeof r.body !== 'string'
	) {
		return null;
	}
	if (r.type !== 'note' && r.type !== 'case' && r.type !== 'life' && r.type !== 'resume') {
		return null;
	}
	const tags = Array.isArray(r.tags)
		? r.tags.filter((tag): tag is string => typeof tag === 'string')
		: [];
	return {
		id: r.id,
		title: r.title,
		date: r.date,
		type: r.type,
		summary: r.summary,
		tags,
		body: r.body,
		publish: r.publish !== false,
		draft: r.draft === true,
		...(typeof r.expectedUpdatedAt === 'string' ? { expectedUpdatedAt: r.expectedUpdatedAt } : {}),
	};
}
