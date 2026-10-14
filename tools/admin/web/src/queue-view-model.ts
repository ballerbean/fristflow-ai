/**
 * 队列行投影（A10 交付物 1 的核心层）：`UploadTask` → 展示行模型。
 *
 * 定位：与 progress-view.ts 同层——**格式无关的纯函数**，不碰 DOM、不 import
 * 视图或服务端模块，只 import shared/types.ts 的契约常量。因此它可以被
 * node:test 表驱动穷举（每个 Stage 的按钮置灰组合、每个 ErrorCode 的脱敏映射），
 * 也可以被 QueueView 的 DOM 外壳直接消费。
 *
 * 本文件承载 A10 最关键的**安全决策**：
 *
 * **失败原因只渲染 `code` + `category`，`message` 一律不渲染。**
 * A02 契约里 `ApiError.message` 虽是「脱敏文本」，但前端硬约束是「绝不显示
 * 敏感原文」。最稳的做法不是信任服务端已脱敏（服务端脱敏一旦有 bug，敏感原文
 * 就直接上屏且不可撤回），而是**前端从根上不渲染 `message` 这个字段**——用
 * 前端本地的一张白名单映射表把 `ErrorCode` 翻成人话。即使服务端把敏感原文
 * 塞进 message，它也到不了屏幕。这是「前端不信服务端」的纵深防御。
 *
 * 本文件同时承载**按钮置灰的唯一推导处**（硬约束「按 A07 状态机规则置灰」）：
 *   - 取消：`canCancel(stage)`，即 pending/validating/scanning/converting；
 *   - 重试：`canRetry(stage)`，即仅 failed。
 * 二者都是 shared/types.ts 的纯谓词，本文件只转发，不另写一份状态判断。
 *
 * **前端只做投影（硬约束）**：所有字段都来自服务端快照，本文件不持有任何
 * 可变状态、不做乐观更新。用户操作只发请求，然后等下一次快照刷新。
 */

import {
	DEFAULT_CONCURRENCY,
	canCancel,
	canPublish,
	canRetry,
	type ApiError,
	type ErrorCategory,
	type ErrorCode,
	type Stage,
	type UploadTask,
} from '../../shared/types.ts';

// ============================================================================
// 一、失败原因的脱敏映射（白名单）
// ============================================================================

/**
 * 错误码 → 前端本地展示文案。
 *
 * 这张表是**前端对「失败原因」的唯一出口**：只认 `code`，绝不读服务端的
 * `message`。文案只描述现象类别，不含任何文件内容、路径、命中片段。
 *
 * 同步义务：shared/types.ts 的 `ERROR_CODES` 新增成员时，本表必须同步补一项；
 * `queue-view-model.test.ts` 用「ERROR_CODES 全量 ⊆ 本表」的断言守住这一点，
 * 漏补会直接红灯。
 */
export const FAILURE_LABEL_BY_CODE: Readonly<Record<ErrorCode, string>> = {
	E_AUTH: '登录状态失效，请重新登录后再试',
	E_CSRF: '请求安全校验未通过，请刷新页面后重试',
	E_TYPE: '文件类型不在白名单内（仅支持 png/jpg/webp/pdf/md）',
	E_SIZE: '文件超出大小上限（图片 ≤2MB、PDF ≤10MB、Markdown ≤512KB）',
	E_MAGIC: '文件内容与扩展名不符',
	E_POLICY: '内容策略不允许发布（可能位于私有目录或未放行）',
	E_SCAN: '敏感内容扫描未通过',
	E_CONVERT: '内容转换失败',
	E_QUEUE_FULL: '队列已满（上限 20 项），请先取消或等待处理完成',
	E_STATE: '当前状态不允许该操作',
	E_CONFLICT: '目标文件已存在且内容不同，请确认后再发布',
};

/** 未知错误码的兜底文案（服务端返回了契约外的 code）。 */
export const UNKNOWN_FAILURE_LABEL = '处理失败，请重试或查看服务终端输出';

/** 分类 → 中文标签（与文案分行展示，便于扫读）。 */
export const CATEGORY_LABELS: Readonly<Record<ErrorCategory, string>> = {
	auth: '鉴权',
	security: '安全',
	validation: '校验',
	policy: '策略',
	pipeline: '流水线',
	queue: '队列',
	state: '状态',
	conflict: '冲突',
};

/** 分类的兜底标签（契约外分类）。 */
export const UNKNOWN_CATEGORY_LABEL = '其它';

/**
 * 取一个错误的脱敏展示文案。
 *
 * `message` 形参**刻意不读取**：函数签名收下完整 ApiError 只是为了调用方
 * 方便（直接把 task.error 传进来），实现里只碰 code 与 category。
 */
export function failureTextOf(error: ApiError): string {
	return FAILURE_LABEL_BY_CODE[error.code] ?? UNKNOWN_FAILURE_LABEL;
}

