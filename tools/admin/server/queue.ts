/**
 * admin 上传队列：有界队列 + 六态状态机 + 取消/重试 + 崩溃恢复。
 *
 * 定位（docs/admin-架构设计.md §2.3、§3、§4.2）：
 *   server/ 层模块，只被 server/index.ts 与 server/pipeline.ts 依赖；
 *   不得 import src/ 下任何模块（A07 硬约束），也不得 import web/。
 *
 * 设计决策（本文是 A07 的实现权威，冲突时按 §0 约定先改文档再改代码）：
 *
 * 1. **状态机不内置业务逻辑**：迁移的合法性判定完全复用 shared/types.ts 的
 *    `LEGAL_TRANSITIONS`（§3.2 的唯一权威表），本文件不另写一份迁移表。
 *    流水线各阶段做什么（validating 调 A08 四道闸、scanning 调 scanner…）
 *    由 A09 的 pipeline.ts 以「注入的 StageHandler」提供，queue.ts 只负责
 *    「何时允许进入下一态」与「失败怎么落」。这样 A07 不依赖 A08/A09 的落盘顺序，
 *    三者可并行开发、独立测试。
 *
 * 2. **持久化原子写（开放问题 Q3，由 A07 决定）**：`.staging/queue.json`
 *    采用「同目录临时文件 + rename 覆盖」——POSIX 与 Windows 的 rename 在同一
 *    卷内都是原子操作，读方要么拿到旧快照、要么拿到新快照，不会读到半截 JSON。
 *    临时文件名带 pid 与自增序号，避免并发写相互覆盖。
 *
 * 3. **崩溃恢复语义**（§3.5「重启后按快照恢复，published 不回滚」）：
 *    - 非终态项（pending/validating/scanning/converting/ready）恢复后统一
 *      回到 `pending` 重新排队——进程在哪个阶段崩的无法从快照判断，重新跑
 *      一遍比跳过更安全（校验/扫描/转换都是幂等的读操作）。
 *    - `published` 与 `failed` 原样恢复：published 是终态不回滚；failed 保留
 *      错误信息等人决定重试还是丢弃。
 *    - 快照里引用的临时文件可能已被外部清理，恢复时不校验文件存在性——
 *      由后续 validating 阶段的读文件失败转为 `failed`（E_SIZE/E_MAGIC 一族），
 *      这正是状态机该有的失败路径。
 *
 * 4. **取消 = 出队删除 + 临时文件零残留**（§3.4）：取消不是第七个状态，
 *    而是把项从 Map 移除并删掉 `.staging/incoming/<storedName>`。
 *    `ready` 之后不可取消（内容已就绪，撤回走 A12 独立通道）。
 *
 * 5. **有界**（§3.5）：总量上限 MAX_QUEUE_SIZE=20，超限拒绝入队
 *    （E_QUEUE_FULL）。并发上限默认 DEFAULT_CONCURRENCY=2，只允许同时
 *    处理这么多项；调度器用「取队首可推进项」实现，不预占后续槽位。
 *
 * 安全边界：本文件只碰 `.staging/`（已 gitignore，见 .gitignore:45）。
 * 绝不写 src/content/ 或 public/——那是 A12/published 阶段的职责。
 */

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

// 注意 import 带显式 `.ts` 扩展名：本文件由 `node --test` 直接执行（无打包器），
// Node ESM 解析要求完整路径。tsconfig 已开 allowImportingTsExtensions +
// moduleResolution: Bundler，astro check 与 tools/admin/tsconfig.json 均认可此写法。
import {
	DEFAULT_CONCURRENCY,
	LEGAL_TRANSITIONS,
	MAINLINE_STAGES,
	MAX_FILES_PER_REQUEST,
	MAX_QUEUE_SIZE,
	type ApiError,
	type ManifestDraft,
	type QueueState,
	type Stage,
	type UploadTask,
} from '../shared/types.ts';

// ============================================================================
// 一、错误与可注入依赖
// ============================================================================

/** 队列域错误。code 收敛到 E_QUEUE_FULL / E_STATE（§8 错误码表）。 */
export class QueueError extends Error {
	readonly code: 'E_QUEUE_FULL' | 'E_STATE';
	// 只收窄到本类实际会产生的两个分类，不借用 shared 的宽 ErrorCategory——
	// 这样 toApiError() 的返回值不用再做强转，类型即文档。
	readonly category: 'queue' | 'state';

