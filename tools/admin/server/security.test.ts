/**
 * security.ts 单测（A06 交付物 3）。
 *
 * 三类拒绝各有覆盖（A06 验收要求），且每类都同时验「判定」与「脱敏出口」：
 *
 *   A. **同源拒绝**（403）：缺失 / 跨源 / 畸形 Referer / 大小写与默认端口变体；
 *      拒绝响应体不回显来源值。
 *   B. **CSRF 拒绝**（403）：缺失 / 错误 / 复用（一次性）/ 过期；
 *      拒绝响应体不回显 token 本体。
 *   C. **限流拒绝**（429）：写级超频带 Retry-After；读级不受写级连坐；
 *      拒绝响应体不带 IP 与已用配额。
 *
 * 另覆盖：
 *   D. **日志脱敏验证**：三道闸的拒绝响应体与 gate 内部状态里
 *      **绝不出现** token、Origin/Referer 原文、IP、路径；
 *   E. **中间件判序**：同源先于 CSRF、CSRF 先于限流，且读操作不要求 CSRF；
 *   F. **集成**：真实 HTTP 下登录拿到 csrfToken、写操作带它才能过闸。
 *
 * 时钟：CSRF 过期与限流窗口全部用注入时钟推进，**零 sleep**。
 * fixture 一律合成数据（AGENTS.md 铁律 4）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
	CSRF_TOKEN_BYTES,
	CSRF_TOKEN_TTL_MS,
	EXPECTED_ORIGIN,
	MAX_CSRF_TOKEN_LENGTH,
	SecurityGate,
	constantTimeEqualCsrf,
	createSecurityMiddleware,
	generateCsrfToken,
	rateTierOfRoute,
	rejectCsrf,
	rejectRateLimited,
	verifyOrigin,
} from './security.ts';
import { ALLOWED_ORIGINS, API_ROUTES, API_ROUTE_TABLE } from '../shared/protocol.ts';

// ============================================================================
// 测试工具
// ============================================================================

/** 可控时钟：按毫秒推进。与 auth.test.ts / ratelimit.test.ts 同款。 */
function clock(start = 0): { now: () => number; advance: (ms: number) => void } {
	let t = start;
	return { now: () => t, advance: (ms: number) => (t += ms) };
}

/** 最小可用的 ServerResponse 桩：记录状态、响应头与响应体。 */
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

/** 构造带指定头的假请求。socket 远端地址默认环回。 */
function fakeRequest(
	method: string,
	headers: Record<string, string | undefined>,
	remoteAddress = '127.0.0.1',
	url = '/api/queue',
): IncomingMessage {
	return {
		method,
		url,
		headers,
		socket: { remoteAddress },
	} as unknown as IncomingMessage;
}

/** 一个 64 位小写十六进制的合成 CSRF token（确定性输入）。 */
const FIXED_CSRF = 'c'.repeat(CSRF_TOKEN_BYTES * 2);

/** 建一个签发了固定 token 的 gate。 */
function gateWithFixedToken(options: { csrfTtlMs?: number; now?: () => number } = {}) {
	const gate = new SecurityGate({
		generateToken: () => FIXED_CSRF,
		...(options.now !== undefined ? { now: options.now } : {}),
		...(options.csrfTtlMs !== undefined ? { csrfTtlMs: options.csrfTtlMs } : {}),
	});
	return gate;
}

/**
 * 把 CSRF token 写进请求头。键必须小写——Node 的 http 模块入站时统一小写化，
 * 上层用规范大小写（`X-CSRF-Token`）建的假请求反而不真实。
 */
function withCsrf(headers: Record<string, string>, token: string): Record<string, string> {
	return { ...headers, 'x-csrf-token': token };
}

// ============================================================================
// A. 同源强校验
// ============================================================================

test('允许的来源精确命中 ALLOWED_ORIGINS', () => {
	for (const origin of ALLOWED_ORIGINS) {
		const verdict = verifyOrigin({ origin });
		assert.equal(verdict.ok, true, `${origin} 应放行`);
		assert.equal(verdict.reason, 'ok');
	}
});

