/**
 * index.ts 单测（A03 交付物 3）。
 *
 * 两组：
 *   A. **真实 HTTP 集成**：绑 127.0.0.1:0（随机空闲端口），用 fetch 打通
 *      「登录握手 / 无令牌 401 / 未知路径 404 / 未实现 501 / 锁定」。
 *   B. **假请求单测**：handleRequest 直接驱动，精确命中「非环回 → 403」这条
 *      真实 socket 测不到的支路（本地连接恒为环回）。
 *
 * 时钟：集成用例中锁定断言只检查「第 5 次即锁」，不等待 15 分钟——
 * 断言的是锁定被触发（Retry-After 出现），窗口推进由 auth.test.ts 的注入时钟覆盖。
 *
 * fixture 一律合成数据（AGENTS.md 铁律 4）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { AuthGuard } from './auth.ts';
import {
	LOGIN_PATH,
	handleRequest,
	startAdminServer,
	startupBanner,
	TOKEN_BANNER,
} from './index.ts';

/** 形态合法的固定令牌。 */
const TOKEN = 'deadbeef'.repeat(4); // 32 位小写十六进制

/** 启动一个随机端口、指定令牌的测试服务。 */
async function withServer(
	body: (base: string, token: string) => Promise<void>,
	options: { token?: string } = {},
): Promise<void> {
	const captured: string[] = [];
	const server = await startAdminServer({
		token: options.token ?? TOKEN,
		port: 0,
		log: (line) => captured.push(line),
	});
	try {
		await body(`http://127.0.0.1:${server.port}`, server.token);
	} finally {
		await server.close();
	}
}

// ============================================================================
// A. 真实 HTTP 集成
// ============================================================================

test('启动横幅把令牌打印到终端（且这是令牌唯一出现的位置）', () => {
	const lines = startupBanner(TOKEN, '127.0.0.1', 4322);
	const joined = lines.join('\n');
	assert.ok(joined.includes(TOKEN_BANNER));
	assert.ok(joined.includes(TOKEN), '横幅必须包含令牌，用户才能粘贴登录');
	assert.ok(joined.includes('127.0.0.1:4322'));
});

test('拒绝绑定非环回地址', async () => {
	await assert.rejects(() => startAdminServer({ host: '0.0.0.0', port: 0 }), /拒绝绑定非环回地址/);
	await assert.rejects(
		() => startAdminServer({ host: '192.168.1.1', port: 0 }),
		/拒绝绑定非环回地址/,
	);
});

test('登录握手：正确令牌 → 200；响应体不含令牌', async () => {
	await withServer(async (base, token) => {
		const res = await fetch(`${base}${LOGIN_PATH}`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${token}` },
		});
		assert.equal(res.status, 200);
		const text = await res.text();
		assert.ok(!text.includes(token), '响应体绝不回显令牌');
	});
});

test('登录握手：缺失 / 错误令牌 → 401，且不回显令牌', async () => {
	await withServer(async (base, token) => {
		const missing = await fetch(`${base}${LOGIN_PATH}`, { method: 'POST' });
		assert.equal(missing.status, 401);
		assert.ok(!(await missing.text()).includes(token));

		const wrong = await fetch(`${base}${LOGIN_PATH}`, {
			method: 'POST',
			headers: { Authorization: 'Bearer 00000000000000000000000000000000' },
		});
		assert.equal(wrong.status, 401);
		const body = await wrong.text();
		assert.ok(!body.includes(token));
		// 错误响应是统一信封，带稳定错误码。
		assert.equal(JSON.parse(body).error.code, 'E_AUTH');
	});
});

test('登录握手：GET → 405', async () => {
	await withServer(async (base, token) => {
		const res = await fetch(`${base}${LOGIN_PATH}`, {
			method: 'GET',
			headers: { Authorization: `Bearer ${token}` },
		});
		assert.equal(res.status, 405);
	});
});

test('无令牌访问 API → 401（先鉴权，后判未实现）', async () => {
	await withServer(async (base) => {
		const res = await fetch(`${base}/api/queue`);
		assert.equal(res.status, 401, '无 token 一律 401，而不是 501/404');
	});
});

test('带令牌访问已登记但未实现的 API → 501', async () => {
	await withServer(async (base, token) => {
		const res = await fetch(`${base}/api/queue`, {
			headers: { Authorization: `Bearer ${token}` },
		});
		assert.equal(res.status, 501);
	});
});

test('带令牌访问未知 API 路径 → 404', async () => {
	await withServer(async (base, token) => {
		const res = await fetch(`${base}/api/nope`, {
			headers: { Authorization: `Bearer ${token}` },
		});
		assert.equal(res.status, 404);
	});
});

test('非 API 路径 → 404（不泄露内部结构，也无令牌要求）', async () => {
	await withServer(async (base) => {
		const res = await fetch(`${base}/`);
		assert.equal(res.status, 404);
	});
});

test('方法不符：带令牌 POST 一个只读路由 → 405', async () => {
	await withServer(async (base, token) => {
		const res = await fetch(`${base}/api/queue`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${token}` },
		});
		assert.equal(res.status, 405);
	});
});

