/**
 * admin 端 API 协议契约（shared 层）——路由清单、请求/响应体、鉴权头与 URL 构造。
 *
 * 定位（docs/admin-架构设计.md §2.3、§2.4）：shared/ 只被 server/ 与 web/ 单向依赖，
 * 是两端唯一的契约来源；web 与 server **只通过 HTTP JSON 通信**（§2.4 铁律），
 * 本文件把「怎么通信」固定成类型，消除联产期的接口歧义。
 *
 * 只 import shared/types.ts，不 import server/、web/、src/ 任何模块。
 *
 * 设计依据：docs/admin-架构设计.md §4.2 上传队列、§4.3 进度反馈、§7 数据流。
 */

import {
	MAX_FILES_PER_REQUEST,
	type ApiError,
	type QueueState,
	type UploadTask,
	type VaultCandidate,
	type VaultImportRejection,
	type VaultImportRequest,
} from './types.ts';

// ============================================================================
// 一、路由常量与路由清单
// ============================================================================

/** HTTP 方法。admin 只有读（GET）与写（POST）两类，无 PUT/PATCH/DELETE。 */
export type HttpMethod = 'GET' | 'POST';

/**
 * API 路由路径常量。`:id` 是路径参数占位，必须用 buildRetryPath / buildCancelPath
 * 拼接并做 encodeURIComponent，**不得**手写字符串模板——手写会漏转义。
 */
export const API_ROUTES = {
	/** 上传文件（multipart/form-data，字段名 files，单次 ≤ MAX_FILES_PER_REQUEST）。 */
	upload: '/api/upload',
	/** 拉取队列快照（前端投影的唯一数据来源）。 */
	queue: '/api/queue',
	/** 重试指定队列项（仅 failed 可重试）。 */
	queueItemRetry: '/api/queue/:id/retry',
	/** 取消指定队列项（仅 ready 之前可取消）。 */
	queueItemCancel: '/api/queue/:id/cancel',
	/** 发布已 ready 的队列项，落盘 src/content/ + public/img/。 */
	publish: '/api/publish',
	/**
	 * 编辑器保存（A11）：前端提交 frontmatter 草稿，服务端用**同一份**规则
	 * 双校验后重新序列化 Markdown。保存≠发布——落盘 src/content/ 仍是
	 * published 阶段的职责（铁律 7：admin 不得成为绕过 deny-by-default 的通道）。
	 */
	editorSave: '/api/editor/save',
	/**
	 * 卡片预览（A11）：服务端渲染真实的 src/components/ContentCard.astro，
	 * 返回 HTML 片段。这是 web → src 唯一合法例外（§2.4）的执行点。
	 */
	preview: '/api/preview',
	/**
	 * 知识库公开候选列表（B2）：只返元数据（路径/标题/日期/判定原因），
	 * **不返正文**——列表阶段不读 vault 正文，私有内容连内存都不进。
	 */
	vaultCandidates: '/api/vault/candidates',
	/**
	 * 从知识库入队（B2）：勾选候选 → 服务端读正文 + frontmatter 归一
	 * （按 B1 promote.py 的映射表）→ 落 `.staging/incoming/` → 进既有六态队列。
	 * 入队≠发布：落盘 src/content/ 仍是 published 阶段的职责（铁律 7）。
	 */
	vaultImport: '/api/vault/import',
	/**
	 * 已发布内容列表（M1b）：D1 articles 的元数据投影（title/date/type/slug/
	 * collection/公开状态），**不返正文**——与 vault 候选同纪律。
	 */
	contentList: '/api/content',
	/**
	 * 远程编辑已发布文章（M1b）：四闸重跑（policy → scanner → convert → schema）
	 * 后单事务写 D1（articles + article_tags + revisions + audit）。
	 * 保存≠绕过：私有来源/敏感命中/未放行 wikilink 一律拒绝。
	 */
	contentUpdate: '/api/content/update',
	/**
	 * 知识库导入（远程侧）：**恒禁用**——vault 桥保留在本机环回模式
	 * （npm run admin 走 defense.py 子进程，Workers 无文件系统读不到 vault）。
	 * 登记它是为了让「远程调导入」得到明确的 400 而不是 404。
	 */
	contentImport: '/api/content/import',
} as const;

/** 一条路由的完整契约描述。 */
export interface ApiRouteDefinition {
	readonly method: HttpMethod;
	/** 路径模板，与 API_ROUTES 中的值一致。 */
	readonly path: string;
	/** 一句话说明，供 A13 使用文档直接引用。 */
	readonly summary: string;
	/** 是否需要登录令牌（Authorization: Bearer <token>）。 */
	readonly requiresAuth: boolean;
	/** 是否需要 CSRF token（X-CSRF-Token）。所有写操作都必须携带（§5 防护 1）。 */
	readonly requiresCsrf: boolean;
	/** 成功时的 HTTP 状态码。 */
	readonly successStatus: number;
}