/** 分类的中文标签（含兜底）。 */
export function categoryTextOf(error: ApiError): string {
	return CATEGORY_LABELS[error.category] ?? UNKNOWN_CATEGORY_LABEL;
}

/** 失败项的完整脱敏原因（前端唯一的失败展示来源）。 */
export interface FailureReason {
	/** 稳定错误码（可与服务终端日志对照排查）。 */
	readonly code: ErrorCode | string;
	/** 分类中文标签。 */
	readonly category: string;
	/** 白名单文案；绝不来自服务端 message。 */
	readonly text: string;
}

/** 取失败项的脱敏原因；未失败返回 null。 */
export function failureReasonOf(task: UploadTask): FailureReason | null {
	if (task.error === null) {
		return null;
	}
	return {
		code: task.error.code,
		category: categoryTextOf(task.error),
		text: failureTextOf(task.error),
	};
}

// ============================================================================
// 二、队列行投影
// ============================================================================

/** 一行的操作按钮可用性（DOM 外壳只负责 setDisabled，不自己判状态）。 */
export interface RowActions {
	readonly cancel: boolean;
	readonly retry: boolean;
	readonly publish: boolean;
}

/** 一行队列项的展示模型。 */
export interface QueueRow {
	/** 队列项 id（取消/重试请求用）。 */
	readonly id: string;
	/** 用户提供的原名；仅作元数据展示，绝不用于拼路径。 */
	readonly originalName: string;
	/** 人类可读的文件大小（如 '1.2 MB'）。 */
	readonly sizeText: string;
	/** 小写扩展名（不含点）。 */
	readonly extension: string;
	/** 当前阶段。 */
	readonly stage: Stage;
	/** 当前阶段的中文标签。 */
	readonly stageLabel: string;
	/** 钳制后的总体百分比。 */
	readonly percent: number;
	/** 进度百分比文字。 */
	readonly percentText: string;
	/** 失败原因；未失败为 null。 */
	readonly failure: FailureReason | null;
	/** 按钮可用性。 */
	readonly actions: RowActions;
	/** 已重试次数（0 时不展示）。 */
	readonly attempts: number;
}

/** 主干六态的中文标签（与 progress-view.ts 同源，纯展示）。 */
const STAGE_LABELS: Readonly<Record<Stage, string>> = {
	pending: '待处理',
	validating: '校验',
	scanning: '扫描',
	converting: '转换',
	ready: '就绪',
	published: '已发布',
	failed: '失败',
};

const KIB = 1024;
const MIB = 1024 * 1024;

/** 字节数 → 人类可读文本（纯函数，单测覆盖 0 / 边界 / 超大值）。 */
export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) {
		return '0 B';
	}
	if (bytes < KIB) {
		return `${bytes} B`;
	}
	if (bytes < MIB) {
		return `${(bytes / KIB).toFixed(1)} KB`;
	}
	return `${(bytes / MIB).toFixed(1)} MB`;
}

/** 阶段的中文标签（含兜底：未知状态不谎报成某个已知态）。 */
export function stageLabelOf(stage: Stage): string {
	return STAGE_LABELS[stage] ?? '未知状态';
}

/** 一个队列项的操作按钮可用性（§3.4，转发 shared 的纯谓词）。 */
export function actionsFor(stage: Stage): RowActions {
	return { cancel: canCancel(stage), retry: canRetry(stage), publish: canPublish(stage) };
}

/** 钳制百分比（与 progress-view.ts 同一规则，两处共用同一常量语义）。 */
export function clampQueuePercent(percent: number): number {
	if (!Number.isFinite(percent)) {
		return 0;
	}
	return Math.min(100, Math.max(0, Math.round(percent)));
}

/** 把一个队列项投影成展示行。 */
export function toQueueRow(task: UploadTask): QueueRow {
	const percent = clampQueuePercent(task.percent);
	return {
		id: task.id,
		originalName: task.originalName,
		sizeText: formatBytes(task.size),
		extension: task.extension,
		stage: task.stage,
		stageLabel: stageLabelOf(task.stage),
		percent,
		percentText: `${percent}%`,
		failure: failureReasonOf(task),
		actions: actionsFor(task.stage),
		attempts: task.attempts,
	};
}

// ============================================================================
// 三、队列摘要（列表上方的并发/容量提示）
// ============================================================================

/** 队列摘要行。 */
export interface QueueSummary {
	/** 正在处理中的项数（validating/scanning/converting）。 */
	readonly inFlight: number;
	/** 并发上限（默认 2，可配）。 */
	readonly concurrency: number;
	/** 队列总量上限。 */
	readonly capacity: number;
	/** 当前项数（含终态项）。 */
	readonly total: number;
	/** 失败项数。 */
	readonly failed: number;
	/** 摘要文字（如 '处理中 2/2 · 队列 5/20'）。 */
	readonly text: string;
}

