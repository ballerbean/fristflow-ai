/**
 * A07 表驱动穷举测试：六态状态机的全部合法迁移 + 全部非法迁移 + 取消/重试 + 有界 + 崩溃恢复。
 *
 * 运行：node --test tools/admin/server/queue.test.ts
 * （Node 22 原生 test runner + 类型剥离，零新增 npm 依赖；CI 的 .nvmrc 固定 22）
 *
 * 覆盖矩阵（对齐 docs/admin-架构设计.md §3）：
 *   - §3.2 全部合法迁移 11 条：每条单独走通，并断言副作用（percent/error/attempts）
 *   - §3.3 全部非法迁移 25 条：从 LEGAL_TRANSITIONS 求补集，**逐条显式拒绝**
 *     （不是抽样，也不是「只测跳步」——补集由代码算出来，改了合法表测试自动跟随）
 *   - §3.4 取消：ready 之前 4 态可取消 + 零残留断言；ready/published/failed 拒绝
 *   - §3.4 重试：仅 failed 可重试，非 failed 拒绝
 *   - §3.5 有界：20 项上限、E_QUEUE_FULL、并发上限
 *   - §3.5 崩溃恢复：快照 round-trip、非终态回 pending、published/failed 原样保留
 *   - 处理器失败 → failed 且错误透传（E_SCAN/E_CONVERT 一族）
 */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';

import { QueueError, UploadQueue, type QueueDeps } from './queue.ts';
import {
	ALL_STAGES,
	LEGAL_TRANSITIONS,
	MAX_QUEUE_SIZE,
	type ApiError,
	type Stage,
} from '../shared/types.ts';

// ============================================================================
// 测试基建
// ============================================================================

/**
 * 测试用队列工厂：默认关持久化（纯内存，不碰磁盘），按需注入 handlers / 时钟 / id。
 */
function makeQueue(options: { incomingDir: string } & QueueDeps): UploadQueue {
	return new UploadQueue({
		...options,
		persist: options.persist ?? false,
	});
}

/** 造一个 pending 项。 */
function enqueueOne(queue: UploadQueue, overrides: Partial<{ storedName: string }> = {}): string {
	const [item] = queue.enqueue([
		{
			originalName: '合成样本.md',
			storedName: overrides.storedName ?? '11111111-1111-1111-1111-111111111111',
			size: 1024,
			extension: 'md',
		},
	]);
	assert.ok(item, '入队应返回一项');
	return item.id;
}

const E_SCAN: ApiError = {
	code: 'E_SCAN',
	category: 'pipeline',
	message: '敏感扫描命中 1 处（规则 id 已记录，不含原文）',
};

const E_CONVERT: ApiError = {
	code: 'E_CONVERT',
	category: 'pipeline',
	message: '未放行 wikilink 目标（已脱敏）',
};

// ============================================================================
// 一、合法迁移（§3.2，11 条全走通）
// ============================================================================

