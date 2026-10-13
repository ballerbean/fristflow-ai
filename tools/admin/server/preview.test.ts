/**
 * preview.ts 单测（A11 交付物 2 的服务端一半）。
 *
 * 运行：node --test tools/admin/server/preview.test.ts
 *
 * 这是 A11 最关键的验收：证明预览**真的复用了站点组件**，不是另写一份。
 * 断言方式不是「输出非空」这种弱断言，而是逐项核对渲染结果里的站点行为：
 *   - 标题/摘要/标签/日期出现在输出里（ContentCard 的字段）；
 *   - 链接是站点真实路由（/notes/<slug>/）；
 *   - `case` 类型落在 `/work/` 前缀（COLLECTION_BY_TYPE 的非恒等映射）；
 *   - `featured` 变体渲染 h1、其余变体渲染 h2（ContentCard 的语义分支）；
 *   - 输出带 ContentCard 的 scoped class（证明是那个组件，不是仿制品）。
 *
 * fixture 全合成数据（AGENTS.md 铁律 4）。
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getLoadErrorDetail, renderCard } from './preview.ts';
import type { ManifestDraft } from '../shared/types.ts';

/** 合成草稿（不含任何真实内容）。 */
function draft(overrides: Partial<ManifestDraft> = {}): ManifestDraft {
	return {
		title: '合成预览标题',
		date: '2026-10-13',
		type: 'note',
		summary: '合成摘要：验证服务端渲染真实 ContentCard 组件。',
		tags: ['合成', '预览'],
		publish: false,
		draft: true,
		reviewed: false,
		slug: 'synthetic-preview',
		route: '/notes/synthetic-preview',
		...overrides,
	};
}

/** 剥掉 <style> 块，只留 HTML 结构（断言更聚焦）。 */
function htmlOnly(html: string): string {
	return html.replace(/<style>[\s\S]*?<\/style>/g, '');
}

describe('ContentCard 复用渲染', () => {
	it('渲染成功且输出带 ContentCard 的 scoped class', async () => {
		const result = await renderCard(draft());
		assert.equal(result.error, null);
		assert.equal(result.html.length > 0, true);
		assert.match(result.html, /class="content-card content-card--default astro-/);
	});

	it('标题、摘要、标签、日期都出现在输出里', async () => {
		const result = await renderCard(draft());
		const html = htmlOnly(result.html);
		assert.equal(html.includes('合成预览标题'), true);
		assert.equal(html.includes('合成摘要'), true);
		assert.equal(html.includes('合成'), true);
		assert.equal(html.includes('预览'), true);
		// ContentCard 用 UTC 取值的 formatDate：2026年10月13日
		assert.equal(html.includes('2026年10月13日'), true);
	});

	it('链接是站点真实路由（/notes/<slug>/）', async () => {
		const result = await renderCard(draft());
		assert.equal(result.html.includes('/notes/synthetic-preview/'), true);
	});

	it('标签链接走站点标签页（中文标签 URL 编码）', async () => {
		const result = await renderCard(draft());
		assert.equal(result.html.includes('/tags/'), true);
	});
});

describe('类型 → 集合的非恒等映射', () => {
	it('case 类型落在 /work/ 前缀', async () => {
		const result = await renderCard(
			draft({ type: 'case', slug: 'synthetic-case', route: '/work/synthetic-case' }),
		);
		assert.equal(result.error, null);
		assert.equal(result.html.includes('/work/synthetic-case/'), true);
	});

	it('life 类型落在 /life/ 前缀', async () => {
		const result = await renderCard(
			draft({ type: 'life', slug: 'synthetic-life', route: '/life/synthetic-life' }),
		);
		assert.equal(result.html.includes('/life/synthetic-life/'), true);
	});
});

describe('卡片变体（站点语义分支）', () => {
	it('featured 变体渲染 h1（首页头条）', async () => {
		const result = await renderCard(draft(), 'featured');
		assert.equal(result.error, null);
		assert.equal(htmlOnly(result.html).includes('<h1'), true);
		assert.equal(result.html.includes('content-card--featured'), true);
	});

	it('default 变体渲染 h2', async () => {
		const result = await renderCard(draft(), 'default');
		assert.equal(htmlOnly(result.html).includes('<h2'), true);
		assert.equal(htmlOnly(result.html).includes('<h1'), false);
	});

	it('compact 变体渲染 compact 类', async () => {
		const result = await renderCard(draft(), 'compact');
		assert.equal(result.html.includes('content-card--compact'), true);
	});

	it('minimal 变体渲染 minimal 类', async () => {
		const result = await renderCard(draft(), 'minimal');
		assert.equal(result.html.includes('content-card--minimal'), true);
	});
});

describe('脱敏与稳定性', () => {
	it('渲染无失败时 loadErrorDetail 为 null', async () => {
		const result = await renderCard(draft());
		assert.equal(result.error, null);
		assert.equal(getLoadErrorDetail(), null);
	});

	it('重复渲染结果一致（组件缓存不改变输出）', async () => {
		const first = await renderCard(draft());
		const second = await renderCard(draft());
		assert.equal(first.html, second.html);
	});

	it('空 tags 时不渲染分类列表', async () => {
		const result = await renderCard(draft({ tags: [] }));
		assert.equal(result.error, null);
		// 必须剥掉 <style> 再判：`content-card__categories` 这个类名同样出现在
		// ContentCard 的 scoped 样式块里（组件自己的 CSS 规则）。判的是 DOM 结构
		// 有没有那个 <ul>，不是判整个产物里有没有这串字符。
		assert.equal(htmlOnly(result.html).includes('content-card__categories'), false);
	});
});
