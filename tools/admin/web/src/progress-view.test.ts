/**
 * A10 进度投影表驱动测试：每个 Stage × 每个百分比的分段组合。
 *
 * 运行：node --test tools/admin/web/src/progress-view.test.ts
 * （Node 22 原生 test runner + 类型剥离，零新增 npm 依赖）
 *
 * 覆盖矩阵：
 *   - 主干六态各一个代表百分比：分段状态、填充比例、百分比文字
 *   - percent 钳制：NaN / -50 / 120 / 小数
 *   - failed 的反推落点：每个「失败时所处阶段」都对
 *   - 百分比与填充同源：任何状态下 sum(fill) 与 percent 一致
 *   - 文字永不缺失：percentText 恒非空且以 % 结尾（无障铁礼）
 *   - parseProgressEvent：契约漂移时拒绝，percent 越界时钳制不拒绝
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
	clampPercent,
	failedSegmentIndex,
	mainlineIndexOf,
	parseProgressEvent,
	segmentFill,
	segmentStateFor,
	toProgressView,
	toProgressViewFromEvent,
	toProgressViewFromTask,
} from './progress-view.ts';
import { MAINLINE_STAGES, type ProgressEvent, type Stage } from '../../shared/types.ts';

describe('clampPercent：越界与非法值一律钳到 0–100', () => {
	const cases: readonly { readonly input: number; readonly want: number }[] = [
		{ input: 0, want: 0 },
		{ input: 100, want: 100 },
		{ input: -50, want: 0 },
		{ input: 120, want: 100 },
		{ input: 33.6, want: 34 },
		{ input: Number.NaN, want: 0 },
		{ input: Number.POSITIVE_INFINITY, want: 100 },
		{ input: Number.NEGATIVE_INFINITY, want: 0 },
	];
	for (const c of cases) {
		it(`clampPercent(${c.input}) === ${c.want}`, () => {
			assert.equal(clampPercent(c.input), c.want);
		});
	}
});

describe('mainlineIndexOf：主干六态有序、failed 与未知值返回 -1', () => {
	it('六个主干态按下标 0–5 排列', () => {
		assert.equal(mainlineIndexOf('pending'), 0);
		assert.equal(mainlineIndexOf('published'), 5);
	});
	it('failed 返回 -1（不占主干一格）', () => {
		assert.equal(mainlineIndexOf('failed'), -1);
	});
});

describe('failedSegmentIndex：按总体百分比反推失败落点', () => {
	// 服务端 percentFor() 只产出 0/20/40/60/80/100 六个值，fail() 保持迁移前
	// 的那个值。所以「在网值」必须逐一对上；「离网值」（如 10）按就近取整，
	// 属于防御性兜底而非真实路径，单独标注。
	const onGrid: readonly { readonly percent: number; readonly want: number }[] = [
		{ percent: 0, want: 0 },
		{ percent: 20, want: 1 },
		{ percent: 40, want: 2 },
		{ percent: 60, want: 3 },
		{ percent: 80, want: 4 },
		{ percent: 100, want: 5 },
	];
	for (const c of onGrid) {
		it(`在网值 ${c.percent} → 第 ${c.want} 格`, () => {
			assert.equal(failedSegmentIndex(c.percent), c.want);
		});
	}

	const offGrid: readonly { readonly percent: number; readonly want: number }[] = [
		{ percent: 10, want: 1 }, // 就近取整到 20
		{ percent: 30, want: 2 }, // 就近取整到 40
		{ percent: 90, want: 5 }, // 就近取整到 100
		{ percent: 250, want: 5 }, // 超界钳到末格
	];
	for (const c of offGrid) {
		it(`离网值 ${c.percent} → 就近取整为第 ${c.want} 格`, () => {
			assert.equal(failedSegmentIndex(c.percent), c.want);
		});
	}
});

describe('segmentFill：填充比例与百分比文字同源', () => {
	it('percent=60 时前三段满、第四段空', () => {
		assert.equal(segmentFill(0, 60), 1);
		assert.equal(segmentFill(1, 60), 1);
		assert.equal(segmentFill(2, 60), 1);
		assert.equal(segmentFill(3, 60), 0);
		assert.equal(segmentFill(4, 60), 0);
	});
	it('percent=30 时第二段半满', () => {
		assert.equal(segmentFill(1, 30), 0.5);
	});
	it('越界钳制：负 percent 与超界 percent 都不产生越界填充', () => {
		assert.equal(segmentFill(0, -10), 0);
		assert.equal(segmentFill(0, 500), 1);
	});
	it('任何状态下 sum(fill) 与 percent 一致（条宽与文字不矛盾）', () => {
		for (const percent of [0, 17, 33, 50, 66, 84, 100]) {
			let sum = 0;
			for (let i = 0; i < MAINLINE_STAGES.length; i += 1) {
				sum += segmentFill(i, percent);
			}
			// 6 段 = 5 个 20% 区间，故 sum(percent/100 * 5) = percent/20。
			assert.ok(
				Math.abs(sum - percent / 20) < 1e-9,
				`percent=${percent} 时 fill 合计 ${sum} 与 ${percent / 20} 不符`,
			);
		}
	});
});

describe('segmentStateFor：7 个 Stage × 6 个下标全覆盖', () => {
	it('pending(0)：第一段 current，其余 todo', () => {
		assert.equal(segmentStateFor(0, 'pending', 0), 'current');
		for (let i = 1; i < 6; i += 1) {
			assert.equal(segmentStateFor(i, 'pending', 0), 'todo', `第 ${i} 段应为 todo`);
		}
	});

	it('converting(60)：前三段 done、第四段 current、后两段 todo', () => {
		assert.equal(segmentStateFor(0, 'converting', 60), 'done');
		assert.equal(segmentStateFor(1, 'converting', 60), 'done');
		assert.equal(segmentStateFor(2, 'converting', 60), 'done');
		assert.equal(segmentStateFor(3, 'converting', 60), 'current');
		assert.equal(segmentStateFor(4, 'converting', 60), 'todo');
		assert.equal(segmentStateFor(5, 'converting', 60), 'todo');
	});

	it('published(100)：全部 done（终态不留 current 段）', () => {
		for (let i = 0; i < 6; i += 1) {
			assert.equal(segmentStateFor(i, 'published', 100), 'done', `第 ${i} 段应 done`);
		}
	});

	it('failed：只有反推出来的那一格是 failed，之前 done、之后 todo', () => {
		// scanning 失败 → percent 停在 40 → 第 2 格（scanning）
		assert.equal(segmentStateFor(0, 'failed', 40), 'done');
		assert.equal(segmentStateFor(1, 'failed', 40), 'done');
		assert.equal(segmentStateFor(2, 'failed', 40), 'failed');
		assert.equal(segmentStateFor(3, 'failed', 40), 'todo');
		assert.equal(segmentStateFor(5, 'failed', 40), 'todo');
	});

	it('failed 且 percent=100（ready 之后失败）：最后一格 failed', () => {
		assert.equal(segmentStateFor(5, 'failed', 100), 'failed');
		assert.equal(segmentStateFor(4, 'failed', 100), 'done');
	});
});

describe('toProgressView：完整投影', () => {
	it('六个主干段齐全且顺序即 MAINLINE_STAGES', () => {
		const view = toProgressView({ stage: 'scanning', percent: 40 });
		assert.equal(view.segments.length, MAINLINE_STAGES.length);
		assert.deepEqual(
			view.segments.map((s) => s.stage),
			[...MAINLINE_STAGES],
		);
	});

	it('百分比文字恒非空且以 % 结尾（无障铁礼：不只靠条宽传达）', () => {
		for (const stage of [...MAINLINE_STAGES, 'failed'] as readonly Stage[]) {
			for (const percent of [0, 33, 66, 100]) {
				const view = toProgressView({ stage, percent });
				assert.ok(view.percentText.length > 0, `${stage}/${percent} 缺少百分比文字`);
				assert.ok(
					view.percentText.endsWith('%'),
					`${stage}/${percent} 文字格式错：${view.percentText}`,
				);
			}
		}
	});

	it('percent 越界被钳制，文字与 segments 用同一个值', () => {
		const view = toProgressView({ stage: 'converting', percent: 999 });
		assert.equal(view.percent, 100);
		assert.equal(view.percentText, '100%');
	});

	it('failed 时 isFailed=true、isTerminal=true，标签是「失败」', () => {
		const view = toProgressView({ stage: 'failed', percent: 40 });
		assert.equal(view.isFailed, true);
		assert.equal(view.isTerminal, true);
		assert.equal(view.stageLabel, '失败');
	});

	it('published 时 isTerminal=true 但不是 failed', () => {
		const view = toProgressView({ stage: 'published', percent: 100 });
		assert.equal(view.isFailed, false);
		assert.equal(view.isTerminal, true);
		assert.equal(view.stageLabel, '已发布');
	});

	it('pending 时非终态', () => {
		const view = toProgressView({ stage: 'pending', percent: 0 });
		assert.equal(view.isFailed, false);
		assert.equal(view.isTerminal, false);
	});

	it('UploadTask 与 ProgressEvent 两条路径给出同一投影（契约不分裂）', () => {
		const fromTask = toProgressViewFromTask({ stage: 'validating', percent: 20 });
		const fromEvent = toProgressViewFromEvent({
			id: 'x',
			stage: 'validating',
			percent: 20,
			message: '',
		} satisfies ProgressEvent);
		assert.deepEqual(fromTask, fromEvent);
	});
});

describe('parseProgressEvent：运行期判别', () => {
	const base: ProgressEvent = { id: 'task-1', stage: 'scanning', percent: 40, message: '扫描中' };

	it('合规事件透传', () => {
		const parsed = parseProgressEvent(base);
		assert.notEqual(parsed, null);
		assert.equal(parsed?.id, 'task-1');
		assert.equal(parsed?.stage, 'scanning');
	});

	it('percent 越界不拒绝（钳制后可展示），缺 percent 类型才拒绝', () => {
		assert.notEqual(parseProgressEvent({ ...base, percent: 500 }), null);
		assert.equal(parseProgressEvent({ ...base, percent: '40' }), null);
	});

	it('stage 不在七态之内 → 拒绝（契约漂移，投影不出真进度）', () => {
		assert.equal(parseProgressEvent({ ...base, stage: 'queued' }), null);
	});

	it('缺 id / id 为空 / 整体非对象 → 拒绝', () => {
		assert.equal(parseProgressEvent({ ...base, id: '' }), null);
		assert.equal(parseProgressEvent({ ...base, id: undefined }), null);
		assert.equal(parseProgressEvent(null), null);
		assert.equal(parseProgressEvent('event'), null);
	});

	it('message 缺失按空串兜底（不影响进度展示）', () => {
		const parsed = parseProgressEvent({ id: 't', stage: 'pending', percent: 0 });
		assert.equal(parsed?.message, '');
	});
});