/**
 * 队列摘要。
 *
 * `concurrency` 默认值来自 shared 的 `DEFAULT_CONCURRENCY`（硬约束「并发数
 * 可配，默认 2」）：服务端快照没给（或给了非法值）时用常量兜底，不硬编码 2。
 */
export function toQueueSummary(state: {
	readonly items: readonly UploadTask[];
	readonly inFlight: number;
	readonly concurrency: number;
	readonly capacity: number;
}): QueueSummary {
	const total = state.items.length;
	const failed = state.items.filter((item) => item.stage === 'failed').length;
	const inFlight = Number.isFinite(state.inFlight) ? state.inFlight : 0;
	const concurrency =
		Number.isFinite(state.concurrency) && state.concurrency > 0
			? state.concurrency
			: DEFAULT_CONCURRENCY;
	const parts = [`处理中 ${inFlight}/${concurrency}`, `队列 ${total}/${state.capacity}`];
	if (failed > 0) {
		parts.push(`失败 ${failed}`);
	}
	return {
		inFlight,
		concurrency,
		capacity: state.capacity,
		total,
		failed,
		text: parts.join(' · '),
	};
}

// ============================================================================
// 四、运行期判别（服务端响应是 JSON，编译期类型在运行期不存在）
// ============================================================================

/**
 * 判别未知值是否可当 QueueState 用。
 *
 * 只校验**结构**，不校验每个字段的语义（那是 queue.ts 的职责）。字段缺失时
 * 按最保守的默认值兜底（空队列），绝不把未知状态当成某个已知 stage——
 * 投影出假进度比显示空队列危险得多。
 */
export function parseQueueState(value: unknown): QueueStateLike | null {
	if (typeof value !== 'object' || value === null) {
		return null;
	}
	const candidate = value as Record<string, unknown>;
	if (!Array.isArray(candidate.items)) {
		return null;
	}
	const items: UploadTask[] = [];
	for (const raw of candidate.items) {
		const task = parseUploadTask(raw);
		if (task === null) {
			return null;
		}
		items.push(task);
	}
	return {
		items,
		inFlight: numberOr(candidate.inFlight, 0),
		concurrency: numberOr(candidate.concurrency, DEFAULT_CONCURRENCY),
		capacity: numberOr(candidate.capacity, items.length),
		maxFilesPerRequest: numberOr(candidate.maxFilesPerRequest, 5),
		updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : '',
	};
}

/** QueueState 的可变副本（parseQueueState 的产物；契约类型本身是 readonly）。 */
export interface QueueStateLike {
	items: UploadTask[];
	inFlight: number;
	concurrency: number;
	capacity: number;
	maxFilesPerRequest: number;
	updatedAt: string;
}

/** 判别未知值是否可当 UploadTask 用（缺字段按最保守默认值兜底）。 */
export function parseUploadTask(value: unknown): UploadTask | null {
	if (typeof value !== 'object' || value === null) {
		return null;
	}
	const c = value as Record<string, unknown>;
	if (typeof c.id !== 'string' || c.id.length === 0) {
		return null;
	}
	const stage = typeof c.stage === 'string' ? (c.stage as Stage) : 'pending';
	return {
		id: c.id,
		originalName: typeof c.originalName === 'string' ? c.originalName : '(未命名)',
		storedName: typeof c.storedName === 'string' ? c.storedName : '',
		size: numberOr(c.size, 0),
		extension: (typeof c.extension === 'string' ? c.extension : 'md') as UploadTask['extension'],
		stage: (STAGE_LABELS[stage] !== undefined ? stage : 'pending') as Stage,
		percent: clampQueuePercent(numberOr(c.percent, 0)),
		error: parseApiError(c.error),
		attempts: numberOr(c.attempts, 0),
		findings: Array.isArray(c.findings) ? (c.findings as UploadTask['findings']) : [],
		// manifest 不投影到前端：队列视图不消费它（发布只按 id 发请求，草稿留在
		// 服务端队列项上）。前端只做展示投影，不持有第二份草稿状态。
		manifest: null,
		createdAt: typeof c.createdAt === 'string' ? c.createdAt : '',
		updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : '',
	};
}

/** 判别未知值是否可当 ApiError 用；null/缺失按「没有错误」处理。 */
function parseApiError(value: unknown): ApiError | null {
	if (typeof value !== 'object' || value === null) {
		return null;
	}
	const c = value as Record<string, unknown>;
	if (typeof c.code !== 'string') {
		return null;
	}
	return {
		code: c.code as ErrorCode,
		category: (typeof c.category === 'string' ? c.category : 'state') as ErrorCategory,
		message: typeof c.message === 'string' ? c.message : '',
	};
}

/** 取数字；非有限值用兜底。 */
function numberOr(value: unknown, fallback: number): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