/**
 * API 路由清单（9 条）。这是 admin 的全部对外接口，新增路由必须在此登记，
 * 否则 A06 的中间件链与 A13 的文档会漏掉它。
 */
export const API_ROUTE_TABLE: readonly ApiRouteDefinition[] = [
	{
		method: 'POST',
		path: API_ROUTES.upload,
		summary: '上传文件：净化文件名 → UUID 重命名 → 落 .staging/incoming/ → 入队 pending',
		requiresAuth: true,
		requiresCsrf: true,
		successStatus: 201,
	},
	{
		method: 'GET',
		path: API_ROUTES.queue,
		summary: '拉取队列快照（含每项的 stage/percent/error），前端只做投影',
		requiresAuth: true,
		requiresCsrf: false,
		successStatus: 200,
	},
	{
		method: 'POST',
		path: API_ROUTES.queueItemRetry,
		summary: '重试 failed 项，重置为 pending；非 failed 返回 E_STATE',
		requiresAuth: true,
		requiresCsrf: true,
		successStatus: 200,
	},
	{
		method: 'POST',
		path: API_ROUTES.queueItemCancel,
		summary: '取消 ready 之前的项并清理临时文件（零残留）；ready 之后返回 E_STATE',
		requiresAuth: true,
		requiresCsrf: true,
		successStatus: 200,
	},
	{
		method: 'POST',
		path: API_ROUTES.publish,
		summary: '发布已 ready 的项：落盘 src/content/<collection>/ 与 public/img/<slug>/',
		requiresAuth: true,
		requiresCsrf: true,
		successStatus: 200,
	},
	{
		method: 'POST',
		path: API_ROUTES.editorSave,
		summary: '编辑器保存：服务端双校验 frontmatter 草稿并重新序列化 Markdown（保存≠发布）',
		requiresAuth: true,
		requiresCsrf: true,
		successStatus: 200,
	},
	{
		method: 'POST',
		path: API_ROUTES.preview,
		summary: '卡片预览：服务端渲染真实 ContentCard.astro，返回 HTML 片段',
		requiresAuth: true,
		requiresCsrf: true,
		successStatus: 200,
	},
	{
		method: 'GET',
		path: API_ROUTES.vaultCandidates,
		summary: '知识库公开候选列表：只返放行判定的元数据，不返正文',
		requiresAuth: true,
		requiresCsrf: false,
		successStatus: 200,
	},
	{
		method: 'POST',
		path: API_ROUTES.vaultImport,
		summary: '从知识库入队：读正文 + frontmatter 归一 → 落 staging → 进既有六态队列',
		requiresAuth: true,
		requiresCsrf: true,
		successStatus: 200,
	},
	{
		method: 'GET',
		path: API_ROUTES.contentList,
		summary: '已发布内容列表：D1 articles 元数据投影，不返正文',
		requiresAuth: true,
		requiresCsrf: false,
		successStatus: 200,
	},
	{
		method: 'POST',
		path: API_ROUTES.contentUpdate,
		summary: '远程编辑已发布文章：四闸重跑后单事务写 D1（含 revisions 与审计）',
		requiresAuth: true,
		requiresCsrf: true,
		successStatus: 200,
	},
	{
		method: 'POST',
		path: API_ROUTES.contentImport,
		summary: '知识库导入（远程侧恒禁用：vault 桥仅本机环回模式可用）',
		requiresAuth: true,
		requiresCsrf: true,
		successStatus: 200,
	},
];

// ============================================================================
// 二、鉴权与安全头（§4.1、§5 防护 1）
// ============================================================================

/** 登录令牌请求头。值为 `Bearer <token>`，token 只来自服务启动时的终端打印（§4.1）。 */
export const AUTH_HEADER = 'Authorization';

/** 令牌方案前缀。 */
export const AUTH_SCHEME = 'Bearer';

/**
 * CSRF token 请求头。所有写操作（POST）必须携带；缺失/复用/过期 → 403（E_CSRF）。
 * token 一次性，登录成功后下发，前端存 sessionStorage（禁止 localStorage，§4.1）。
 */
export const CSRF_HEADER = 'X-CSRF-Token';

/**  multipart 上传的字段名（§7 数据流第 1 步）。 */
export const UPLOAD_FIELD_NAME = 'files';

/**
 * multipart 上传里可选的 draft 文本字段名（决策 1：上传时携带 manifest）。
 *
 * 该字段承载编辑器产出的 `ManifestDraft` JSON；服务端用 `validateDraft` 重新校验
 * 后才挂到队列项上（不信任前端构造）。与文件字段同为协议常量，前后端共用一处。
 */
