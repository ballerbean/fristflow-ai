/**
 * Workers 侧六态队列（M1a）——状态机逻辑原样保留，载体从内存 Map + .staging/queue.json
 * 换成 D1 `queue_items` 表（§4、§5.2、§6.2）。
 *
 * 保留不动的判定（shared/types.ts 是唯一权威）：
 *   - 11 合法迁移 / 25 非法迁移：transition 复用 LEGAL_TRANSITIONS，非法即 E_STATE；
 *   - 取消 = 出队删除（D1 删行，**零文件残留问题自然消失**，Node 版的 removeTempFile 退役）；
 *   - 重试：仅 failed → pending（attempts+1、清空旧 error/findings）；
 *   - 有界：总量上限 MAX_QUEUE_SIZE=20（E_QUEUE_FULL），并发 DEFAULT_CONCURRENCY=2；
 *   - 进度百分比：主干六态等距，failed 停在前值不归零。
 *
 * 载体语义（交付物 4）：上传字节**直接进 payload JSON**（md 存 body 文本、图片存
 * base64），不再落 `.staging/incoming/`。payload 里的 body/base64 **不进快照**
 * （UploadTask 契约无此二字段，前端只认原十一字段）；发布/阶段处理器按需读 payload。
 * 图片 base64 入 payload 是 M1a 的临时形态，**M1b 迁 R2 key**（见 payload 注释）。
 *
 * stage handler 签名不变（StageHandler = (item) => Promise<ApiError|null>|ApiError|null），
 * 由 index.ts 注入；缺省阶段按 no-op 成功推进（queue.ts 同约定，便于单测状态机）。
 *
 * 一致性：D1 是外部存储，read-then-write 无跨请求锁；单用户量级可接受，真正的
 * 并发互斥由「单人 + 令牌鉴权」保证。
 */

import { randomUUID } from 'node:crypto';

import {
	DEFAULT_CONCURRENCY,
	LEGAL_TRANSITIONS,
	MAINLINE_STAGES,
	MAX_FILES_PER_REQUEST,
	MAX_QUEUE_SIZE,
	type ApiError,
	type ManifestDraft,
	type QueueState,
	type ScanFinding,
	type Stage,
	type UploadExtension,
	type UploadTask,
} from '../../tools/admin/shared/types.ts';
import type { D1Database } from './env.ts';

/** 队列域错误（queue.ts 同款，收敛到 E_QUEUE_FULL / E_STATE）。 */
export class QueueError extends Error {
	readonly code: 'E_QUEUE_FULL' | 'E_STATE';
	readonly category: 'queue' | 'state';

	constructor(code: 'E_QUEUE_FULL' | 'E_STATE', message: string) {
		super(message);
		this.name = 'QueueError';
		this.code = code;
		this.category = code === 'E_QUEUE_FULL' ? 'queue' : 'state';
	}

	toApiError(): ApiError {
		return { code: this.code, category: this.category, message: this.message };
	}
}

/** 阶段处理器（A09/pipeline 注入；返回 ApiError 或 null，**绝不自行改 stage**）。 */
export type StageHandler = (item: UploadTask) => Promise<ApiError | null> | ApiError | null;

/**
 * 队列项 payload（D1 列的 JSON）。除 UploadTask 的数据字段外，M1a 把上传字节也放这里：
 *   - md：`body` 存正文文本；
 *   - 图片：`base64` 存字节（**M1a 临时形态**；M1b 起改存 R2 key，正文引用同步改路径）。
 * `findings`/`manifest` 随项流转。payload 不含 stage/percent/error/attempts/时间戳——那些是列。
 */
export interface QueuePayload {
	originalName: string;
	storedName: string;
	size: number;
	extension: UploadExtension;
	findings: readonly ScanFinding[];
	manifest: ManifestDraft | null;
	/** md 正文文本（发布与 scanning/converting 用）。 */
	body?: string;
	/** 图片字节 base64（M1a 临时；M1b 迁 R2）。 */
	base64?: string;
	/** 原始 MIME（图片发布时取扩展名用）。 */
	contentType?: string;
}

/** D1 queue_items 一行的原始形态。 */
interface QueueRow {
	id: string;
	stage: string;
	percent: number;
	payload: string;
	error: string | null;
	attempts: number;
	created_at: string;
	updated_at: string;
}