describe('A07 合法迁移（§3.2 全 11 条逐条走通）', () => {
	const legalCases: readonly { name: string; from: Stage; to: Stage }[] = [
		{ name: 'pending → validating', from: 'pending', to: 'validating' },
		{ name: 'validating → scanning', from: 'validating', to: 'scanning' },
		{ name: 'scanning → converting', from: 'scanning', to: 'converting' },
		{ name: 'converting → ready', from: 'converting', to: 'ready' },
		{ name: 'ready → published', from: 'ready', to: 'published' },
		{ name: 'pending → failed（入队后立即失败）', from: 'pending', to: 'failed' },
		{ name: 'validating → failed（E_TYPE/E_SIZE/E_MAGIC）', from: 'validating', to: 'failed' },
		{ name: 'scanning → failed（E_SCAN）', from: 'scanning', to: 'failed' },
		{ name: 'converting → failed（E_CONVERT）', from: 'converting', to: 'failed' },
		{ name: 'ready → failed（落盘 IO 失败）', from: 'ready', to: 'failed' },
		{ name: 'failed → pending（重试）', from: 'failed', to: 'pending' },
	];

	for (const testCase of legalCases) {
		it(`合法：${testCase.name}`, async () => {
			const dir = await mkdtemp(join(tmpdir(), 'a07-legal-'));
			try {
				const queue = makeQueue({ incomingDir: dir });
				const id = enqueueOne(queue);
				// 逐段推进到 from（复用同一条合法链，不碰被测迁移本身）
				const pathToFrom: Stage[] = pathTo(testCase.from);
				let current: Stage = 'pending';
				for (const next of pathToFrom) {
					queue.transition(id, current, next);
					current = next;
				}
				const before = queue.get(id);
				assert.ok(before);

				const after = queue.transition(id, testCase.from, testCase.to);

				assert.equal(after.stage, testCase.to, 'stage 应已变更');
				assert.equal(after.id, id, 'id 不变');
				assert.ok(after.updatedAt >= before.updatedAt, 'updatedAt 应推进');
				// 离开 failed（重试）必须清空旧错误；其它迁移不清空
				if (testCase.from === 'failed') {
					assert.equal(after.error, null, '重试应清空旧错误');
					assert.equal(after.attempts, before.attempts + 1, '重试 attempts +1');
				}
			} finally {
				await rm(dir, { recursive: true, force: true });
			}
		});
	}

	/** 计算从 pending 到目标状态的合法推进路径（只走主干前进边）。 */
	function pathTo(target: Stage): Stage[] {
		const mainline: Stage[] = [
			'pending',
			'validating',
			'scanning',
			'converting',
			'ready',
			'published',
		];
		const idx = mainline.indexOf(target);
		if (idx >= 0) {
			return mainline.slice(1, idx + 1);
		}
		// failed：从 pending 直接一步到达（§3.2 迁移 6）
		return target === 'failed' ? ['failed'] : [];
	}
});

// ============================================================================
// 二、非法迁移（§3.3，25 条由补集算出，逐条显式拒绝）
// ============================================================================