	constructor(code: 'E_QUEUE_FULL' | 'E_STATE', message: string) {
		super(message);
		this.name = 'QueueError';
		this.code = code;
		this.category = code === 'E_QUEUE_FULL' ? 'queue' : 'state';
	}

	/** 转为线上契约的 ApiError（脱敏 message，§4.5）。 */
	toApiError(): ApiError {
		return { code: this.code, category: this.category, message: this.message };
	}
}

/**
 * 阶段处理器（A09 pipeline 注入）。
 *
 * 返回 void 表示本阶段成功，队列据此推进到下一态；
 * 返回 ApiError（或抛错）表示本阶段失败，队列转 `failed` 并记录错误。
 * 约定：处理器内部不得直接改 item.stage——那是状态机的独占职责。
 */
export type StageHandler = (item: UploadTask) => Promise<ApiError | null> | ApiError | null;

/** queue.ts 需要的外部能力，全部可注入（便于测试替身与隔离文件系统）。 */
export interface QueueDeps {
	/** 临时文件根目录，默认 `.staging/incoming`（A05 落盘目录，已 gitignore）。 */
	readonly incomingDir?: string;
	/** 队列快照持久化路径，默认 `<incomingDir>/../queue.json` 即 `.staging/queue.json`。 */
	readonly snapshotPath?: string;
	/** 是否启用持久化；false 时纯内存（测试与只读场景）。 */
	readonly persist?: boolean;
	/** 阶段处理器映射；缺省的阶段视为 no-op 成功（便于单独测状态机）。 */
	readonly handlers?: Readonly<Partial<Record<Stage, StageHandler>>>;
	/** 生成 UUID v4；默认 node:crypto.randomUUID。 */
	readonly newId?: () => string;
	/** 取当前时间；默认 () => new Date()。测试注入固定时钟。 */
	readonly now?: () => Date;
}

// ============================================================================
// 二、队列实现
// ============================================================================

/** 阶段 → 下一态。与 LEGAL_TRANSITIONS 的主干部分一致，供调度器推进用。 */
const NEXT_STAGE: Readonly<Partial<Record<Stage, Stage>>> = {
	pending: 'validating',
	validating: 'scanning',
	scanning: 'converting',
	converting: 'ready',
};

/** 处于「处理中」的阶段（占用并发槽位）。 */
const IN_FLIGHT_STAGES: readonly Stage[] = ['validating', 'scanning', 'converting'];

/**
 * 快照序列化形态。`items` 直接存 `UploadTask`——它已是纯数据（无方法、无 Symbol），
 * JSON round-trip 不丢信息，故不需要另造一个 PersistedItem 空壳类型。
 */
interface QueueSnapshot {
	readonly version: 1;
	readonly concurrency: number;
	readonly capacity: number;
	readonly items: readonly UploadTask[];
}

function isQueueSnapshot(value: unknown): value is QueueSnapshot {
	if (typeof value !== 'object' || value === null) {
		return false;
	}
	const candidate = value as Partial<QueueSnapshot>;
	return (
		candidate.version === 1 &&
		typeof candidate.concurrency === 'number' &&
		typeof candidate.capacity === 'number' &&
		Array.isArray(candidate.items)
	);
}

/**
 * 有界上传队列 + 状态机。
 *
 * 使用方式（server/index.ts 接线示意）：
 * ```ts
 * const queue = new UploadQueue({ handlers: { validating, scanning, converting } });
 * await queue.restore();                       // 崩溃恢复
 * const accepted = queue.enqueue(files);        // E_QUEUE_FULL 在此抛出
 * void queue.run();                             // 后台推进，不阻塞请求
 * ```
 * 单线程假设：Node 单事件循环内无锁；跨请求的并发由 await 边界自然交错，
 * 每个公有方法内部的读-改-写是同步的，不存在竞态。
 */
export class UploadQueue {
	private readonly items = new Map<string, UploadTask>();

	private readonly incomingDir: string;

	private readonly snapshotPath: string;

	private readonly persist: boolean;