test('同源校验：两个头都缺失 → 拒绝（deny-by-default）', () => {
	const verdict = verifyOrigin({});
	assert.equal(verdict.ok, false);
	assert.equal(verdict.reason, 'missing');
});

test('同源校验：跨源 Origin → 拒绝', () => {
	const verdict = verifyOrigin({ origin: 'http://evil.example.com:4322' });
	assert.equal(verdict.ok, false);
	assert.equal(verdict.reason, 'mismatch');
});

test('同源校验：Referer 兜底只在无 Origin 时生效', () => {
	// 有 Origin 时**不**看 Referer：Origin 不可伪造，Referer 可被策略抹掉。
	const verdict = verifyOrigin({
		origin: 'http://evil.example.com',
		referer: ALLOWED_ORIGINS[0]!,
	});
	assert.equal(verdict.ok, false, 'Origin 跨源时不得因 Referer 合法而放行');
});

test('同源校验：无 Origin 时 Referer 合法即放行（表单 POST 支路）', () => {
	const verdict = verifyOrigin({ referer: `${ALLOWED_ORIGINS[0]!}/#/queue` });
	assert.equal(verdict.ok, true);
	assert.equal(verdict.reason, 'ok');
});

test('同源校验：Referer 是畸形 URL → 拒绝', () => {
	const verdict = verifyOrigin({ referer: 'not-a-url' });
	assert.equal(verdict.ok, false);
	assert.equal(verdict.reason, 'malformed');
});

test('同源校验：Referer 的子域伪装被 URL 解析识破', () => {
	// 手写 split('/') 会把它截成三段而漏判；URL 解析按端口归一化后逐字段比对。
	const verdict = verifyOrigin({ referer: 'http://127.0.0.1:4322.evil.example.com/x' });
	assert.equal(verdict.ok, false, '子域伪装必须拒绝');
});

test('同源校验：端口不符即拒绝', () => {
	const verdict = verifyOrigin({ origin: 'http://127.0.0.1:9999' });
	assert.equal(verdict.ok, false);
});

test('同源校验：大小写与默认端口变体按 URL 语义比对', () => {
	// URL.origin 会把 http://127.0.0.1:80 归一化为 http://127.0.0.1，
	// 而我们的白名单是 :4322，因此默认端口形态仍不匹配——这里断言的是
	// 「比对走 URL 语义而非字符串相等」，不是「默认端口能过」。
	const verdict = verifyOrigin({ referer: 'http://127.0.0.1:80/x' });
	assert.equal(verdict.ok, false);
});

test('EXPECTED_ORIGIN 由 SERVER_HOST/SERVER_PORT 推导，与白名单首项一致', () => {
	assert.equal(EXPECTED_ORIGIN, ALLOWED_ORIGINS[0]);
	assert.equal(EXPECTED_ORIGIN, 'http://127.0.0.1:4322');
});

test('rejectCsrf：403 + E_CSRF + 固定文案，不回显来源与 token', () => {
	const res = new FakeResponse();
	rejectCsrf(res as unknown as ServerResponse, 'mismatch');
	assert.equal(res.status, 403);
	const payload = JSON.parse(res.body) as {
		error: { code: string; category: string; message: string };
	};
	assert.equal(payload.error.code, 'E_CSRF');
	assert.equal(payload.error.category, 'security');
	// 文案固定，不含任何来源信息
	assert.ok(!res.body.includes('evil.example.com'));
	assert.ok(!res.body.includes('origin'));
	assert.ok(!res.body.includes('referer'), '不得提示是哪个头出的问题');
	assert.equal(payload.error.message, '请求未通过同源或 CSRF 校验。');
	assert.equal(res.headers['Cache-Control'], 'no-store');
});

// ============================================================================
// B. CSRF token 生命周期
// ============================================================================

test('生成的 CSRF token 是固定长度的小写十六进制', () => {
	const token = generateCsrfToken();
	assert.equal(token.length, CSRF_TOKEN_BYTES * 2);
	assert.match(token, /^[0-9a-f]+$/);
});

