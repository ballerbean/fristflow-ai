/**
 * editor.ts 单测（A11 硬约束「前端 + 服务端双校验」的服务端一半）。
 *
 * 运行：node --test tools/admin/server/editor.test.ts
 * （Node 22 原生 test runner + 类型剥离，零新增 npm 依赖）
 *
 * 覆盖矩阵：
 *   - 结构判别：非对象 / 缺 draft / 字段类型错 → 拒绝
 *   - 与前端**同一份**规则：validateDraft 的结论在服务端复现
 *   - deny-by-default：布尔字段缺省按最严值补（publish=false、draft=true）
 *   - **不信任前端传来的 markdown**：返回的 markdown 由 draft 重新序列化
 *   - 序列化输出不含 reviewed/slug/route（公开产物干净）
 *   - fixture 全合成数据（AGENTS.md 铁律 4）
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { handleEditorSave } from './editor.ts';
import type { ManifestDraft } from '../shared/types.ts';

/** 一份合法的合成草稿。 */
function validDraft(): ManifestDraft {
	return {
		title: '合成示例标题',
		date: '2026-10-13',
		type: 'note',
		summary: '合成摘要，仅用于测试。',
		tags: ['合成', '测试'],
		publish: false,
		draft: true,
		reviewed: false,
		slug: 'synthetic-note',
		route: '/notes/synthetic-note',
	};
}

describe('请求体结构判别', () => {
	it('非对象请求体被拒', () => {
		for (const bad of [null, undefined, 42, 'text', true, []]) {
			const result = handleEditorSave(bad);
			assert.equal(result.ok, false);
			assert.equal(result.markdown, null);
		}
	});

	it('缺 draft 字段被拒', () => {
		assert.equal(handleEditorSave({}).ok, false);
		assert.equal(handleEditorSave({ draft: null }).ok, false);
		assert.equal(handleEditorSave({ draft: 'x' }).ok, false);
	});

	it('draft 字段类型错被拒', () => {
		const bad = { draft: { ...validDraft(), title: 42 } };
		assert.equal(handleEditorSave(bad).ok, false);
		const badTags = { draft: { ...validDraft(), tags: 'not-array' } };
		assert.equal(handleEditorSave(badTags).ok, false);
		const badTagItem = { draft: { ...validDraft(), tags: [1, 2] } };
		assert.equal(handleEditorSave(badTagItem).ok, false);
	});
});

describe('服务端双校验（与前端同一份规则）', () => {
	it('合法草稿通过并返回序列化后的 markdown', () => {
		const result = handleEditorSave({ draft: validDraft() });
		assert.equal(result.ok, true);
		assert.notEqual(result.markdown, null);
		assert.match(result.markdown ?? '', /^---\ntitle: "合成示例标题"\n/);
	});

	it('缺字段/类型错 → 拒绝且给出字段级错误', () => {
		const result = handleEditorSave({
			draft: { ...validDraft(), title: '', date: 'bad', slug: '..' },
		});
		assert.equal(result.ok, false);
		const fields = result.errors.map((e) => e.field);
		assert.equal(fields.includes('title'), true);
		assert.equal(fields.includes('date'), true);
		assert.equal(fields.includes('slug'), true);
	});

	it('未 reviewed 而 publish=true 被拒（deny-by-default）', () => {
		const result = handleEditorSave({ draft: { ...validDraft(), publish: true } });
		assert.equal(result.ok, false);
		assert.equal(
			result.errors.some((e) => e.field === 'reviewed'),
			true,
		);
	});

	it('错误文案绝不含用户输入的原文', () => {
		const result = handleEditorSave({
			draft: { ...validDraft(), title: '', date: 'bad', slug: '..' },
		});
		for (const error of result.errors) {
			assert.equal(error.message.includes('..'), false, error.message);
		}
	});
});

describe('deny-by-default 的缺省补齐', () => {
	it('布尔字段缺失时按最严值补', () => {
		// 构造一个不含 publish/draft/reviewed 的 draft（前端漏传）
		const partial = {
			title: '合成示例标题',
			date: '2026-10-13',
			type: 'note',
			summary: '合成摘要，仅用于测试。',
			tags: ['合成'],
			slug: 'synthetic-note',
			route: '/notes/synthetic-note',
		};
		const result = handleEditorSave({ draft: partial });
		assert.equal(result.ok, true);
		assert.match(result.markdown ?? '', /\npublish: false\n/);
		assert.match(result.markdown ?? '', /\ndraft: true\n/);
	});

	it('reviewed 缺省 false，publish=true 被拒绝（缺省即不公开）', () => {
		const partial = {
			...validDraft(),
			publish: true,
			reviewed: undefined,
		};
		const result = handleEditorSave({ draft: partial });
		// 布尔字段缺省按最严值补后 reviewed=false，与 publish=true 冲突 →
		// validateReviewGate 拒绝。这正是 deny-by-default：缺省不可变出公开产物。
		assert.equal(result.ok, false);
		assert.equal(
			result.errors.some((e) => e.field === 'reviewed'),
			true,
		);
	});

	it('reviewed 缺省 false 且 publish 缺省 false → 通过且产物私有', () => {
		const partial = {
			title: '合成示例标题',
			date: '2026-10-13',
			type: 'note',
			summary: '合成摘要，仅用于测试。',
			tags: ['合成'],
			slug: 'synthetic-note',
			route: '/notes/synthetic-note',
		};
		const result = handleEditorSave({ draft: partial });
		assert.equal(result.ok, true);
		assert.match(result.markdown ?? '', /\npublish: false\n/);
		assert.match(result.markdown ?? '', /\ndraft: true\n/);
	});
});

describe('不信任前端传来的 markdown', () => {
	it('前端 markdown 被忽略，返回的是服务端重新序列化的结果', () => {
		const hostile = {
			draft: validDraft(),
			// 攻击性输入：试图把 admin 侧字段与隐私字段塞进产物
			markdown: '---\ntitle: "被篡改的标题"\nreviewed: true\nslug: evil\n---\n私有内容',
		};
		const result = handleEditorSave(hostile);
		assert.equal(result.ok, true);
		const md = result.markdown ?? '';
		assert.equal(md.includes('被篡改的标题'), false);
		assert.equal(md.includes('私有内容'), false);
		assert.equal(md.includes('reviewed'), false);
		assert.equal(md.includes('slug'), false);
		assert.match(md, /title: "合成示例标题"/);
	});

	it('序列化输出只含 schema 七字段', () => {
		const result = handleEditorSave({ draft: validDraft() });
		const md = result.markdown ?? '';
		const lines = md.split('\n').slice(1, md.split('\n').indexOf('---', 1));
		const keys = lines
			.filter((line) => line.length > 0 && !line.startsWith('---'))
			.map((line) => line.split(':')[0]);
		assert.deepEqual(keys, ['title', 'date', 'type', 'summary', 'tags', 'publish', 'draft']);
	});
});