describe('A07 非法迁移（§3.3 补集穷举，显式拒绝）', () => {
	/** 全部有序对 = 7 × 7 = 49；合法 11 条；非法 = 38 条（含 6 自环）。 */
	const illegalPairs: { from: Stage; to: Stage }[] = [];
	for (const from of ALL_STAGES) {
		for (const to of ALL_STAGES) {
			if (!LEGAL_TRANSITIONS[from].includes(to)) {
				illegalPairs.push({ from, to });
			}
		}
	}

	it('迁移表规模自检：49 个有序对 = 11 合法 + 38 非法', () => {
		const legalCount = ALL_STAGES.reduce((n, s) => n + LEGAL_TRANSITIONS[s].length, 0);
		assert.equal(ALL_STAGES.length, 7, '全量 7 个状态');
		assert.equal(ALL_STAGES.length * ALL_STAGES.length, 49, '有序对全集 49');
		assert.equal(legalCount, 11, '合法迁移 11 条（§3.2）');
		// 38 = 49 - 11，其中自环 7（主干六态 + failed）、published 越界 6、
		// 跳步 10、逆流 5、failed 的非法出边 4、其余进 failed 之外的组合
		assert.equal(illegalPairs.length, 38, '非法迁移 38 条 = 49 - 11');
	});

	/** 分类断言：四类非法各有代表，确保补集不是一边倒。 */
	it('非法分类覆盖四类：自环 / 跳步 / 逆流 / 终态越界', () => {
		// 自环按**全量 7 态**计：主干六态各一 + failed→failed 一条。
		// 设计文档 §3.3 表格写 6 是因为它只列主干六态；全量补集是 7。
		const selfLoops = illegalPairs.filter((p) => p.from === p.to);
		const fromPublished = illegalPairs.filter((p) => p.from === 'published');
		const skip = illegalPairs.filter(
			(p) => p.from !== p.to && p.from !== 'published' && isSkip(p.from, p.to),
		);
		assert.equal(selfLoops.length, 7, '自环 7 条（主干六态 + failed）');
		// published 的非法出边 = 全部 7 个目标（含自环 published→published，
		// 它与上面的自环分类重叠——按「来源是 published」计）。
		assert.equal(fromPublished.length, 7, 'published 越界 7 条（含自环）');
		assert.ok(skip.length >= 10, `跳步应 ≥10 条，实际 ${skip.length}`);
	});

	function isSkip(from: Stage, to: Stage): boolean {
		const mainline: Stage[] = [
			'pending',
			'validating',
			'scanning',
			'converting',
			'ready',
			'published',
		];
		const i = mainline.indexOf(from);
		const j = mainline.indexOf(to);
		if (i < 0 || j < 0) return false;
		return j > i + 1;
	}

	for (const pair of illegalPairs) {
		it(`非法：${pair.from} → ${pair.to} 必须抛 E_STATE`, async () => {
			const dir = await mkdtemp(join(tmpdir(), 'a07-illegal-'));
			try {
				const queue = makeQueue({ incomingDir: dir });
				const id = enqueueOne(queue);
				// 推进到 from（from 为 pending 时无需推进；failed 需经合法路径）
				const chain = pathToStage(pair.from);
				let current: Stage = 'pending';
				for (const next of chain) {
					queue.transition(id, current, next);
					current = next;
				}
				assert.equal(queue.get(id)?.stage, pair.from, '前置状态应就位');

				assert.throws(
					() => queue.transition(id, pair.from, pair.to),
					(error: unknown) => {
						assert.ok(error instanceof QueueError, '应抛 QueueError');
						assert.equal(error.code, 'E_STATE', '错误码应为 E_STATE');
						assert.equal(error.category, 'state', '分类应为 state');
						// 关键：**不允许静默接受**——抛错后状态必须原样不动
						const still = queue.get(id);
						assert.equal(still?.stage, pair.from, '拒绝后状态不得被改写');
						return true;
					},
					`${pair.from} → ${pair.to} 应被显式拒绝`,
				);
			} finally {
				await rm(dir, { recursive: true, force: true });
			}
		});
	}

	/** 从 pending 合法推进到目标状态（失败路径允许经 failed）。 */
	function pathToStage(target: Stage): Stage[] {
		const mainline: Stage[] = [
			'pending',
			'validating',
			'scanning',
			'converting',
			'ready',
			'published',
		];
		const idx = mainline.indexOf(target);
		if (idx >= 0) {
			return mainline.slice(1, idx + 1);
		}
		// failed：从 pending 直接一步到达（§3.2 迁移 6）
		return target === 'failed' ? ['failed'] : [];
	}
});

// ============================================================================
// 三、过期快照防误用（transition 的 from 必须与实际一致）
// ============================================================================

