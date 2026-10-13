/**
 * 进度投影（A10 交付物 2）：把 `ProgressEvent` / `UploadTask` 投影成「分段进度」状态。
 *
 * 定位：本文件是**格式无关的纯函数层**——不碰 DOM、不碰网络、不 import 任何
 * 视图或服务端模块，只 import shared/types.ts 的契约常量。因此它可以被
 * node:test 直接单测（表驱动穷举每个 Stage 的分段组合），也可以被 QueueView
 * 的 DOM 外壳直接消费。
 *
 * 分段边界从哪来（A02 已定的设计决策，勿在此另算一份）：
 *   shared/types.ts 里 `ProgressEvent.percent` 的语义是**整条流水线的总体
 *   百分比**（0–100 单调不减），分段边界由前端按 `MAINLINE_STAGES` 推导，
 *   避免两端各算一份造成跳变。本文件就是那个「前端推导」的唯一实现处。
 *
 * `failed` 为什么不占主干一格（types.ts §一同款约定）：
 *   `failed` 是横切终态，任一步可转它，占一格就会破坏「六段等距」的几何含义。
 *   因此失败时：落在失败那一格（由 percent 反推，服务端 `fail()` 保持迁移前
 *   进度），该格渲染为 failed 段，其余格按「已走过 / 未走到」分布。
 *
 * 无障铁礼（A10 硬约束）：
 *   - 进度百分比**始终以文字形式给出**（`percentText`），不只靠条宽传达——
 *     色盲与读屏用户都依赖它。
 *   - 动效只有 `width` 过渡，由 admin.css 的 `prefers-reduced-motion` 分支归零。
 */

import { MAINLINE_STAGES, type ProgressEvent, type Stage } from '../../shared/types.ts';

/** 主干六态的类型别名（不含横切终态 failed）。 */
type MainlineStage = (typeof MAINLINE_STAGES)[number];

/** 一段进度的状态。`failed` 只可能出现在「当前走到的那一格」。 */
export type SegmentState = 'done' | 'current' | 'todo' | 'failed';

/** 单个进度段的投影。 */
export interface ProgressSegment {
	/** 该段对应的主干状态。 */
	readonly stage: MainlineStage;
	/** 中文标签（纯展示，不参与判定）。 */
	readonly label: string;
	/** 该段的状态。 */
	readonly state: SegmentState;
	/** 该段的填充比例，0–1。由总体百分比推导，保证与 `percentText` 一致。 */
	readonly fill: number;
}

/** 一个队列项的完整进度投影。 */
export interface ProgressView {
	/** 六个主干段（顺序即 MAINLINE_STAGES）。 */
	readonly segments: readonly ProgressSegment[];
	/** 钳制到 0–100 的总体百分比。 */
	readonly percent: number;
	/** 百分比文字，恒非空（如 '60%'）。 */
	readonly percentText: string;
	/** 当前阶段（含 failed）。 */
	readonly stage: Stage;
	/** 当前阶段的中文标签。 */
	readonly stageLabel: string;
	/** 是否失败。 */
	readonly isFailed: boolean;
	/** 是否终态（published 或 failed）。 */
	readonly isTerminal: boolean;
}

/** 主干段数（6）。失败不占段，故失败分支也按 6 段渲染。 */
const SEGMENT_COUNT = MAINLINE_STAGES.length;

/** 每段对应的百分比跨度。6 段 = 5 个区间，每区间 20%。 */
const PERCENT_PER_SEGMENT = 100 / (SEGMENT_COUNT - 1);

/** 主干六态的中文标签。纯展示用，不参与任何判定。 */
const STAGE_LABELS: Readonly<Record<MainlineStage, string>> = {
	pending: '待处理',
	validating: '校验',
	scanning: '扫描',
	converting: '转换',
	ready: '就绪',
	published: '已发布',
};

/** 失败段的中文标签（失败不占主干格，单独一个词）。 */
export const FAILED_STAGE_LABEL = '失败';

/**
 * 把任意数值钳制为 0–100 的整数。
 *
 * 为什么需要它：`percent` 来自服务端 JSON，运行期不保证在界内（负数、120 都
 * 可能出现）。CSS 的 `width: 120%` 不会溢出容器，但「百分比文字」会显示成
 * 120%，与 6 段几何矛盾。钳制在一处做完，段填充与文字共用同一个值。
 *
 * NaN 与无穷要分开对待：NaN 是「没有值」，按 0（尚未开始）；±Infinity 是
 * 「超出上/下界」，钳到 100/0——把 +Infinity 也按 0 处理会让「远远跑完」
 * 显示成「还没开始」，那是反的。
 */
export function clampPercent(value: number): number {
	if (Number.isNaN(value)) {
		return 0;
	}
	return Math.min(100, Math.max(0, Math.round(value)));
}