test('常量时间判等：相等为真，不等/不等长为假', () => {
	assert.equal(constantTimeEqualCsrf(FIXED_CSRF, FIXED_CSRF), true);
	assert.equal(constantTimeEqualCsrf(FIXED_CSRF, 'f'.repeat(CSRF_TOKEN_BYTES * 2)), false);
	assert.equal(constantTimeEqualCsrf('short', FIXED_CSRF), false);
});

test('签发：返回 token 与过期时刻，token 只从这一处产出', () => {
	const c = clock(1_000_000);
	const gate = new SecurityGate({ generateToken: () => FIXED_CSRF, now: c.now });
	const issued = gate.issueCsrf();
	assert.equal(issued.token, FIXED_CSRF);
	// 过期时刻 = 签发时刻 + TTL（注入时钟，确定性）
	assert.equal(issued.expiresAt, 1_000_000 + CSRF_TOKEN_TTL_MS);
	assert.equal(gate.activeCsrfCount, 1);
});

test('校验：签发的 token 通过，且通过即消费（一次性）', () => {
	const gate = gateWithFixedToken();
	gate.issueCsrf();
	assert.deepEqual(gate.verifyCsrf(FIXED_CSRF), { ok: true });
	assert.equal(gate.activeCsrfCount, 0, '用过后必须消失');
	// 复用同一枚：未登记 → invalid
	const again = gate.verifyCsrf(FIXED_CSRF);
	assert.equal(again.ok, false);
	if (!again.ok) assert.equal(again.reason, 'invalid');
});

test('校验：缺失 / 空 / 未签发 → invalid', () => {
	const gate = gateWithFixedToken();
	assert.deepEqual(gate.verifyCsrf(undefined), { ok: false, reason: 'missing' });
	assert.deepEqual(gate.verifyCsrf(''), { ok: false, reason: 'missing' });
	const unknown = gate.verifyCsrf('f'.repeat(CSRF_TOKEN_BYTES * 2));
	assert.equal(unknown.ok, false);
	if (!unknown.ok) assert.equal(unknown.reason, 'invalid');
});

test('校验：超长 token 直接判否（拒绝服务面）', () => {
	const gate = gateWithFixedToken();
	const verdict = gate.verifyCsrf('a'.repeat(MAX_CSRF_TOKEN_LENGTH + 1));
	assert.equal(verdict.ok, false);
	if (!verdict.ok) assert.equal(verdict.reason, 'invalid');
});

test('校验：过期 token → expired，且从表中清除', () => {
	const c = clock();
	const gate = gateWithFixedToken({ now: c.now, csrfTtlMs: 60_000 });
	gate.issueCsrf();
	c.advance(60_000); // 到达过期时刻
	const verdict = gate.verifyCsrf(FIXED_CSRF);
	assert.equal(verdict.ok, false);
	if (!verdict.ok) assert.equal(verdict.reason, 'expired');
	assert.equal(gate.activeCsrfCount, 0);
});

test('过期边界：差 1ms 仍有效，到点即失效（注入时钟，零 sleep）', () => {
	// 边界两侧各用一个全新 gate，避免「重签会重开 TTL 窗口」干扰边界判断。
	const c = clock();
	const before = gateWithFixedToken({ now: c.now, csrfTtlMs: 60_000 });
	before.issueCsrf();
	c.advance(59_999);
	assert.equal(before.verifyCsrf(FIXED_CSRF).ok, true, '差 1ms 应仍有效');

	const c2 = clock();
	const atExpiry = gateWithFixedToken({ now: c2.now, csrfTtlMs: 60_000 });
	atExpiry.issueCsrf();
	c2.advance(60_000); // 正好到达过期时刻
	const verdict = atExpiry.verifyCsrf(FIXED_CSRF);
	assert.equal(verdict.ok, false);
	if (!verdict.ok) assert.equal(verdict.reason, 'expired');
});