	private readonly handlers: Readonly<Partial<Record<Stage, StageHandler>>>;

	private readonly newId: () => string;

	private readonly now: () => Date;

	private readonly concurrency: number;

	private readonly capacity = MAX_QUEUE_SIZE;

	/** 快照自增序号，用于生成不冲突的临时文件名（Q3）。 */
	private snapshotSeq = 0;

	/** 是否已有 run() 在跑，避免重复调度。 */
	private running = false;

	constructor(deps: QueueDeps = {}) {
		this.incomingDir = deps.incomingDir ?? '.staging/incoming';
		this.snapshotPath = deps.snapshotPath ?? join(this.incomingDir, '..', 'queue.json');
		this.persist = deps.persist ?? true;
		this.handlers = deps.handlers ?? {};
		this.newId = deps.newId ?? randomUUID;
		this.now = deps.now ?? (() => new Date());
		this.concurrency = DEFAULT_CONCURRENCY;
	}

	// --------------------------------------------------------------------------
	// 2.1 入队（有界）
	// --------------------------------------------------------------------------

	/**
	 * 入队一批文件（调用方已完成 multipart 解析与请求级 ≤5 限制）。
	 *
	 * @param entries 每项的落盘信息；`storedName` 已是 UUID 重命名后的文件名。
	 *   `manifest` 为 A11 编辑器产出、经服务端 validateDraft 重新校验的草稿
	 *   （决策 1：上传时携带），随条目流转到发布阶段；未携带时为 null。
	 * @returns 成功入队的项；任一超限则整批拒绝（不部分入队，避免半截状态）
	 * @throws QueueError E_QUEUE_FULL 队列已有 capacity 项，或本批会超过上限
	 */
	enqueue(
		entries: readonly {
			originalName: string;
			storedName: string;
			size: number;
			extension: UploadTask['extension'];
			manifest?: ManifestDraft | null;
		}[],
	): UploadTask[] {
		if (entries.length === 0) {
			return [];
		}
		if (this.items.size + entries.length > this.capacity) {
			throw new QueueError(
				'E_QUEUE_FULL',
				`队列已满：当前 ${this.items.size} 项，上限 ${this.capacity} 项，拒绝再入队 ${entries.length} 项`,
			);
		}

		const accepted: UploadTask[] = [];
		for (const entry of entries) {
			const stamp = this.now().toISOString();
			const item: UploadTask = {
				id: this.newId(),
				originalName: entry.originalName,
				storedName: entry.storedName,
				size: entry.size,
				extension: entry.extension,
				stage: 'pending',
				percent: 0,
				error: null,
				attempts: 0,
				findings: [],
				manifest: entry.manifest ?? null,
				createdAt: stamp,
				updatedAt: stamp,
			};
			this.items.set(item.id, item);
			accepted.push(item);
		}

		void this.flushSnapshot();
		return accepted;
	}

	// --------------------------------------------------------------------------
	// 2.2 查询（前端投影的唯一数据来源）
	// --------------------------------------------------------------------------

	/** 取单个队列项；不存在返回 undefined。 */
	get(id: string): UploadTask | undefined {
		return this.items.get(id);
	}

