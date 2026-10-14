/**
 * related.ts 单测（E01 交付物 3；RED → GREEN 由 E11 落地）。
 *
 * 运行：npm run test:unit（node --test + 类型剥离，零新增 npm 依赖）
 *
 * 本文件在 E11 实现 src/lib/related.ts 之前是 RED：
 * 每个用例都会走到「模块缺失 → assert.fail」。E11 落地后同一批用例转 GREEN，
 * 无需改动本文件。
 *
 * 为什么用**动态 import + 变量 specifier**，而不是顶层静态 import：
 *   1. 静态 import 一个不存在的模块，会让 node --test 在「加载/收集」阶段
 *      整体失败（ERR_MODULE_NOT_FOUND），那是「加载失败」不是「断言失败」——
 *      验收明确要求后者（每个用例各自报失败）。
 *   2. 变量 specifier（显式标注为 string）让 `astro check` 不做静态模块解析，
 *      否则 tsc 会因「找不到模块」报 TS2307，把 npm run check 弄红。
 *
 * 契约（E11 交付物 1，见 .kanban/E11.md）：
 *   relatedEntries<T extends { id: string; data: { tags: string[]; date: Date } }>(
 *     entries: T[], current: T, limit = 3,
 *   ): T[]
 *   —— 同集合条目中排除自身，按共享 tag 数降序、同分按 date 降序，取前 N；
 *      共享 0 个 tag 的不推荐（宁缺）。
 *
 * 测试数据全合成（AGENTS.md 铁律 4）。
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

/** 与 E11 泛型约束一致的合成条目形状。 */
interface SyntheticEntry {
	id: string;
	data: { tags: string[]; date: Date };
}

type RelatedEntries = <T extends SyntheticEntry>(entries: T[], current: T, limit?: number) => T[];

/** 变量而非字面量 specifier：阻止 tsc 静态解析未实现模块（见文件头说明 2）。 */
const RELATED_MODULE: string = '../../src/lib/related.ts';

async function loadRelatedEntries(): Promise<RelatedEntries> {
	try {
		const mod = (await import(RELATED_MODULE)) as { relatedEntries: RelatedEntries };
		return mod.relatedEntries;
	} catch (err) {
		assert.fail(
			`src/lib/related.ts 尚未实现（E11 交付物），本用例按 RED 失败。原始错误：${
				(err as Error).message
			}`,
		);
	}
}

/** 构造合成条目；date 用 YYYY-MM-DD 便于阅读。 */
function entry(id: string, tags: string[], date: string): SyntheticEntry {
	return { id, data: { tags, date: new Date(`${date}T00:00:00Z`) } };
}

describe('relatedEntries —— 排除自身', () => {
	it('结果不含当前条目', async () => {
		const relatedEntries = await loadRelatedEntries();
		const current = entry('self', ['a'], '2026-01-01');
		const others = [entry('x', ['a'], '2026-01-02'), entry('y', ['a'], '2026-01-03')];
		const result = relatedEntries([current, ...others], current);
		assert.equal(
			result.some((e) => e.id === 'self'),
			false,
		);
	});
});

describe('relatedEntries —— 按共享 tag 数降序', () => {
	it('共享 tag 多的排在前', async () => {
		const relatedEntries = await loadRelatedEntries();
		const current = entry('self', ['a', 'b', 'c'], '2026-01-01');
		const two = entry('two', ['a', 'b'], '2026-01-02');
		const one = entry('one', ['a'], '2026-01-03');
		const result = relatedEntries([current, one, two], current);
		assert.deepEqual(
			result.map((e) => e.id),
			['two', 'one'],
		);
	});

	it('共享 0 个 tag 的不推荐（宁缺）', async () => {
		const relatedEntries = await loadRelatedEntries();
		const current = entry('self', ['a'], '2026-01-01');
		const none = entry('none', ['z'], '2026-01-02');
		assert.deepEqual(relatedEntries([current, none], current), []);
	});

	it('完全无相关时返回空数组', async () => {
		const relatedEntries = await loadRelatedEntries();
		const current = entry('self', ['a'], '2026-01-01');
		assert.deepEqual(relatedEntries([current], current), []);
	});
});

describe('relatedEntries —— 同分按 date 降序', () => {
	it('共享 tag 数相同时，日期新的排在前', async () => {
		const relatedEntries = await loadRelatedEntries();
		const current = entry('self', ['a'], '2026-01-01');
		const older = entry('older', ['a'], '2026-01-02');
		const newer = entry('newer', ['a'], '2026-01-03');
		const result = relatedEntries([current, older, newer], current);
		assert.deepEqual(
			result.map((e) => e.id),
			['newer', 'older'],
		);
	});
});

describe('relatedEntries —— limit', () => {
	it('缺省 limit 为 3', async () => {
		const relatedEntries = await loadRelatedEntries();
		const current = entry('self', ['a'], '2026-01-01');
		const pool = Array.from({ length: 5 }, (_, i) => entry(`e${i}`, ['a'], `2026-01-0${i + 2}`));
		const result = relatedEntries([current, ...pool], current);
		assert.equal(result.length, 3);
	});

	it('显式 limit 生效', async () => {
		const relatedEntries = await loadRelatedEntries();
		const current = entry('self', ['a'], '2026-01-01');
		const pool = Array.from({ length: 5 }, (_, i) => entry(`e${i}`, ['a'], `2026-01-0${i + 2}`));
		const result = relatedEntries([current, ...pool], current, 2);
		assert.equal(result.length, 2);
	});

	it('候选不足 limit 时返回全部候选', async () => {
		const relatedEntries = await loadRelatedEntries();
		const current = entry('self', ['a'], '2026-01-01');
		const only = entry('only', ['a'], '2026-01-02');
		assert.equal(relatedEntries([current, only], current, 3).length, 1);
	});
});

describe('relatedEntries —— 不改动入参', () => {
	it('原数组顺序与内容保持不变', async () => {
		const relatedEntries = await loadRelatedEntries();
		const current = entry('self', ['a'], '2026-01-01');
		const one = entry('one', ['a'], '2026-01-02');
		const two = entry('two', ['a'], '2026-01-03');
		const input = [current, one, two];
		const snapshot = input.map((e) => e.id);
		relatedEntries(input, current);
		assert.deepEqual(
			input.map((e) => e.id),
			snapshot,
		);
	});
});