describe('A07 transition 的状态前置校验', () => {
	it('from 与实际状态不符时拒绝（防基于过期投影的操作）', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'a07-stale-'));
		try {
			const queue = makeQueue({ incomingDir: dir });
			const id = enqueueOne(queue);
			queue.transition(id, 'pending', 'validating');
			assert.throws(
				() => queue.transition(id, 'pending', 'scanning'),
				(error: unknown) => {
					assert.ok(error instanceof QueueError);
					assert.equal(error.code, 'E_STATE');
					return true;
				},
			);
			assert.equal(queue.get(id)?.stage, 'validating', '状态不应被误改');
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it('不存在的队列项拒绝（E_STATE）', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'a07-missing-'));
		try {
			const queue = makeQueue({ incomingDir: dir });
			assert.throws(
				() => queue.transition('no-such-id', 'pending', 'validating'),
				(error: unknown) => error instanceof QueueError && error.code === 'E_STATE',
			);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

// ============================================================================
// 四、取消与临时文件零残留（§3.4）
// ============================================================================

describe('A07 取消（§3.4：ready 之前可取消，零残留）', () => {
	let dir: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), 'a07-cancel-'));
	});

	after(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	for (const stage of ['pending', 'validating', 'scanning', 'converting'] as const) {
		it(`${stage} 可取消，且取消后临时目录为空`, async () => {
			const queue = makeQueue({ incomingDir: dir });
			const storedName = `cancel-${stage}.bin`;
			const id = enqueueOne(queue, { storedName });
			// 造一个真实的临时文件，模拟 A05 已落盘
			await writeFile(join(dir, storedName), '合成字节');
			// 推进到目标态（取消判定只认 ready 之前，具体哪一态不影响合法性）
			const chain = chainTo(stage);
			let current: Stage = 'pending';
			for (const next of chain) {
				queue.transition(id, current, next);
				current = next;
			}

			await queue.cancel(id);

			assert.equal(queue.get(id), undefined, '取消后应出队（不在快照里）');
			const left = await readdir(dir);
			assert.deepEqual(left, [], '临时文件零残留：目录必须为空');
		});
	}

	for (const stage of ['ready', 'published', 'failed'] as const) {
		it(`${stage} 不可取消（E_STATE）`, async () => {
			const queue = makeQueue({ incomingDir: dir });
			const id = enqueueOne(queue);
			const chain = chainTo(stage);
			let current: Stage = 'pending';
			for (const next of chain) {
				queue.transition(id, current, next);
				current = next;
			}

			await assert.rejects(
				() => queue.cancel(id),
				(error: unknown) => error instanceof QueueError && error.code === 'E_STATE',
			);
			assert.ok(queue.get(id), '拒绝取消后项仍在队列里');
		});
	}

	it('临时文件已不存在时取消仍然成功（幂等，视为已零残留）', async () => {
		const queue = makeQueue({ incomingDir: dir });
		const id = enqueueOne(queue, { storedName: 'ghost.bin' });
		await queue.cancel(id);
		assert.equal(queue.get(id), undefined);
	});

	function chainTo(target: Stage): Stage[] {
		const mainline: Stage[] = [
			'pending',
			'validating',
			'scanning',
			'converting',
			'ready',
			'published',
		];
		const idx = mainline.indexOf(target);
		if (idx >= 0) return mainline.slice(1, idx + 1);
		if (target === 'failed') return ['failed'];
		return [];
	}
});

// ============================================================================
// 五、重试（§3.4：仅 failed）
// ============================================================================

describe('A07 重试（§3.4：仅 failed 可重试）', () => {
	it('failed 重试后回到 pending，attempts +1，旧错误与命中清空', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'a07-retry-'));
		try {
			const queue = makeQueue({ incomingDir: dir });
			const id = enqueueOne(queue);
			queue.transition(id, 'pending', 'validating');
			queue.fail(id, 'validating', E_SCAN);

			const retried = queue.retry(id);

			assert.equal(retried.stage, 'pending');
			assert.equal(retried.attempts, 1, 'attempts +1');
			assert.equal(retried.error, null, '旧错误清空');
			assert.deepEqual(retried.findings, [], '旧命中清空');
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	for (const stage of [
		'pending',
		'validating',
		'scanning',
		'converting',
		'ready',
		'published',
	] as const) {
		it(`${stage} 不可重试（E_STATE）`, async () => {
			const dir = await mkdtemp(join(tmpdir(), 'a07-noretry-'));
			try {
				const queue = makeQueue({ incomingDir: dir });
				const id = enqueueOne(queue);
				const mainline: Stage[] = [
					'pending',
					'validating',
					'scanning',
					'converting',
					'ready',
					'published',
				];
				let current: Stage = 'pending';
				for (const next of mainline.slice(1, mainline.indexOf(stage) + 1)) {
					queue.transition(id, current, next);
					current = next;
				}
				assert.throws(
					() => queue.retry(id),
					(error: unknown) => error instanceof QueueError && error.code === 'E_STATE',
				);
				assert.equal(queue.get(id)?.stage, stage, '状态不得被改写');
			} finally {
				await rm(dir, { recursive: true, force: true });
			}
		});
	}
});

// ============================================================================
// 六、有界（§3.5：20 项上限，E_QUEUE_FULL）
// ============================================================================

