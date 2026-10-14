/**
 * A10 队列行投影表驱动测试：按钮置灰、失败脱敏、摘要、运行期判别。
 *
 * 运行：node --test tools/admin/web/src/queue-view-model.test.ts
 *
 * 覆盖矩阵：
 *   - **按钮置灰**：7 个 Stage × {cancel, retry} 全组合（对齐 §3.4 与
 *     shared 的 canCancel/canRetry）——这是 A10 最容易被写错的一处
 *   - **失败脱敏**：10 个 ErrorCode 逐一映射；**带敏感 message 的 ApiError
 *     也绝不上屏**（前端不信服务端的纵深防御）；未知 code 走兜底
 *   - formatBytes 边界；percent 钳制；摘要文案
 *   - parseUploadTask / parseQueueState：契约漂移时不谎报进度
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
	actionsFor,
	CATEGORY_LABELS,
	clampQueuePercent,
	FAILURE_LABEL_BY_CODE,
	formatBytes,
	parseQueueState,
	parseUploadTask,
	stageLabelOf,
	toQueueRow,
	toQueueSummary,
	UNKNOWN_FAILURE_LABEL,
} from './queue-view-model.ts';
import {
	ALL_STAGES,
	DEFAULT_CONCURRENCY,
	ERROR_CATEGORY_BY_CODE,
	ERROR_CODES,
	type ApiError,
	type ErrorCode,
	type Stage,
	type UploadTask,
} from '../../shared/types.ts';

// ---------------------------------------------------------------------------
// 夹具工厂（合成数据，不含任何真实内容）
// ---------------------------------------------------------------------------

/** 造一个队列项；只覆盖本测试关心的字段，其余用合法占位。 */
function makeTask(overrides: Partial<UploadTask> = {}): UploadTask {
	const stamp = '2026-10-14T00:00:00.000Z';
	return {
		id: 'id-1',
		originalName: '合成文件.md',
		storedName: '11111111-2222-3333-4444-555555555555',
		size: 2048,
		extension: 'md',
		stage: 'pending',
		percent: 0,
		error: null,
		attempts: 0,
		findings: [],
		manifest: null,
		createdAt: stamp,
		updatedAt: stamp,
		...overrides,
	};
}

// ---------------------------------------------------------------------------
// 一、按钮置灰（§3.4）
// ---------------------------------------------------------------------------

describe('actionsFor：7 个 Stage 的取消/重试/发布置灰全组合', () => {
	// §3.4 权威表：取消 = ready 之前（pending/validating/scanning/converting）；
	// 重试 = 仅 failed；发布 = 仅 ready。ready/published 不可取消也不可重试，
	// 只有 ready 可发布。
	const expected: Readonly<Record<Stage, { cancel: boolean; retry: boolean; publish: boolean }>> = {
		pending: { cancel: true, retry: false, publish: false },
		validating: { cancel: true, retry: false, publish: false },
		scanning: { cancel: true, retry: false, publish: false },
		converting: { cancel: true, retry: false, publish: false },
		ready: { cancel: false, retry: false, publish: true },
		published: { cancel: false, retry: false, publish: false },
		failed: { cancel: false, retry: true, publish: false },
	};

	for (const stage of ALL_STAGES) {
		it(`${stage} → cancel=${expected[stage].cancel} retry=${expected[stage].retry} publish=${expected[stage].publish}`, () => {
			assert.deepEqual(actionsFor(stage), expected[stage]);
		});
	}

	it('与 shared 的 canCancel/canRetry/canPublish 逐态一致（不另写一份判断）', async () => {
		const shared = await import('../../shared/types.ts');
		for (const stage of ALL_STAGES) {
			assert.equal(actionsFor(stage).cancel, shared.canCancel(stage), `${stage} cancel 漂移`);
			assert.equal(actionsFor(stage).retry, shared.canRetry(stage), `${stage} retry 漂移`);
			assert.equal(actionsFor(stage).publish, shared.canPublish(stage), `${stage} publish 漂移`);
		}
	});
});

// ---------------------------------------------------------------------------
// 二、失败脱敏（本任务最关键的决策）
// ---------------------------------------------------------------------------

describe('FAILURE_LABEL_BY_CODE：10 个错误码全量覆盖', () => {
	it('ERROR_CODES 的每个成员都在这张表里（漏补即红灯）', () => {
		for (const code of ERROR_CODES) {
			assert.ok(Object.hasOwn(FAILURE_LABEL_BY_CODE, code), `错误码 ${code} 缺少前端展示文案`);
		}
	});

	it('分类表与 shared 的 ERROR_CATEGORY_BY_CODE 一致（不另写一份）', () => {
		for (const code of ERROR_CODES) {
			assert.equal(
				CATEGORY_LABELS[ERROR_CATEGORY_BY_CODE[code]] !== undefined,
				true,
				`分类 ${ERROR_CATEGORY_BY_CODE[code]}（来自 ${code}）缺少中文标签`,
			);
		}
	});

	it('每条文案都非空且不含占位符', () => {
		for (const code of ERROR_CODES) {
			const text = FAILURE_LABEL_BY_CODE[code];
			assert.ok(text.length > 0, `${code} 文案为空`);
			assert.ok(!text.includes('TODO'), `${code} 文案是占位符`);
		}
	});
});