export const UPLOAD_DRAFT_FIELD_NAME = 'draft';

/** 服务端基准源（§5 同源强校验）。Origin / Referer 必须是二者之一，否则 403。 */
export const ALLOWED_ORIGINS: readonly string[] = [
	'http://127.0.0.1:4322',
	'http://localhost:4322',
];

/** 服务监听地址与端口（§2.1 仅环回）。 */
export const SERVER_HOST = '127.0.0.1';
export const SERVER_PORT = 4322;

// ============================================================================
// 三、URL 构造
// ============================================================================

/** 拼 `POST /api/queue/:id/retry` 的实际路径。id 必须是服务端下发的队列项 id。 */
export function buildRetryPath(id: string): string {
	return `${API_ROUTES.queue}/${encodeURIComponent(id)}/retry`;
}

/** 拼 `POST /api/queue/:id/cancel` 的实际路径。id 必须是服务端下发的队列项 id。 */
export function buildCancelPath(id: string): string {
	return `${API_ROUTES.queue}/${encodeURIComponent(id)}/cancel`;
}

// ============================================================================
// 四、请求 / 响应体契约
// ============================================================================

/** `POST /api/upload` 的响应体（201）。 */
export interface UploadResponseBody {
	/** 已入队的项（stage 为 pending）。 */
	readonly accepted: readonly UploadTask[];
	/** 被拒绝的文件（请求级限制、文件名净化失败等），逐文件给出脱敏原因。 */
	readonly rejected: readonly UploadRejection[];
}

/** 单个被拒文件的原因。只含原名与脱敏错误，不含文件内容。 */
export interface UploadRejection {
	readonly originalName: string;
	readonly error: ApiError;
}

/** `GET /api/queue` 的响应体（200）。 */
export interface QueueResponseBody {
	readonly state: QueueState;
}

/** `POST /api/queue/:id/retry` 与 `POST /api/queue/:id/cancel` 的响应体（200）。 */
export interface QueueItemResponseBody {
	readonly task: UploadTask;
}

/** `POST /api/publish` 的请求体。 */
export interface PublishRequestBody {
	/** 待发布的队列项 id 列表；只接受 stage 为 ready 的项。 */
	readonly ids: readonly string[];
}

/** `POST /api/publish` 的响应体（200）。 */
export interface PublishResponseBody {
	/** 已成功落盘的队列项 id（stage 已转 published）。 */
	readonly published: readonly string[];
	/** 落盘失败的项，逐项给出脱敏原因。 */
	readonly failed: readonly PublishFailure[];
}

/** `GET /api/vault/candidates` 的响应体（200）。 */
export interface VaultCandidatesResponseBody {
	/** 放行候选（只含元数据）；顺序即服务端扫描顺序（按路径排序）。 */
	readonly candidates: readonly VaultCandidate[];
}

/** `POST /api/vault/import` 的请求体。 */
export interface VaultImportRequestBody {
	/** 待入队的候选（勾选行 + slug）；单次上限与上传一致（MAX_FILES_PER_REQUEST）。 */
	readonly items: readonly VaultImportRequest[];
}

/** `POST /api/vault/import` 的响应体（200）。 */
export interface VaultImportResponseBody {
	/** 已入队的队列项（正文 + 它引用的图片，stage 为 pending）。 */
	readonly accepted: readonly UploadTask[];
	/** 被拒的候选，逐条给出脱敏原因（放行判定失败、slug 非法、字段映射失败等）。 */
	readonly rejected: readonly VaultImportRejection[];
}

/** 单个发布失败项的原因。 */
export interface PublishFailure {
	readonly id: string;
	readonly error: ApiError;
}

/**
 * 统一错误响应体。所有 4xx/5xx 都用这个信封，前端只认 `error.code` 与 `error.category`
 * 做分类展示，`error.message` 仅供人眼排查（§4.5）。
 */
export interface ErrorResponseBody {
	readonly error: ApiError;
}

// ============================================================================
// 五、进度通道（§4.3）
// ============================================================================

/**
 * 进度事件在本协议中的承载方式：`GET /api/queue` 的响应体里每项自带
 * `stage` / `percent`，前端按需轮询即可得到等效于 ProgressEvent 的信息。
 *
 * 开放问题 Q2（轮询 vs SSE/WebSocket）由 A10 决定；若后续改用推送，
 * 只新增一个通道常量与一种响应体类型，**不改动** UploadTask / QueueState 的字段，
 * 以保证本文件的契约稳定性。
 */
export const PROGRESS_SOURCE = 'queue-snapshot' as const;

/** 上传请求的文件数上限，供前端在选择文件时预校验（避免整包被拒）。 */
export const UPLOAD_MAX_FILES = MAX_FILES_PER_REQUEST;