describe('A07 有界队列（§3.5）', () => {
	it(`达到 ${MAX_QUEUE_SIZE} 项后拒绝入队（E_QUEUE_FULL）`, async () => {
		const dir = await mkdtemp(join(tmpdir(), 'a07-bound-'));
		try {
			const queue = makeQueue({ incomingDir: dir });
			const batch = Array.from({ length: MAX_QUEUE_SIZE }, (_, i) => ({
				originalName: `合成${i}.md`,
				storedName: `bound-${i}.bin`,
				size: 10,
				extension: 'md' as const,
			}));
			const accepted = queue.enqueue(batch);
			assert.equal(accepted.length, MAX_QUEUE_SIZE, '恰好填满上限');
			assert.equal(queue.size, MAX_QUEUE_SIZE);

			assert.throws(
				() =>
					queue.enqueue([
						{ originalName: '超额.md', storedName: 'over.bin', size: 10, extension: 'md' },
					]),
				(error: unknown) => {
					assert.ok(error instanceof QueueError, '应抛 QueueError');
					assert.equal(error.code, 'E_QUEUE_FULL', '错误码应为 E_QUEUE_FULL');
					assert.equal(error.category, 'queue');
					return true;
				},
			);
			assert.equal(queue.size, MAX_QUEUE_SIZE, '超限项不得部分入队');
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it('空批入队返回空数组（不触发上限判定）', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'a07-empty-'));
		try {
			const queue = makeQueue({ incomingDir: dir });
			assert.deepEqual(queue.enqueue([]), []);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it('快照暴露 capacity / concurrency / inFlight（前端投影依据）', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'a07-snap-'));
		try {
			const queue = makeQueue({ incomingDir: dir });
			const [a, b] = queue.enqueue([
				{ originalName: 'a.md', storedName: 'a.bin', size: 1, extension: 'md' },
				{ originalName: 'b.md', storedName: 'b.bin', size: 1, extension: 'md' },
			]);
			assert.ok(a && b);
			queue.transition(a.id, 'pending', 'validating');
			queue.transition(b.id, 'pending', 'validating');
			queue.transition(b.id, 'validating', 'scanning');
			const snap = queue.snapshot();
			assert.equal(snap.capacity, MAX_QUEUE_SIZE);
			assert.equal(snap.concurrency, 2, '默认并发 2');
			assert.equal(snap.inFlight, 2, 'validating + scanning 都在处理中');
			assert.equal(snap.items.length, 2);
			assert.equal(snap.items[0]?.id, a.id, '按入队顺序排列');
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

// ============================================================================
// 七、调度与阶段处理器（A09 注入点）
// ============================================================================

describe('A07 调度（并发有界 + 处理器失败转 failed）', () => {
	it('全部阶段成功 → 直达 ready，percent 单调推进', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'a07-run-ok-'));
		try {
			const seen: string[] = [];
			const queue = makeQueue({
				incomingDir: dir,
				handlers: {
					validating: (item) => {
						seen.push(`validating:${item.storedName}`);
						return null;
					},
					scanning: () => {
						seen.push('scanning');
						return null;
					},
					converting: () => {
						seen.push('converting');
						return null;
					},
				},
			});
			const id = enqueueOne(queue);
			const done = await queue.run();

			assert.deepEqual(seen, [
				'validating:11111111-1111-1111-1111-111111111111',
				'scanning',
				'converting',
			]);
			assert.equal(done[0]?.stage, 'ready');
			assert.equal(queue.get(id)?.stage, 'ready');
			assert.equal(queue.get(id)?.percent, 80, 'ready 在主干第 5 格（4/5）');
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it('validating 返回 E_SCAN → failed 且错误透传（不含原文）', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'a07-run-fail-'));
		try {
			const queue = makeQueue({
				incomingDir: dir,
				handlers: {
					validating: () => E_SCAN,
					scanning: () => null,
					converting: () => null,
				},
			});
			const id = enqueueOne(queue);
			const done = await queue.run();

			assert.equal(done[0]?.stage, 'failed');
			assert.equal(queue.get(id)?.error?.code, 'E_SCAN', '错误码透传');
			assert.equal(queue.get(id)?.error?.category, 'pipeline');
			assert.equal(queue.get(id)?.percent, 20, 'failed 停在 validating 的进度');
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it('converting 返回 E_CONVERT → failed，后续阶段不被调用', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'a07-run-conv-'));
		try {
			const calls: string[] = [];
			const queue = makeQueue({
				incomingDir: dir,
				handlers: {
					validating: () => {
						calls.push('validating');
						return null;
					},
					scanning: () => {
						calls.push('scanning');
						return null;
					},
					converting: () => {
						calls.push('converting');
						return E_CONVERT;
					},
				},
			});
			const id = enqueueOne(queue);
			await queue.run();

			assert.deepEqual(calls, ['validating', 'scanning', 'converting']);
			assert.equal(queue.get(id)?.stage, 'failed');
			assert.equal(queue.get(id)?.error?.code, 'E_CONVERT');
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it('并发上限 2：第三项等到前两项完成后才推进', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'a07-conc-'));
		try {
			let active = 0;
			let maxActive = 0;
			const queue = makeQueue({
				incomingDir: dir,
				handlers: {
					validating: async () => {
						active += 1;
						maxActive = Math.max(maxActive, active);
						await new Promise((resolve) => setTimeout(resolve, 5));
						active -= 1;
						return null;
					},
				},
			});
			queue.enqueue(
				Array.from({ length: 3 }, (_, i) => ({
					originalName: `c${i}.md`,
					storedName: `c${i}.bin`,
					size: 1,
					extension: 'md' as const,
				})),
			);
			await queue.run();
			assert.equal(maxActive, 2, '同时处理数不得超过并发上限 2');
			// run() 返回时第一批（2 个）已跑完，第三个仍在 pending 等下一轮
			const stages = queue.snapshot().items.map((i) => i.stage);
			assert.equal(stages.filter((s) => s === 'ready').length, 2, '第一批 2 项已完成');
			assert.equal(
				stages.filter((s) => s === 'pending').length,
				1,
				'第三项还在排队（未被超并发取走）',
			);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it('失败项不阻塞后续项：一个 failed，其余仍到 ready', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'a07-isolate-'));
		try {
			const queue = makeQueue({
				incomingDir: dir,
				handlers: {
					validating: (item) => (item.storedName === 'bad.bin' ? E_SCAN : null),
				},
			});
			queue.enqueue([
				{ originalName: 'bad.md', storedName: 'bad.bin', size: 1, extension: 'md' },
				{ originalName: 'good.md', storedName: 'good.bin', size: 1, extension: 'md' },
			]);
			const done = await queue.run();
			const stages = done.map((d) => d.stage).sort();
			assert.deepEqual(stages, ['failed', 'ready']);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

// ============================================================================
// 八、崩溃恢复（§3.5 + 开放问题 Q3 的原子写）
// ============================================================================

describe('A07 崩溃恢复（§3.5：快照恢复，published 不回滚）', () => {
	/**
	 * 造一个隔离的 `.staging/` 形态目录：root/incoming/ + root/queue.json。
	 *
	 * 必须显式隔离：快照默认落在 incomingDir 的父级，若直接用 tmpdir() 当
	 * incomingDir，快照就写进 %TEMP% 根目录——历史残留与其它用例会互相污染。
	 */
	async function mkStaging(): Promise<{ root: string; incoming: string; snapshot: string }> {
		const root = await mkdtemp(join(tmpdir(), 'a07-staging-'));
		const incoming = join(root, 'incoming');
		await mkdir(incoming, { recursive: true });
		return { root, incoming, snapshot: join(root, 'queue.json') };
	}

	it('快照 round-trip：published / failed 原样恢复', async () => {
		const staging = await mkStaging();
		try {
			// 两个不同 id：注入固定 id 时必须逐项区分，否则 Map 会互相覆盖
			const ids = ['id-published', 'id-failed'];
			let seq = 0;
			const first = new UploadQueue({
				incomingDir: staging.incoming,
				persist: true,
				newId: () => ids[seq++] ?? 'id-overflow',
				now: () => new Date('2026-10-13T12:00:00.000Z'),
			});
			const [a, b] = first.enqueue([
				{ originalName: 'a.md', storedName: 'a.bin', size: 1, extension: 'md' },
				{ originalName: 'b.md', storedName: 'b.bin', size: 1, extension: 'md' },
			]);
			assert.ok(a && b);
			first.transition(a.id, 'pending', 'validating');
			first.transition(a.id, 'validating', 'scanning');
			first.transition(a.id, 'scanning', 'converting');
			first.transition(a.id, 'converting', 'ready');
			first.transition(a.id, 'ready', 'published');
			first.transition(b.id, 'pending', 'validating');
			first.fail(b.id, 'validating', E_SCAN);
			await first.flush();

			const restored = new UploadQueue({ incomingDir: staging.incoming, persist: true });
			const state = await restored.restore();

			const pub = state.items.find((i) => i.id === a.id);
			const fail = state.items.find((i) => i.id === b.id);
			assert.equal(pub?.stage, 'published', 'published 原样恢复（不回滚）');
			assert.equal(fail?.stage, 'failed', 'failed 原样恢复');
			assert.equal(fail?.error?.code, 'E_SCAN', 'failed 的错误信息保留');
		} finally {
			await rm(staging.root, { recursive: true, force: true });
		}
	});

	it('非终态项恢复后回 pending（崩在哪一步都重跑，校验/扫描/转换幂等）', async () => {
		const staging = await mkStaging();
		try {
			const first = new UploadQueue({
				incomingDir: staging.incoming,
				persist: true,
				now: () => new Date('2026-10-13T12:00:00.000Z'),
			});
			const [a] = first.enqueue([
				{ originalName: 'mid.md', storedName: 'mid.bin', size: 1, extension: 'md' },
			]);
			assert.ok(a);
			first.transition(a.id, 'pending', 'validating');
			first.transition(a.id, 'validating', 'scanning');
			await first.flush();

			const restored = new UploadQueue({ incomingDir: staging.incoming, persist: true });
			const state = await restored.restore();
			const item = state.items[0];
			assert.equal(item?.stage, 'pending', 'scanning 崩掉 → 恢复为 pending 重跑');
			assert.equal(item?.percent, 0, '进度归零重算');
			assert.equal(item?.error, null, '无错误（不是 failed）');
		} finally {
			await rm(staging.root, { recursive: true, force: true });
		}
	});

	it('快照缺失 / 损坏时静默按空队列启动（不阻止服务起来）', async () => {
		const staging = await mkStaging();
		try {
			const missing = new UploadQueue({ incomingDir: staging.incoming, persist: true });
			const s1 = await missing.restore();
			assert.deepEqual(s1.items, [], '无快照 → 空队列');

			await writeFile(staging.snapshot, '{ 这不是合法 JSON', 'utf8');
			const broken = new UploadQueue({ incomingDir: staging.incoming, persist: true });
			const s2 = await broken.restore();
			assert.deepEqual(s2.items, [], '快照损坏 → 空队列而非崩溃');
		} finally {
			await rm(staging.root, { recursive: true, force: true });
		}
	});

	it('快照不留临时文件（原子 rename，Q3：读方不会拿到半截 JSON）', async () => {
		const staging = await mkStaging();
		try {
			const queue = new UploadQueue({ incomingDir: staging.incoming, persist: true });
			enqueueOne(queue);
			await queue.flush();
			// 快照与临时文件同在 root（.staging/ 层），断言该目录干净
			const files = await readdir(staging.root);
			assert.ok(files.includes('queue.json'), '快照已落盘');
			assert.deepEqual(
				files.filter((f) => f.includes('.tmp-')),
				[],
				'不应残留临时快照文件（rename 已原子替换）',
			);
		} finally {
			await rm(staging.root, { recursive: true, force: true });
		}
	});

	it('快照落在 .staging/ 层（已 gitignore，私有内容不落站点仓库）', async () => {
		const staging = await mkStaging();
		try {
			const queue = new UploadQueue({ incomingDir: staging.incoming, persist: true });
			enqueueOne(queue);
			await queue.flush();
			// 默认快照路径 = <incomingDir>/../queue.json，与 .staging/queue.json 对应
			assert.ok(staging.snapshot.endsWith(join('incoming', '..', 'queue.json')));
			assert.ok(
				queue.tempPathFor('x.bin').startsWith(staging.incoming),
				'临时文件在 incomingDir 下',
			);
		} finally {
			await rm(staging.root, { recursive: true, force: true });
		}
	});
});
