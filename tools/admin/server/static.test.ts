/**
 * static.ts 单测（A17）。
 *
 * 运行：node --test tools/admin/server/static.test.ts
 *
 * 覆盖：正常资源、`/shared` 映射、无扩展名补 .ts、路径穿越、空字节注入、
 * MIME 正确性、以及「不回显绝对路径」这一脱敏约束。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { serveStatic, isStaticRequest, STATIC_ROOTS } from './static.ts';

/** 构造最小可用的请求/响应桩，捕获状态码与响应体。 */
function stub(url: string): {
	req: IncomingMessage;
	res: ServerResponse;
	read: () => { status: number; body: string; type: string };
} {
	let status = 0;
	let body = '';
	let type = '';
	const req = { url } as unknown as IncomingMessage;
	const res = {
		writeHead(code: number, headers: Record<string, string>) {
			status = code;
			type = headers['content-type'] ?? '';
		},
		// end() 可能收 string（转译后的 TS / JSON 错误）或 Buffer（静态文件），
		// 统一转成字符串再断言。
		end(chunk?: string | Uint8Array) {
			body = chunk === undefined ? '' : Buffer.from(chunk).toString('utf8');
		},
	} as unknown as ServerResponse;
	return { req, res, read: () => ({ status, body, type }) };
}

test('isStaticRequest：/api/ 前缀不算静态', () => {
	assert.equal(isStaticRequest('/'), true);
	assert.equal(isStaticRequest('/index.html'), true);
	assert.equal(isStaticRequest('/api/queue'), false);
	assert.equal(isStaticRequest('/api/'), false);
});

test('根路径服务 index.html', () => {
	const s = stub('/');
	serveStatic(s.req, s.res);
	const out = s.read();
	assert.equal(out.status, 200);
	assert.match(out.type, /text\/html/);
	assert.match(out.body, /<html/i);
});

test('无扩展名的相对路径补 .ts 后转译送达', () => {
	const s = stub('/src/main');
	serveStatic(s.req, s.res);
	const out = s.read();
	assert.equal(out.status, 200);
	assert.match(out.type, /javascript/);
	// 转译后不应再有 TS 类型注解语法。
	assert.equal(out.body.includes(': string'), false);
});

test('/shared/ 映射到 shared 目录', () => {
	const s = stub('/shared/types.ts');
	serveStatic(s.req, s.res);
	const out = s.read();
	assert.equal(out.status, 200);
	assert.match(out.type, /javascript/);
	assert.match(out.body, /ManifestDraft/);
});

test('路径穿越一律 404', () => {
	for (const attack of [
		'/../package.json',
		'/../../package.json',
		'/src/../../package.json',
		'/..%2fpackage.json',
		'/shared/../package.json',
	]) {
		const s = stub(attack);
		serveStatic(s.req, s.res);
		assert.equal(s.read().status, 404, `${attack} 应被拒`);
	}
});

test('NUL 字节注入被拒', () => {
	const s = stub('/index.html%00.txt');
	serveStatic(s.req, s.res);
	assert.equal(s.read().status, 404);
});

test('404 响应不回显文件系统绝对路径', () => {
	const s = stub('/nope');
	serveStatic(s.req, s.res);
	const out = s.read();
	assert.equal(out.status, 404);
	assert.equal(out.body.includes(STATIC_ROOTS.web), false, '不得回显 web 根绝对路径');
	assert.equal(out.body.includes('C:\\'), false, '不得回显盘符路径');
});

test('不存在的文件 404', () => {
	const s = stub('/does-not-exist.html');
	serveStatic(s.req, s.res);
	assert.equal(s.read().status, 404);
});