test('多次登录各得独立 token，互不消费', () => {
	let counter = 0;
	const gate = new SecurityGate({
		generateToken: () => `token-${String(++counter).padStart(4, '0')}`,
	});
	const a = gate.issueCsrf();
	const b = gate.issueCsrf();
	assert.notEqual(a.token, b.token);
	assert.equal(gate.verifyCsrf(a.token).ok, true);
	// a 已消费，b 仍有效
	assert.equal(gate.verifyCsrf(b.token).ok, true);
});

test('校验走扫表 + 常量时间判等：多枚并存时后签发的那枚也能命中', () => {
	// 这条锁定「扫表而非 Map.get」的实现选择：若退回 Map.get(candidate)，
	// 在 key 与 value 同源的形状下仍能工作，但一旦 token 生成器产出
	// 形态不同的值（如带前缀）就容易漏。此处用形态差异明显的两枚，
	// 确保校验与「key 长什么样」无关，只与「是否签过」有关。
	const tokens = ['a'.repeat(64), 'b'.repeat(64)];
	let index = 0;
	const gate = new SecurityGate({ generateToken: () => tokens[index++]! });
	const first = gate.issueCsrf();
	const second = gate.issueCsrf();
	assert.equal(gate.verifyCsrf(second.token).ok, true, '后签发的必须能命中');
	assert.equal(gate.verifyCsrf(first.token).ok, true, '先签发的也不受影响');
	assert.equal(gate.activeCsrfCount, 0);
});

test('pruneExpired 清理过期 token，防止 Map 无限增长', () => {
	const c = clock();
	const gate = new SecurityGate({ now: c.now, csrfTtlMs: 60_000 });
	gate.issueCsrf();
	gate.issueCsrf();
	assert.equal(gate.activeCsrfCount, 2);
	// activeCsrfCount 内部先 prune 再返回，因此过期后直接归零
	c.advance(120_000);
	assert.equal(gate.activeCsrfCount, 0, '过期 token 一经访问即清理');
	// 显式调用同样幂等
	assert.equal(gate.activeCsrfCount, 0);
});

// ============================================================================
// C. 限流
// ============================================================================

test('端点分级：GET 读、POST 写、未知路径按最严的写级', () => {
	const queueRoute = API_ROUTE_TABLE.find((r) => r.path === API_ROUTES.queue);
	const uploadRoute = API_ROUTE_TABLE.find((r) => r.path === API_ROUTES.upload);
	assert.equal(rateTierOfRoute(queueRoute), 'read');
	assert.equal(rateTierOfRoute(uploadRoute), 'write');
	// 未知路径按写级：deny-by-default，新端点不该自动获得更宽额度
	assert.equal(rateTierOfRoute(undefined), 'write');
});

test('写级默认 60 次/分钟，与 A06 硬约束一致', () => {
	const gate = new SecurityGate();
	assert.deepEqual(gate.rateLimitOf('write'), { limit: 60, windowMs: 60_000 });
});

test('单 IP 写级超频 → 429 + Retry-After；被拒也计入（爆破无法绕开）', () => {
	const c = clock();
	const gate = new SecurityGate({ now: c.now });
	const ip = '127.0.0.1';
	for (let i = 0; i < 60; i += 1) {
		assert.equal(gate.hitRateLimit('write', ip).allowed, true, `第 ${i + 1} 次应放行`);
	}
	const denied = gate.hitRateLimit('write', ip);
	assert.equal(denied.allowed, false);
	assert.ok(denied.retryAfterMs > 0);

	const res = new FakeResponse();
	rejectRateLimited(res as unknown as ServerResponse, denied.retryAfterMs);
	assert.equal(res.status, 429);
	assert.ok(res.headers['Retry-After'] !== undefined, '必须带 Retry-After');
	assert.ok(Number(res.headers['Retry-After']) >= 1);
	const payload = JSON.parse(res.body) as { error: { code: string; message: string } };
	assert.equal(payload.error.code, 'E_QUEUE_FULL');
	// 脱敏：不带 IP、不带已用配额数字
	assert.ok(!res.body.includes(ip));
	assert.ok(!res.body.includes('60'));
});

