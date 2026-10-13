/**
 * preview.ts 的响应判别单测（A11 收口补测）。
 *
 * 为什么补这个文件：A11 的 isPreviewResponse 曾写成
 * `typeof candidate.error === 'string'`，而契约是 `error: string | null`——
 * 服务端**成功**时返回 `error: null`，于是每一次成功响应都被判成「格式不正确」，
 * 预览永远不显示卡片。这个 bug 在 382 个单测里全部绿灯：因为它只在
 * 「真的拿到一次成功响应」时才暴露，而单测从未走到那一步（Node 里没有真浏览器，
 * 也没有真服务端渲染）。浏览器 e2e 抓到它，但 e2e 不在 npm run test:admin 里。
 *
 * 因此这里用假 fetch 驱动 renderPreview，把「成功响应必须被接受」钉死。
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { renderPreview, PREVIEW_PATH } from './preview.ts';
import type { ManifestDraft } from '../../shared/types.ts';

/** 一份合法草稿（合成数据，AGENTS.md 铁律 4）。 */
function draft(): ManifestDraft {
	return {
		title: '合成预览标题',
		date: '2026-10-13',
		type: 'note',
		summary: '合成摘要，仅用于测试。',
		tags: ['合成'],
		publish: false,
		draft: true,
		reviewed: false,
		slug: 'synthetic-preview',
		route: '/notes/synthetic-preview',
	};
}

/** 造一个假的 Response（只实现 renderPreview 用到的部分）。 */
function fakeResponse(status: number, body: unknown): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: async () => body,
	} as unknown as Response;
}

describe('renderPreview：成功响应必须被接受', () => {
	it('error 为 null 的成功响应返回卡片 HTML（曾因判别过严被误判）', async () => {
		const html =
			'<article class="content-card"><h2 class="content-card__title">合成</h2></article>';
		const fetchImpl = (async () =>
			fakeResponse(200, { html, error: null })) as unknown as typeof fetch;
		const result = await renderPreview(draft(), fetchImpl);
		assert.equal(result.error, null);
		assert.equal(result.html, html);
	});

	it('html 为空串、error 为 null 也是合法响应', async () => {
		const fetchImpl = (async () =>
			fakeResponse(200, { html: '', error: null })) as unknown as typeof fetch;
		const result = await renderPreview(draft(), fetchImpl);
		assert.equal(result.error, null);
		assert.equal(result.html, '');
	});

	it('服务端渲染失败（error 为字符串）被如实带回', async () => {
		const fetchImpl = (async () =>
			fakeResponse(200, {
				html: '',
				error: '卡片渲染失败，请检查表单内容。',
			})) as unknown as typeof fetch;
		const result = await renderPreview(draft(), fetchImpl);
		assert.equal(result.html, '');
		assert.match(result.error ?? '', /卡片渲染失败/);
	});

	it('响应缺 html 字段被判为格式不正确', async () => {
		const fetchImpl = (async () => fakeResponse(200, { error: null })) as unknown as typeof fetch;
		const result = await renderPreview(draft(), fetchImpl);
		assert.match(result.error ?? '', /格式不正确/);
	});
});

describe('renderPreview：请求形状', () => {
	it('POST 到 /api/preview，带 draft 与 variant', async () => {
		let seenUrl: string | undefined;
		let seenInit: RequestInit | undefined;
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			seenUrl = url;
			seenInit = init;
			return fakeResponse(200, { html: '<article class="content-card"></article>', error: null });
		}) as unknown as typeof fetch;
		await renderPreview(draft(), fetchImpl, 'compact');
		assert.equal(seenUrl, PREVIEW_PATH);
		assert.equal(seenInit?.method, 'POST');
		const body = JSON.parse(String(seenInit?.body)) as {
			draft?: { slug?: string };
			variant?: string;
		};
		assert.equal(body.draft?.slug, 'synthetic-preview');
		assert.equal(body.variant, 'compact');
	});

	it('非 2xx 返回带状态码的脱敏文案，不抛异常', async () => {
		const fetchImpl = (async () =>
			fakeResponse(500, { error: { message: '内部细节' } })) as unknown as typeof fetch;
		const result = await renderPreview(draft(), fetchImpl);
		assert.equal(result.html, '');
		assert.match(result.error ?? '', /HTTP 500/);
		// 脱敏：不把服务端 message 原文带回来。
		assert.equal(result.error?.includes('内部细节'), false);
	});

	it('fetch 抛异常（服务没起）时返回脱敏文案', async () => {
		const fetchImpl = (async () => {
			throw new Error('connect ECONNREFUSED 127.0.0.1:4322');
		}) as unknown as typeof fetch;
		const result = await renderPreview(draft(), fetchImpl);
		assert.equal(result.html, '');
		assert.match(result.error ?? '', /无法连接预览服务/);
		// 脱敏：不带连接细节（可能含地址）。
		assert.equal(result.error?.includes('127.0.0.1'), false);
	});
});