/** 主干序号；`failed` 与未知值返回 -1。 */
export function mainlineIndexOf(stage: Stage): number {
	return (MAINLINE_STAGES as readonly string[]).indexOf(stage);
}

/**
 * 失败时落在哪一段（0–5）。
 *
 * 依据：服务端 `UploadQueue.fail()` 调 `percentFor('failed', item)`，而后者对
 * 非主干状态**保持迁移前的 percent**。因此 percent 仍指向失败时所处的主干态，
 * 用 `round(percent / 20)` 反推即可，不需要服务端额外传一个字段。
 */
export function failedSegmentIndex(percent: number): number {
	const raw = Math.round(clampPercent(percent) / PERCENT_PER_SEGMENT);
	return Math.min(SEGMENT_COUNT - 1, Math.max(0, raw));
}

/**
 * 单段填充比例（0–1），由总体百分比推导。
 *
 * 段 i 覆盖 [i*20, (i+1)*20]，因此 fill = (percent - i*20) / 20，越界钳制。
 * 这样「条宽」与「百分比文字」永远同源，不会出现文字 60%、条却满了的矛盾。
 */
export function segmentFill(index: number, percent: number): number {
	const start = index * PERCENT_PER_SEGMENT;
	return Math.min(1, Math.max(0, (clampPercent(percent) - start) / PERCENT_PER_SEGMENT));
}

/** 单段的状态判定（纯函数，表驱动测试直接覆盖全部 7×6 组合）。 */
export function segmentStateFor(index: number, stage: Stage, percent: number): SegmentState {
	if (stage === 'failed') {
		const failedIndex = failedSegmentIndex(percent);
		if (index === failedIndex) {
			return 'failed';
		}
		return index < failedIndex ? 'done' : 'todo';
	}
	const current = mainlineIndexOf(stage);
	if (current < 0) {
		// 未知状态：不假装走到任何一格，全部按未开始渲染（不谎报进度）。
		return 'todo';
	}
	if (index < current) {
		return 'done';
	}
	if (index === current) {
		// 走到最后一格（published）即全部完成，不再有「当前段」。
		return current === SEGMENT_COUNT - 1 ? 'done' : 'current';
	}
	return 'todo';
}

/**
 * 把「阶段 + 百分比」投影成完整进度视图。
 *
 * 入参刻意取结构类型而非具体接口：`UploadTask` 与 `ProgressEvent` 都满足它，
 * 因此本函数同时是两条消费路径的唯一实现（运行期数据走 UploadTask，
 * 契约类型走 ProgressEvent，二者不分裂）。
 */
export function toProgressView(input: {
	readonly stage: Stage;
	readonly percent: number;
}): ProgressView {
	const percent = clampPercent(input.percent);
	const isFailed = input.stage === 'failed';
	const segments: ProgressSegment[] = MAINLINE_STAGES.map((stage, index) => ({
		stage,
		label: STAGE_LABELS[stage],
		state: segmentStateFor(index, input.stage, percent),
		fill: segmentFill(index, percent),
	}));
	return {
		segments,
		percent,
		percentText: `${percent}%`,
		stage: input.stage,
		stageLabel: isFailed ? FAILED_STAGE_LABEL : (STAGE_LABELS[input.stage] ?? FAILED_STAGE_LABEL),
		isFailed,
		isTerminal: input.stage === 'published' || isFailed,
	};
}

/** 从队列项投影进度（运行期实际走的一条：通道是 queue-snapshot 轮询）。 */
export function toProgressViewFromTask(task: {
	readonly stage: Stage;
	readonly percent: number;
}): ProgressView {
	return toProgressView(task);
}

/** 从进度事件投影进度（契约类型的消费路径，A10 交付物 2 的字面实现）。 */
export function toProgressViewFromEvent(event: ProgressEvent): ProgressView {
	return toProgressView(event);
}

/**
 * 运行期判别未知值是否为合规的 ProgressEvent。
 *
 * 为什么需要：服务端响应是 JSON，编译期类型在运行期不存在。percent 越界在此
 * 钳制（不判失败——越界是可展示的），但 stage 不在 7 态之内即判失败，
 * 因为那意味着契约已漂移，投影出来的进度条会是假的。
 */
export function parseProgressEvent(value: unknown): ProgressEvent | null {
	if (typeof value !== 'object' || value === null) {
		return null;
	}
	const candidate = value as Partial<ProgressEvent>;
	if (typeof candidate.id !== 'string' || candidate.id.length === 0) {
		return null;
	}
	if (typeof candidate.stage !== 'string' || mainlineIndexOf(candidate.stage as Stage) < 0) {
		return null;
	}
	if (typeof candidate.percent !== 'number' || !Number.isFinite(candidate.percent)) {
		return null;
	}
	return {
		id: candidate.id,
		stage: candidate.stage as Stage,
		percent: candidate.percent,
		message: typeof candidate.message === 'string' ? candidate.message : '',
	};
}