describe('toQueueRow：失败项只显示脱敏原因，绝不渲染 message', () => {
	it('正常项没有 failure', () => {
		const row = toQueueRow(makeTask({ stage: 'ready', percent: 80 }));
		assert.equal(row.failure, null);
		assert.equal(row.actions.cancel, false);
	});

	it('失败项给出 code + category + 白名单文案', () => {
		const error: ApiError = {
			code: 'E_SCAN',
			category: 'pipeline',
			message: '扫描命中 3 处规则 secret-keyword',
		};
		const row = toQueueRow(makeTask({ stage: 'failed', percent: 40, error }));
		assert.notEqual(row.failure, null);
		assert.equal(row.failure?.code, 'E_SCAN');
		assert.equal(row.failure?.category, '流水线');
		// 文案来自白名单，不是服务端 message
		assert.equal(row.failure?.text, FAILURE_LABEL_BY_CODE.E_SCAN);
	});

	it('服务端 message 里塞敏感原文也到不了屏幕（纵深防御）', () => {
		// 模拟「服务端脱敏有 bug」：message 里带真实命中片段与本地路径。
		const leaky: ApiError = {
			code: 'E_POLICY',
			category: 'policy',
			message: '私有文件 C:\\Obsidian_知识库\\SAP知识\\内部凭证.md 含 password=Hu20011109',
		};
		const row = toQueueRow(makeTask({ stage: 'failed', percent: 40, error: leaky }));
		const rendered = JSON.stringify(row.failure);
		assert.ok(!rendered.includes('Hu20011109'), '敏感原文泄漏到了投影里');
		assert.ok(!rendered.includes('Obsidian'), '本地路径泄漏到了投影里');
		assert.ok(!rendered.includes('password'), '字段名泄漏到了投影里');
		assert.equal(row.failure?.text, FAILURE_LABEL_BY_CODE.E_POLICY);
	});

	it('未知错误码走兜底文案，不显示 message', () => {
		const unknown = {
			code: 'E_SOMETHING_NEW',
			category: 'state',
			message: '内部详情：栈跟踪 /var/xxx',
		} as unknown as ApiError;
		const row = toQueueRow(makeTask({ stage: 'failed', percent: 20, error: unknown }));
		assert.equal(row.failure?.code, 'E_SOMETHING_NEW');
		assert.equal(row.failure?.text, UNKNOWN_FAILURE_LABEL);
		assert.ok(!JSON.stringify(row.failure).includes('栈跟踪'));
	});

	it('10 个错误码逐一走查：文案全部来自白名单', () => {
		for (const code of ERROR_CODES) {
			const error: ApiError = {
				code: code as ErrorCode,
				category: ERROR_CATEGORY_BY_CODE[code],
				message: '不该上屏的服务端原文',
			};
			const row = toQueueRow(makeTask({ stage: 'failed', percent: 60, error }));
			assert.equal(row.failure?.text, FAILURE_LABEL_BY_CODE[code]);
			assert.ok(!JSON.stringify(row.failure).includes('不该上屏'));
		}
	});
});

// ---------------------------------------------------------------------------
// 三、其它投影
// ---------------------------------------------------------------------------

describe('formatBytes：人类可读大小', () => {
	const cases: readonly { readonly input: number; readonly want: string }[] = [
		{ input: 0, want: '0 B' },
		{ input: -5, want: '0 B' },
		{ input: 512, want: '512 B' },
		{ input: 1024, want: '1.0 KB' },
		{ input: 1536, want: '1.5 KB' },
		{ input: 2 * 1024 * 1024, want: '2.0 MB' },
		{ input: 10.5 * 1024 * 1024, want: '10.5 MB' },
		{ input: Number.NaN, want: '0 B' },
	];
	for (const c of cases) {
		it(`formatBytes(${c.input}) === ${c.want}`, () => {
			assert.equal(formatBytes(c.input), c.want);
		});
	}
});

describe('stageLabelOf：每个状态都有中文标签', () => {
	for (const stage of ALL_STAGES) {
		it(`${stage} → ${stageLabelOf(stage)}`, () => {
			assert.ok(stageLabelOf(stage).length > 0);
		});
	}
});

describe('clampQueuePercent：与进度层同一套钳制规则', () => {
	it('越界与非法值', () => {
		assert.equal(clampQueuePercent(-1), 0);
		assert.equal(clampQueuePercent(120), 100);
		assert.equal(clampQueuePercent(Number.NaN), 0);
		assert.equal(clampQueuePercent(43.4), 43);
	});
	it('percent 越界时 row 的文字与段填充都跟着钳（不出现 120%）', () => {
		const row = toQueueRow(makeTask({ stage: 'converting', percent: 999 }));
		assert.equal(row.percent, 100);
		assert.equal(row.percentText, '100%');
	});
});