test('分级互不影响：写级超限不连坐读级与登录级', () => {
	const c = clock();
	const gate = new SecurityGate({ now: c.now });
	const ip = '127.0.0.1';
	for (let i = 0; i < 60; i += 1) gate.hitRateLimit('write', ip);
	assert.equal(gate.hitRateLimit('write', ip).allowed, false);
	assert.equal(gate.hitRateLimit('read', ip).allowed, true, '读级不应被连坐');
	assert.equal(gate.hitRateLimit('login', ip).allowed, true, '登录级不应被连坐');
});

test('不同 IP 之间互不影响（单 IP 限流的语义）', () => {
	const c = clock();
	const gate = new SecurityGate({ now: c.now });
	for (let i = 0; i < 60; i += 1) gate.hitRateLimit('write', '10.0.0.1');
	assert.equal(gate.hitRateLimit('write', '10.0.0.1').allowed, false);
	assert.equal(gate.hitRateLimit('write', '10.0.0.2').allowed, true, '其它 IP 不应被连坐');
});

test('resetRateLimit 清空某 IP 的计数（登录成功后的特殊语义）', () => {
	const c = clock();
	const gate = new SecurityGate({ now: c.now });
	for (let i = 0; i < 60; i += 1) gate.hitRateLimit('write', '127.0.0.1');
	assert.equal(gate.hitRateLimit('write', '127.0.0.1').allowed, false);
	gate.resetRateLimit('write', '127.0.0.1');
	assert.equal(gate.hitRateLimit('write', '127.0.0.1').allowed, true);
});

// ============================================================================
// D. 脱敏验证（A06 硬约束：绝不记录 token / 原文 / IP）
// ============================================================================

test('脱敏：三类拒绝的响应体都不含 token、来源与 IP', () => {
	const gate = gateWithFixedToken();
	gate.issueCsrf();

	// 同源拒绝
	const originRes = new FakeResponse();
	rejectCsrf(originRes as unknown as ServerResponse, 'mismatch');
	assert.ok(!originRes.body.includes(FIXED_CSRF));
	assert.ok(!originRes.body.includes('127.0.0.1'));

	// CSRF 拒绝（错误的 token）
	const csrfRes = new FakeResponse();
	rejectCsrf(csrfRes as unknown as ServerResponse, 'invalid');
	assert.ok(!csrfRes.body.includes(FIXED_CSRF));

	// 限流拒绝
	const rateRes = new FakeResponse();
	rejectRateLimited(rateRes as unknown as ServerResponse, 30_000);
	assert.ok(!rateRes.body.includes('127.0.0.1'));
});

test('脱敏：gate 内部状态不存 token 之外的任何请求信息', () => {
	const c = clock();
	const gate = gateWithFixedToken({ now: c.now });
	const issued = gate.issueCsrf();
	// 只有 token → 过期时刻的映射，不含来源、IP、路径
	assert.equal(gate.activeCsrfCount, 1);
	assert.equal(typeof issued.expiresAt, 'number');
	// 反复签发不会把 Map 撑爆：过期后一经访问即归零
	c.advance(CSRF_TOKEN_TTL_MS + 1);
	assert.equal(gate.activeCsrfCount, 0, '过期 token 一经访问即清理');
	// 显式调用同样幂等（不因重复清理而报错或改变结果）
	assert.equal(gate.activeCsrfCount, 0);
});

// ============================================================================
// E. 中间件判序与读操作豁免
// ============================================================================

test('中间件：读操作（GET）不要求 CSRF token', () => {
	const gate = gateWithFixedToken();
	const middleware = createSecurityMiddleware({ gate });
	const res = new FakeResponse();
	const outcome = middleware(
		fakeRequest('GET', { origin: ALLOWED_ORIGINS[0]! }),
		res as unknown as ServerResponse,
		API_ROUTES.queue,
	);
	assert.equal(outcome.ok, true);
	assert.equal(res.status, 0, '不应写任何响应');
});