/** 阶段 → 下一态（与 LEGAL_TRANSITIONS 主干一致，供调度推进）。 */
const NEXT_STAGE: Readonly<Partial<Record<Stage, Stage>>> = {
	pending: 'validating',
	validating: 'scanning',
	scanning: 'converting',
	converting: 'ready',
};

/** 「处理中」阶段（占用并发槽位）。 */
const IN_FLIGHT_STAGES: readonly Stage[] = ['validating', 'scanning', 'converting'];

function parsePayload(raw: string): QueuePayload {
	try {
		const value: unknown = JSON.parse(raw);
		if (typeof value === 'object' && value !== null) {
			return value as QueuePayload;
		}
	} catch {
		// 落到下面抛错
	}
	throw new QueueError('E_STATE', '队列项 payload 损坏。');
}

function parseError(raw: string | null): ApiError | null {
	if (raw === null) return null;
	try {
		return JSON.parse(raw) as ApiError;
	} catch {
		return null;
	}
}

/** 行 → UploadTask（**剥离 body/base64**，快照契约只有原十一字段）。 */
function rowToTask(row: QueueRow): UploadTask {
	const payload = parsePayload(row.payload);
	return {
		id: row.id,
		originalName: payload.originalName,
		storedName: payload.storedName,
		size: payload.size,
		extension: payload.extension,
		stage: row.stage as Stage,
		percent: row.percent,
		error: parseError(row.error),
		attempts: row.attempts,
		findings: payload.findings ?? [],
		manifest: payload.manifest ?? null,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

/** 主干六态等距进度点；failed 保持前值。 */
function percentFor(stage: Stage, current: number): number {
	const index = MAINLINE_STAGES.indexOf(stage as (typeof MAINLINE_STAGES)[number]);
	if (index < 0) return current;
	return Math.round((index / (MAINLINE_STAGES.length - 1)) * 100);
}

/** 有界上传队列 + 状态机（D1 载体）。 */
export class UploadQueue {
	private readonly db: D1Database;
	private readonly now: () => Date;
	private readonly handlers: Readonly<Partial<Record<Stage, StageHandler>>>;
	private readonly newId: () => string;
	private readonly concurrency: number;
	private readonly capacity = MAX_QUEUE_SIZE;

	constructor(
		db: D1Database,
		now: () => Date,
		handlers: Readonly<Partial<Record<Stage, StageHandler>>> = {},
		newId: () => string = randomUUID,
		concurrency: number = DEFAULT_CONCURRENCY,
	) {
		this.db = db;
		this.now = now;
		this.handlers = handlers;
		this.newId = newId;
		this.concurrency = concurrency;
	}

	private async readRow(id: string): Promise<QueueRow | null> {
		const row = await this.db
			.prepare(
				'SELECT id, stage, percent, payload, error, attempts, created_at, updated_at FROM queue_items WHERE id = ?',
			)
			.bind(id)
			.first<QueueRow>();
		return row ?? null;
	}

	/** 当前项数（含终态项）。有界判定用它。 */
	async size(): Promise<number> {
		const row = await this.db
			.prepare('SELECT COUNT(*) AS n FROM queue_items')
			.first<{ n: number }>();
		return row?.n ?? 0;
	}

	/** 入队一批（有界；任一超限整批拒绝，不部分入队）。 */
	async enqueue(
		entries: readonly {
			originalName: string;
			storedName: string;
			size: number;
			extension: UploadExtension;
			manifest?: ManifestDraft | null;
			body?: string;
			base64?: string;
			contentType?: string;
		}[],
	): Promise<UploadTask[]> {
		if (entries.length === 0) return [];
		const current = await this.size();
		if (current + entries.length > this.capacity) {
			throw new QueueError(
				'E_QUEUE_FULL',
				`队列已满：当前 ${current} 项，上限 ${this.capacity} 项，拒绝再入队 ${entries.length} 项`,
			);
		}
		const stamp = this.now().toISOString();
		const accepted: UploadTask[] = [];
		for (const entry of entries) {
			const id = this.newId();
			const payload: QueuePayload = {
				originalName: entry.originalName,
				storedName: entry.storedName,
				size: entry.size,
				extension: entry.extension,
				findings: [],
				manifest: entry.manifest ?? null,
				...(entry.body !== undefined ? { body: entry.body } : {}),
				...(entry.base64 !== undefined ? { base64: entry.base64 } : {}),
				...(entry.contentType !== undefined ? { contentType: entry.contentType } : {}),
			};
			await this.db
				.prepare(
					'INSERT INTO queue_items (id, stage, percent, payload, error, attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
				)
				.bind(id, 'pending', 0, JSON.stringify(payload), null, 0, stamp, stamp)
				.run();
			accepted.push(
				rowToTask({
					id,
					stage: 'pending',
					percent: 0,
					payload: JSON.stringify(payload),
					error: null,
					attempts: 0,
					created_at: stamp,
					updated_at: stamp,
				}),
			);
		}
		return accepted;
	}

	/** 取单个队列项（快照投影用，**不含 body/base64**）。 */
	async get(id: string): Promise<UploadTask | undefined> {
		const row = await this.readRow(id);
		return row === null ? undefined : rowToTask(row);
	}

	/** 取原始 payload（阶段处理器/发布用，含 body/base64）。 */
	async getPayload(id: string): Promise<QueuePayload | null> {
		const row = await this.readRow(id);
		return row === null ? null : parsePayload(row.payload);
	}

	/** 队列快照（GET /api/queue 响应体）。顺序即入队顺序。 */
	async snapshot(): Promise<QueueState> {
		const result = await this.db
			.prepare(
				'SELECT id, stage, percent, payload, error, attempts, created_at, updated_at FROM queue_items ORDER BY created_at ASC, id ASC',
			)
			.all<QueueRow>();
		const items = (result.results ?? []).map(rowToTask);
		const inFlight = items.filter((item) => IN_FLIGHT_STAGES.includes(item.stage)).length;
		return {
			items,
			concurrency: this.concurrency,
			capacity: this.capacity,
			maxFilesPerRequest: MAX_FILES_PER_REQUEST,
			inFlight,
			updatedAt: this.now().toISOString(),
		};
	}

	/**
	 * 执行一次状态迁移。非法迁移显式拒绝（E_STATE），绝不静默接受（§3.3）。
	 * @param from 期望的当前状态；与实际不符同样拒绝（防基于过期快照的操作）。
	 */
	async transition(id: string, from: Stage, to: Stage): Promise<UploadTask> {
		const row = await this.readRow(id);
		if (row === null) {
			throw new QueueError('E_STATE', `队列项不存在：${id}`);
		}
		if (row.stage !== from) {
			throw new QueueError(
				'E_STATE',
				`状态不匹配：期望 ${from}，实际 ${row.stage}（可能基于过期快照操作）`,
			);
		}
		if (!LEGAL_TRANSITIONS[from].includes(to)) {
			throw new QueueError(
				'E_STATE',
				`非法状态迁移：${from} → ${to}（不在合法迁移表内，显式拒绝）`,
			);
		}
		const task = rowToTask(row);
		const updated: UploadTask = {
			...task,
			stage: to,
			percent: percentFor(to, task.percent),
			updatedAt: this.now().toISOString(),
			error: to === 'failed' ? task.error : null,
			findings: to === 'pending' ? [] : task.findings,
			attempts: to === 'pending' && from === 'failed' ? task.attempts + 1 : task.attempts,
		};
		await this.writeTask(updated);
		return updated;
	}

	/** 把当前项标为 failed 并记录脱敏错误。 */
	async fail(id: string, from: Stage, error: ApiError): Promise<UploadTask> {
		const row = await this.readRow(id);
		if (row === null) {
			throw new QueueError('E_STATE', `队列项不存在：${id}`);
		}
		if (row.stage !== from) {
			throw new QueueError('E_STATE', `状态不匹配：期望 ${from}，实际 ${row.stage}`);
		}
		if (!LEGAL_TRANSITIONS[from].includes('failed')) {
			throw new QueueError('E_STATE', `非法状态迁移：${from} → failed（该状态不可失败）`);
		}
		const task = rowToTask(row);
		const updated: UploadTask = {
			...task,
			stage: 'failed',
			error,
			percent: percentFor('failed', task.percent),
			updatedAt: this.now().toISOString(),
		};
		await this.writeTask(updated);
		return updated;
	}

	/**
	 * 取消 `ready` 之前的项：出队删行（D1 删行即零残留，无临时文件要清）。
	 * @throws QueueError E_STATE ready/published/failed 不可取消。
	 */
	async cancel(id: string): Promise<void> {
		const row = await this.readRow(id);
		if (row === null) {
			throw new QueueError('E_STATE', `队列项不存在：${id}`);
		}
		if (row.stage === 'ready' || row.stage === 'published' || row.stage === 'failed') {
			throw new QueueError(
				'E_STATE',
				`不可取消：当前 ${row.stage}（仅 ready 之前可取消；ready 之后走撤回通道）`,
			);
		}
		await this.db.prepare('DELETE FROM queue_items WHERE id = ?').bind(id).run();
	}

	/** 重试 failed 项：重置为 pending（attempts+1、清空旧 error/findings）。 */
	async retry(id: string): Promise<UploadTask> {
		const row = await this.readRow(id);
		if (row === null) {
			throw new QueueError('E_STATE', `队列项不存在：${id}`);
		}
		if (row.stage !== 'failed') {
			throw new QueueError('E_STATE', `不可重试：当前 ${row.stage}（仅 failed 可重试）`);
		}
		return this.transition(id, 'failed', 'pending');
	}

	/** 丢弃终态项（failed → [*] 出口）。只删行。 */
	async discard(id: string): Promise<void> {
		await this.db.prepare('DELETE FROM queue_items WHERE id = ?').bind(id).run();
	}

	/** 把 UploadTask 写回行（只改列，payload 原样保留——body/base64 不因状态变更而重写）。 */
	private async writeTask(task: UploadTask): Promise<void> {
		const row = await this.readRow(task.id);
		if (row === null) return;
		const payload = parsePayload(row.payload);
		// 状态变更可能改 findings（重试清空）；把最新 findings 合回 payload。
		const nextPayload: QueuePayload = { ...payload, findings: task.findings };
		await this.db
			.prepare(
				'UPDATE queue_items SET stage = ?, percent = ?, payload = ?, error = ?, attempts = ?, updated_at = ? WHERE id = ?',
			)
			.bind(
				task.stage,
				task.percent,
				JSON.stringify(nextPayload),
				task.error === null ? null : JSON.stringify(task.error),
				task.attempts,
				task.updatedAt,
				task.id,
			)
			.run();
	}

	/**
	 * 推进队列：按入队顺序取 pending 项，最多同时处理 concurrency 个，
	 * 每条链 pending → validating → scanning → converting → ready，任一阶段
	 * 返回 ApiError 即转 failed。写入时即时推进（§6.2 的「写入时即时推进」选项）。
	 */
	async run(): Promise<UploadTask[]> {
		const snapshot = await this.db
			.prepare('SELECT id FROM queue_items WHERE stage = ? ORDER BY created_at ASC, id ASC')
			.bind('pending')
			.all<{ id: string }>();
		const pending = (snapshot.results ?? []).map((r) => r.id);
		const batch = pending.slice(0, this.concurrency);
		const results: UploadTask[] = [];
		for (const id of batch) {
			results.push(await this.drainOne(id));
		}
		// 处理完后若仍有 pending（超出本轮并发），再排一轮（有界推进至清空或失败）。
		const remaining = await this.db
			.prepare('SELECT COUNT(*) AS n FROM queue_items WHERE stage = ?')
			.bind('pending')
			.first<{ n: number }>();
		if ((remaining?.n ?? 0) > 0) {
			return results.concat(await this.run());
		}
		return results;
	}

	/** 从 validating 起跑完剩余链路（pending → validating 占位在此完成）。 */
	private async drainOne(id: string): Promise<UploadTask> {
		let current = await this.get(id);
		if (current === undefined) {
			throw new QueueError('E_STATE', `队列项不存在：${id}`);
		}
		current = await this.transition(id, 'pending', 'validating');
		for (const stage of ['validating', 'scanning', 'converting'] as const) {
			const handler = this.handlers[stage];
			if (handler === undefined) {
				current = await this.advance(id, stage);
				continue;
			}
			const error = await handler(current);
			if (error !== null) {
				return this.fail(id, stage, error);
			}
			current = await this.advance(id, stage);
		}
		return current;
	}

	/** 从 stage 推进到主干下一态。 */
	private async advance(id: string, stage: Stage): Promise<UploadTask> {
		const next = NEXT_STAGE[stage];
		if (next === undefined) {
			throw new QueueError('E_STATE', `阶段 ${stage} 没有主干下一态（内部错误）`);
		}
		return this.transition(id, stage, next);
	}
}