describe('toQueueRow：其余字段', () => {
	it('原名/扩展名/大小/重试次数透传', () => {
		const row = toQueueRow(
			makeTask({ originalName: '合成图.png', extension: 'png', size: 1024 * 1024, attempts: 2 }),
		);
		assert.equal(row.originalName, '合成图.png');
		assert.equal(row.extension, 'png');
		assert.equal(row.sizeText, '1.0 MB');
		assert.equal(row.attempts, 2);
	});
});

describe('toQueueSummary：并发/容量摘要', () => {
	const state = {
		items: [
			makeTask({ id: 'a', stage: 'validating' }),
			makeTask({ id: 'b', stage: 'scanning' }),
			makeTask({ id: 'c', stage: 'failed' }),
			makeTask({ id: 'd', stage: 'published' }),
		],
		inFlight: 2,
		concurrency: DEFAULT_CONCURRENCY,
		capacity: 20,
	};

	it('默认并发 2（来自 shared 常量，不硬编码）', () => {
		const summary = toQueueSummary(state);
		assert.equal(summary.concurrency, 2);
		assert.ok(summary.text.includes('处理中 2/2'), summary.text);
		assert.ok(summary.text.includes('队列 4/20'), summary.text);
		assert.ok(summary.text.includes('失败 1'), summary.text);
	});

	it('无失败项时不显示失败段', () => {
		const summary = toQueueSummary({ ...state, items: [makeTask({ id: 'a', stage: 'ready' })] });
		assert.equal(summary.failed, 0);
		assert.ok(!summary.text.includes('失败'), summary.text);
	});

	it('并发数缺省/非法时回落 DEFAULT_CONCURRENCY', () => {
		assert.equal(toQueueSummary({ ...state, concurrency: 0 }).concurrency, DEFAULT_CONCURRENCY);
		assert.equal(
			toQueueSummary({ ...state, concurrency: Number.NaN }).concurrency,
			DEFAULT_CONCURRENCY,
		);
	});
});

// ---------------------------------------------------------------------------
// 四、运行期判别（服务端响应是 JSON，编译期类型在运行期不存在）
// ---------------------------------------------------------------------------

describe('parseUploadTask：结构判别与保守兜底', () => {
	it('合规对象透传', () => {
		const parsed = parseUploadTask(makeTask({ stage: 'converting', percent: 60 }));
		assert.equal(parsed?.stage, 'converting');
		assert.equal(parsed?.percent, 60);
	});

	it('缺 id 即拒绝（无法定位是哪一项）', () => {
		assert.equal(parseUploadTask({ ...makeTask(), id: '' }), null);
		assert.equal(parseUploadTask({ stage: 'pending' }), null);
	});

	it('未知 stage 回落 pending（不谎报成某个已知态）', () => {
		const parsed = parseUploadTask({ ...makeTask(), stage: 'queued' });
		assert.equal(parsed?.stage, 'pending');
	});

	it('percent 越界钳制；非数字回落 0', () => {
		assert.equal(parseUploadTask({ ...makeTask(), percent: 500 })?.percent, 100);
		assert.equal(parseUploadTask({ ...makeTask(), percent: '60' })?.percent, 0);
	});

	it('原名缺失给占位（不显示 undefined）', () => {
		const parsed = parseUploadTask({ ...makeTask(), originalName: undefined });
		assert.equal(parsed?.originalName, '(未命名)');
	});

	it('error 不是对象时按「没有错误」处理', () => {
		assert.equal(parseUploadTask({ ...makeTask(), error: 'boom' })?.error, null);
		assert.equal(parseUploadTask({ ...makeTask(), error: null })?.error, null);
	});
});

describe('parseQueueState：快照判别', () => {
	it('合规快照透传', () => {
		const state = parseQueueState({
			items: [makeTask({ id: 'a' })],
			inFlight: 1,
			concurrency: 2,
			capacity: 20,
			maxFilesPerRequest: 5,
			updatedAt: '2026-10-14T00:00:00.000Z',
		});
		assert.notEqual(state, null);
		assert.equal(state?.items.length, 1);
		assert.equal(state?.concurrency, 2);
	});

	it('items 不是数组即拒绝', () => {
		assert.equal(parseQueueState({ items: 'nope' }), null);
		assert.equal(parseQueueState({}), null);
		assert.equal(parseQueueState(null), null);
	});

	it('任一 item 不合法 → 整体拒绝（不渲染半份队列）', () => {
		assert.equal(parseQueueState({ items: [makeTask({ id: 'ok' }), { stage: 'pending' }] }), null);
	});

	it('缺 concurrency 时回落默认 2', () => {
		const state = parseQueueState({ items: [] });
		assert.equal(state?.concurrency, DEFAULT_CONCURRENCY);
		assert.equal(state?.items.length, 0);
	});
});