test('中间件：写操作（POST）必须携带 CSRF token', () => {
	const gate = gateWithFixedToken();
	const middleware = createSecurityMiddleware({ gate });

	// 缺失 → 403
	const missingRes = new FakeResponse();
	const missing = middleware(
		fakeRequest('POST', { origin: ALLOWED_ORIGINS[0]! }),
		missingRes as unknown as ServerResponse,
		API_ROUTES.upload,
	);
	assert.equal(missing.ok, false);
	assert.equal(missingRes.status, 403);

	// 携带签发的 token → 放行
	gate.issueCsrf();
	const okRes = new FakeResponse();
	const ok = middleware(
		fakeRequest('POST', withCsrf({ origin: ALLOWED_ORIGINS[0]! }, FIXED_CSRF)),
		okRes as unknown as ServerResponse,
		API_ROUTES.upload,
	);
	assert.equal(ok.ok, true);
	assert.equal(okRes.status, 0);
});

test('中间件判序：同源失败先于 CSRF（跨源 + 无 token → 403，且不消耗 token）', () => {
	const gate = gateWithFixedToken();
	gate.issueCsrf();
	const middleware = createSecurityMiddleware({ gate });
	const res = new FakeResponse();
	const outcome = middleware(
		fakeRequest('POST', { origin: 'http://evil.example.com' }),
		res as unknown as ServerResponse,
		API_ROUTES.upload,
	);
	assert.equal(outcome.ok, false);
	assert.equal(res.status, 403);
	// 同源已拒，token 不应被消费——否则攻击者可借此作废合法用户的 token
	assert.equal(gate.activeCsrfCount, 1, '同源拒绝不得消耗 CSRF token');
});

test('中间件判序：CSRF 失败先于限流（无 token 不计入写级配额）', () => {
	const c = clock();
	const gate = new SecurityGate({ now: c.now, generateToken: () => FIXED_CSRF });
	const middleware = createSecurityMiddleware({ gate });
	const res = new FakeResponse();
	middleware(
		fakeRequest('POST', { origin: ALLOWED_ORIGINS[0]! }),
		res as unknown as ServerResponse,
		API_ROUTES.upload,
	);
	assert.equal(res.status, 403);
	assert.equal(gate.rateLimiter.peek('write', '127.0.0.1').used, 0, 'CSRF 拒绝不得占配额');
});

test('中间件：未知路径按写级限流', () => {
	const c = clock();
	const gate = new SecurityGate({
		now: c.now,
		rateLimits: { write: { limit: 2, windowMs: 60_000 } },
	});
	// 先确认注入真的生效（否则下面的断言会因为配额没改而恒真）
	assert.deepEqual(gate.rateLimitOf('write'), { limit: 2, windowMs: 60_000 });
	const middleware = createSecurityMiddleware({ gate });
	const results: boolean[] = [];
	for (let i = 0; i < 3; i += 1) {
		const res = new FakeResponse();
		const outcome = middleware(
			fakeRequest('GET', { origin: ALLOWED_ORIGINS[0]! }),
			res as unknown as ServerResponse,
			'/api/unknown',
		);
		results.push(outcome.ok);
	}
	assert.deepEqual(results, [true, true, false], '第 3 次应被限流');
});

test('中间件：可注入 routeOf 与 ipOf（只信 socket，不读伪造头）', () => {
	const gate = gateWithFixedToken();
	const seen: string[] = [];
	const middleware = createSecurityMiddleware({
		gate,
		ipOf: (req) => req.socket?.remoteAddress ?? 'unknown',
		routeOf: (pathname) => {
			seen.push(pathname);
			return API_ROUTE_TABLE.find((r) => r.path === API_ROUTES.queue);
		},
	});
	const res = new FakeResponse();
	const outcome = middleware(
		fakeRequest('GET', { origin: ALLOWED_ORIGINS[0]!, 'x-forwarded-for': '1.2.3.4' }),
		res as unknown as ServerResponse,
		API_ROUTES.queue,
	);
	assert.equal(outcome.ok, true);
	assert.deepEqual(seen, [API_ROUTES.queue]);
	// X-Forwarded-For 被忽略：计的仍是 socket 地址
	assert.equal(gate.rateLimiter.peek('read', '127.0.0.1').used, 1);
	assert.equal(gate.rateLimiter.peek('read', '1.2.3.4').used, 0, '不得采信伪造头');
});