	/** 队列快照（GET /api/queue 响应体）。顺序即入队顺序。 */
	snapshot(): QueueState {
		const ordered = [...this.items.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
		const inFlight = ordered.filter((item) => IN_FLIGHT_STAGES.includes(item.stage)).length;
		return {
			items: ordered,
			concurrency: this.concurrency,
			capacity: this.capacity,
			maxFilesPerRequest: MAX_FILES_PER_REQUEST,
			inFlight,
			updatedAt: this.now().toISOString(),
		};
	}

	/** 当前项数（含终态项）。有界判定用它而不是 inFlight。 */
	get size(): number {
		return this.items.size;
	}

	// --------------------------------------------------------------------------
	// 2.3 状态迁移（唯一允许改 stage 的入口）
	// --------------------------------------------------------------------------

	/**
	 * 执行一次状态迁移。非法迁移显式拒绝（E_STATE），绝不静默接受（§3.3）。
	 *
	 * @param from 期望的当前状态；与实际不符同样拒绝（防止基于过期快照的操作）
	 */
	transition(id: string, from: Stage, to: Stage): UploadTask {
		const item = this.items.get(id);
		if (item === undefined) {
			throw new QueueError('E_STATE', `队列项不存在：${id}`);
		}
		if (item.stage !== from) {
			throw new QueueError(
				'E_STATE',
				`状态不匹配：期望 ${from}，实际 ${item.stage}（可能基于过期快照操作）`,
			);
		}
		if (!LEGAL_TRANSITIONS[from].includes(to)) {
			throw new QueueError(
				'E_STATE',
				`非法状态迁移：${from} → ${to}（不在合法迁移表内，显式拒绝）`,
			);
		}

		const updated: UploadTask = {
			...item,
			stage: to,
			percent: this.percentFor(to, item),
			updatedAt: this.now().toISOString(),
			// 进入 failed 时保留 error；离开 failed（重试）时清空旧错误
			error: to === 'failed' ? item.error : null,
			findings: to === 'pending' ? [] : item.findings,
			attempts: to === 'pending' && from === 'failed' ? item.attempts + 1 : item.attempts,
		};
		this.items.set(id, updated);
		void this.flushSnapshot();
		return updated;
	}

	/** 把当前项标为 failed 并记录脱敏错误（§4.5：错误只含 code/category/message）。 */
	fail(id: string, from: Stage, error: ApiError): UploadTask {
		const item = this.items.get(id);
		if (item === undefined) {
			throw new QueueError('E_STATE', `队列项不存在：${id}`);
		}
		if (item.stage !== from) {
			throw new QueueError('E_STATE', `状态不匹配：期望 ${from}，实际 ${item.stage}`);
		}
		if (!LEGAL_TRANSITIONS[from].includes('failed')) {
			throw new QueueError('E_STATE', `非法状态迁移：${from} → failed（该状态不可失败）`);
		}
		const updated: UploadTask = {
			...item,
			stage: 'failed',
			error,
			percent: this.percentFor('failed', item),
			updatedAt: this.now().toISOString(),
		};
		this.items.set(id, updated);
		void this.flushSnapshot();
		return updated;
	}

	// --------------------------------------------------------------------------
	// 2.4 取消与重试（§3.4）
	// --------------------------------------------------------------------------

	/**
	 * 取消 `ready` 之前的项：出队删除 + 临时文件零残留。
	 *
	 * @throws QueueError E_STATE ready/published/failed 不可取消
	 */
	async cancel(id: string): Promise<void> {
		const item = this.items.get(id);
		if (item === undefined) {
			throw new QueueError('E_STATE', `队列项不存在：${id}`);
		}
		// 取消的判据是「ready 之前」（§3.4）。ready/published 内容已就绪，
		// 撤回走 A12 独立通道；failed 应走重试或丢弃——三者都不可取消。
		if (item.stage === 'ready' || item.stage === 'published' || item.stage === 'failed') {
			throw new QueueError(
				'E_STATE',
				`不可取消：当前 ${item.stage}（仅 ready 之前可取消；ready 之后走撤回通道）`,
			);
		}

		this.items.delete(id);
		await this.removeTempFile(item.storedName);
		void this.flushSnapshot();
	}

	/**
	 * 重试 `failed` 项：重置为 `pending`（attempts +1，清空旧错误与命中）。
	 *
	 * @throws QueueError E_STATE 非 failed 状态重试
	 */
	retry(id: string): UploadTask {
		const item = this.items.get(id);
		if (item === undefined) {
			throw new QueueError('E_STATE', `队列项不存在：${id}`);
		}
		if (item.stage !== 'failed') {
			throw new QueueError('E_STATE', `不可重试：当前 ${item.stage}（仅 failed 可重试）`);
		}
		return this.transition(id, 'failed', 'pending');
	}

	/** 丢弃终态项（failed 的「失败 --> [*]」出口，§3.3 图）。只清理内存，不动临时文件。 */
	discard(id: string): void {
		this.items.delete(id);
		void this.flushSnapshot();
	}

	// --------------------------------------------------------------------------
	// 2.5 调度（并发有界）
	// --------------------------------------------------------------------------

	/**
	 * 推进队列：按入队顺序取出可推进的项，最多同时处理 `concurrency` 个。
	 *
	 * 每个项的处理链：pending → validating → scanning → converting → ready，
	 * 任一阶段返回 ApiError 即转 failed 并停止该链（其余项继续）。
	 * 返回本次处理完毕的项，便于调用方（测试）await 后断言终态。
	 */
	async run(): Promise<UploadTask[]> {
		if (this.running) {
			return [];
		}
		this.running = true;
		try {
			return await this.pump();
		} finally {
			this.running = false;
		}
	}

	private async pump(): Promise<UploadTask[]> {
		// 关键：先按并发上限**无锁占位**（同步把 pending 推到 validating），
		// 再并行 await 各条链。若边取边 await，槽位计数永远追不上——
		// 协程会在第一个 await 处挂起，pickNext 看到 inFlight=1 却取不到第二项，
		// 并发上限就形同虚设（实测 maxActive 恒为 1）。
		const chains: Promise<UploadTask>[] = [];
		for (;;) {
			const next = this.pickNext();
			if (next === undefined) {
				break;
			}
			// 同步占位：占用一个并发槽，后续 pickNext 会看到它 in flight
			this.transition(next.id, 'pending', 'validating');
			chains.push(this.drainOne(next.id));
		}
		return Promise.all(chains);
	}

	/** 从 validating 起跑完剩余链路（占位已在 pump 中完成）。 */
	private async drainOne(id: string): Promise<UploadTask> {
		let current = this.items.get(id);
		if (current === undefined) {
			throw new QueueError('E_STATE', `队列项不存在：${id}`);
		}
		for (const stage of ['validating', 'scanning', 'converting'] as const) {
			const handler = this.handlers[stage];
			if (handler === undefined) {
				// 未注入处理器的阶段按 no-op 成功推进（便于单独测状态机）。
				current = this.advance(id, stage);
				continue;
			}
			const error = await handler(current);
			if (error !== null) {
				return this.fail(id, stage, error);
			}
			current = this.advance(id, stage);
		}
		return current;
	}

	/** 取队首可推进项：仅 pending 可被调度器取用（in flight 项已占槽）。 */
	private pickNext(): UploadTask | undefined {
		const inFlight = this.countInFlight();
		if (inFlight >= this.concurrency) {
			return undefined;
		}
		const ordered = [...this.items.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
		return ordered.find((item) => item.stage === 'pending');
	}

	private countInFlight(): number {
		let n = 0;
		for (const item of this.items.values()) {
			if (IN_FLIGHT_STAGES.includes(item.stage)) {
				n += 1;
			}
		}
		return n;
	}

	/** 从 stage 推进到它在主干上的下一态。 */
	private advance(id: string, stage: Stage): UploadTask {
		const next = NEXT_STAGE[stage];
		if (next === undefined) {
			throw new QueueError('E_STATE', `阶段 ${stage} 没有主干下一态（内部错误）`);
		}
		return this.transition(id, stage, next);
	}

	// --------------------------------------------------------------------------
	// 2.6 持久化与崩溃恢复（Q3：临时文件 + rename 原子替换）
	// --------------------------------------------------------------------------

	/**
	 * 从 `.staging/queue.json` 恢复队列。
	 *
	 * 语义（§3.5）：
	 * - 非终态项回到 `pending`（进程崩在哪一步无法从快照判断，重跑更安全）；
	 * - `published` / `failed` 原样保留；
	 * - 文件不存在 / 解析失败 / 结构不符 → 静默按空队列启动
	 *   （快照损坏不该阻止服务起来，丢的只是一批临时上传）。
	 */
	async restore(): Promise<QueueState> {
		if (!this.persist) {
			return this.snapshot();
		}
		let snapshot: QueueSnapshot | null = null;
		try {
			const raw = await readFile(this.snapshotPath, 'utf8');
			const parsed: unknown = JSON.parse(raw);
			if (isQueueSnapshot(parsed)) {
				snapshot = parsed;
			}
		} catch {
			snapshot = null;
		}
		if (snapshot === null) {
			return this.snapshot();
		}

		this.items.clear();
		for (const raw of snapshot.items) {
			const item = this.normalizeRestored(raw);
			this.items.set(item.id, item);
		}
		return this.snapshot();
	}

	/** 把快照项收敛为可重新调度的形态。 */
	private normalizeRestored(raw: UploadTask): UploadTask {
		const stage: Stage = (MAINLINE_STAGES as readonly string[]).includes(raw.stage)
			? raw.stage
			: raw.stage === 'failed'
				? 'failed'
				: 'pending';
		if (stage === 'published' || stage === 'failed') {
			return { ...raw, stage };
		}
		// 非终态一律回 pending 重排队；保留 attempts 与 createdAt 便于审计。
		return {
			...raw,
			stage: 'pending',
			percent: 0,
			error: null,
			updatedAt: this.now().toISOString(),
		};
	}

	/**
	 * 立即把当前内存态落成快照（原子写），并等待写完。
	 *
	 * 内部状态变更走的是 fire-and-forget 的 flushSnapshot（不阻塞请求）；
	 * 本方法供「需要确定持久化已完成」的调用方使用：测试断言、服务优雅退出
	 * （SIGTERM 后 flush 再退出，避免丢最后一批状态）。
	 */
	async flush(): Promise<void> {
		await this.flushSnapshot();
	}

	/**
	 * 写快照（原子）。每次状态变更后调用；失败只吞掉不抛出——
	 * 持久化是恢复优化，不是正确性前提（内存 Map 仍是唯一真相源，§3.5）。
	 *
	 * 串行化（关键）：多个 fire-and-forget 的 flushSnapshot 会并发执行，
	 * 若不排队则「写 A 临时文件 → 写 B 临时文件 → rename B」之后 A 的临时文件
	 * 永远留在盘上——既污染 .staging/，也可能让 rename 覆盖一个更旧的快照。
	 * 用一条 Promise 链把 flush 排成队列，后一次必定等前一次 rename 完成。
	 */
	private flushTail: Promise<void> = Promise.resolve();

	private flushSnapshot(): Promise<void> {
		if (!this.persist) {
			return Promise.resolve();
		}
		const next = this.flushTail.then(
			() => this.writeSnapshot(),
			() => this.writeSnapshot(),
		);
		// 队列本身不因单次写失败而断掉：吞掉这一次的错，继续接下一次
		this.flushTail = next.catch(() => undefined);
		return next;
	}

	/** 真正执行一次「临时文件 + rename」原子写。异常向上抛给 flushSnapshot 的队列处理。 */
	private async writeSnapshot(): Promise<void> {
		const snapshot: QueueSnapshot = {
			version: 1,
			concurrency: this.concurrency,
			capacity: this.capacity,
			items: [...this.items.values()],
		};
		await mkdir(dirname(this.snapshotPath), { recursive: true });
		this.snapshotSeq += 1;
		const tmp = `${this.snapshotPath}.tmp-${process.pid}-${this.snapshotSeq}`;
		try {
			await writeFile(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
			await rename(tmp, this.snapshotPath);
		} catch (error) {
			// 写失败时清掉自己那份临时文件，绝不让它留在 .staging/ 里
			await rm(tmp, { force: true }).catch(() => undefined);
			throw error;
		}
	}

	/** 删除临时文件；文件不存在视为已达「零残留」（幂等）。 */
	private async removeTempFile(storedName: string): Promise<void> {
		const target = join(this.incomingDir, storedName);
		if (!existsSync(target)) {
			return;
		}
		await rm(target, { force: true });
	}

	/** 取消时对外暴露的临时文件路径（测试断言零残留用）。 */
	tempPathFor(storedName: string): string {
		return join(this.incomingDir, storedName);
	}

	// --------------------------------------------------------------------------
	// 2.7 进度百分比（总体百分比，语义见 ProgressEvent.percent）
	// --------------------------------------------------------------------------

	/** 主干六态的等距进度点；failed 停在当前进度不归零。 */
	private percentFor(stage: Stage, item: UploadTask): number {
		const index = MAINLINE_STAGES.indexOf(stage as (typeof MAINLINE_STAGES)[number]);
		if (index < 0) {
			// failed：保持迁移前的进度，让用户看到「走到哪一步失败的」
			return item.percent;
		}
		return Math.round((index / (MAINLINE_STAGES.length - 1)) * 100);
	}
}