test('连续 5 次登录失败后锁定：第 5 次即带 Retry-After，正确令牌也被拒', async () => {
	await withServer(async (base, token) => {
		const bad = {
			method: 'POST',
			headers: { Authorization: 'Bearer 00000000000000000000000000000000' },
		};
		let last: Response | null = null;
		for (let i = 0; i < 5; i += 1) {
			last = await fetch(`${base}${LOGIN_PATH}`, bad);
			assert.equal(last.status, 401);
		}
		// 第 5 次失败已触发锁定：应带 Retry-After。
		assert.ok(last !== null);
		assert.ok(last.headers.get('retry-after') !== null, '锁定响应应带 Retry-After');

		// 锁定期内即便令牌正确也 401。
		const correct = await fetch(`${base}${LOGIN_PATH}`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${token}` },
		});
		assert.equal(correct.status, 401, '锁定期间正确令牌也被拒');
	});
});

// ============================================================================
// B. 假请求单测：精确命中非环回 403
// ============================================================================

/** 最小可用的 ServerResponse 桩：只记录状态与响应体。 */
class FakeResponse {
	status = 0;
	headers: Record<string, string> = {};
	body = '';
	headersSent = false;
	writeHead(status: number, headers?: Record<string, string>): this {
		this.status = status;
		this.headers = headers ?? {};
		this.headersSent = true;
		return this;
	}
	end(chunk?: string): void {
		if (typeof chunk === 'string') this.body += chunk;
	}
}

/** 构造一个带指定 socket 远端地址的假请求。 */
function fakeRequest(remoteAddress: string, method = 'GET', url = '/api/queue'): IncomingMessage {
	return {
		method,
		url,
		headers: {},
		socket: { remoteAddress },
	} as unknown as IncomingMessage;
}

test('非环回来源 → 403，且不回显来源地址', () => {
	const guard = new AuthGuard({ token: TOKEN });
	const res = new FakeResponse();
	handleRequest(fakeRequest('10.0.0.1'), res as unknown as ServerResponse, guard);
	assert.equal(res.status, 403);
	assert.ok(!res.body.includes('10.0.0.1'), '不得回显来源地址');
});

test('环回来源但无令牌 → 401', () => {
	const guard = new AuthGuard({ token: TOKEN });
	const res = new FakeResponse();
	handleRequest(fakeRequest('127.0.0.1'), res as unknown as ServerResponse, guard);
	assert.equal(res.status, 401);
});

test('环回来源 + 正确令牌 + 已登记路由 → 501（未实现）', () => {
	const guard = new AuthGuard({ token: TOKEN });
	const res = new FakeResponse();
	const req = {
		method: 'GET',
		url: '/api/queue',
		headers: { authorization: `Bearer ${TOKEN}` },
		socket: { remoteAddress: '::1' },
	} as unknown as IncomingMessage;
	handleRequest(req, res as unknown as ServerResponse, guard);
	assert.equal(res.status, 501);
});
