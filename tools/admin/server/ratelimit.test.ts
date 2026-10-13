/**
 * ratelimit.ts 单测（A12 交付物 2）。
 *
 * 关注两件事：
 *   1. 分级严格递增：login < write < read，阈值对齐架构设计 §5。
 *   2. 滑动窗口语义：不用固定窗口（边界处会塞进两倍流量），
 *      拒绝的请求也计入（否则爆破可无限重试）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter, DEFAULT_LIMITS, RATE_TIERS, retryAfterSeconds } from './ratelimit.ts';

/** 可控时钟：按毫秒推进。 */
function clock(start = 0): { now: () => number; advance: (ms: number) => void } {
	let t = start;
	return { now: () => t, advance: (ms: number) => (t += ms) };
}

test('分级阈值严格递增：登录最严、写次之、读最宽', () => {
	assert.equal(DEFAULT_LIMITS.login.limit, 5);
	assert.equal(DEFAULT_LIMITS.write.limit, 60);
	assert.equal(DEFAULT_LIMITS.read.limit, 240);
	assert.ok(DEFAULT_LIMITS.login.limit < DEFAULT_LIMITS.write.limit);
	assert.ok(DEFAULT_LIMITS.write.limit < DEFAULT_LIMITS.read.limit);
	// 三个级的窗口长度一致（分级体现在配额，不在窗口）
	assert.equal(DEFAULT_LIMITS.login.windowMs, 60_000);
	assert.equal(DEFAULT_LIMITS.write.windowMs, 60_000);
	assert.equal(DEFAULT_LIMITS.read.windowMs, 60_000);
});

test('写入级默认 60 次/分钟，与 A06 的默认限流一致', () => {
	const limiter = new RateLimiter();
	assert.deepEqual(limiter.limitOf('write'), { limit: 60, windowMs: 60_000 });
});

test('配额内的请求全部放行，计数连续', () => {
	const c = clock();
	const limiter = new RateLimiter({ now: c.now });
	for (let i = 1; i <= DEFAULT_LIMITS.login.limit; i += 1) {
		const verdict = limiter.hit('login', '127.0.0.1');
		assert.ok(verdict.allowed, `第 ${i} 次应放行`);
		assert.equal(verdict.used, i);
	}
});

test('超配额即拒，且拒绝的请求也计入（爆破无法靠重试绕开）', () => {
	const c = clock();
	const limiter = new RateLimiter({ now: c.now });
	const limit = DEFAULT_LIMITS.login.limit;
	for (let i = 0; i < limit; i += 1) assert.ok(limiter.hit('login', '10.0.0.1').allowed);

	const denied = limiter.hit('login', '10.0.0.1');
	assert.equal(denied.allowed, false);
	assert.equal(denied.used, limit + 1);

	// 继续重试仍然被拒，且 used 继续增长——不会被「重置」
	const again = limiter.hit('login', '10.0.0.1');
	assert.equal(again.allowed, false);
	assert.equal(again.used, limit + 2);
});

test('窗口滑出后自动恢复（滑动窗口而非固定窗口）', () => {
	const c = clock();
	const limiter = new RateLimiter({ now: c.now });
	const limit = DEFAULT_LIMITS.login.limit;
	for (let i = 0; i < limit; i += 1) limiter.hit('login', '10.0.0.2');
	assert.equal(limiter.hit('login', '10.0.0.2').allowed, false);

	// 推进到最早的请求已滑出窗口：恢复 1 个配额
	c.advance(60_001);
	const verdict = limiter.hit('login', '10.0.0.2');
	assert.equal(verdict.allowed, true, '窗口滑过后应恢复');
	assert.equal(verdict.used, 1);
});

test('不是固定窗口：边界处不会塞进两倍流量', () => {
	const c = clock();
	const limiter = new RateLimiter({ now: c.now });
	const limit = DEFAULT_LIMITS.login.limit;
	// 在窗口末尾打满配额
	for (let i = 0; i < limit; i += 1) limiter.hit('login', '10.0.0.3');
	// 越过窗口边界 1 毫秒：固定窗口会立刻恢复全部配额，
	// 滑动窗口只恢复「已滑出的那部分」
	c.advance(1);
	assert.equal(limiter.hit('login', '10.0.0.3').allowed, false, '滑动窗口不得整窗清零');
});

test('不同 IP 之间互不影响（单 IP 限流的语义）', () => {
	const c = clock();
	const limiter = new RateLimiter({ now: c.now });
	for (let i = 0; i < DEFAULT_LIMITS.login.limit; i += 1) {
		limiter.hit('login', '10.0.0.4');
	}
	assert.equal(limiter.hit('login', '10.0.0.4').allowed, false);
	assert.equal(limiter.hit('login', '10.0.0.5').allowed, true, '其它 IP 不应被连坐');
});

test('不同级之间互不影响（登录超限不阻塞读取）', () => {
	const c = clock();
	const limiter = new RateLimiter({ now: c.now });
	for (let i = 0; i < DEFAULT_LIMITS.login.limit; i += 1) {
		limiter.hit('login', '10.0.0.6');
	}
	assert.equal(limiter.hit('login', '10.0.0.6').allowed, false);
	assert.equal(limiter.hit('read', '10.0.0.6').allowed, true);
	assert.equal(limiter.hit('write', '10.0.0.6').allowed, true);
});

test('peek 不消耗配额，reset 可清空计数', () => {
	const c = clock();
	const limiter = new RateLimiter({ now: c.now });
	limiter.hit('login', '10.0.0.7');
	assert.equal(limiter.peek('login', '10.0.0.7').used, 1);
	assert.equal(limiter.peek('login', '10.0.0.7').used, 1, 'peek 不应计数');

	limiter.reset('login', '10.0.0.7');
	assert.equal(limiter.peek('login', '10.0.0.7').used, 0);
});

test('retryAfterMs 指向窗口滑出时刻，换算为秒至少 1', () => {
	const c = clock();
	const limiter = new RateLimiter({ now: c.now });
	const limit = DEFAULT_LIMITS.login.limit;
	for (let i = 0; i < limit; i += 1) limiter.hit('login', '10.0.0.8');
	c.advance(30_000); // 半窗后超限
	const denied = limiter.hit('login', '10.0.0.8');
	assert.equal(denied.allowed, false);
	// 还剩约 30 秒最早的请求才滑出
	assert.ok(denied.retryAfterMs >= 29_000 && denied.retryAfterMs <= 30_000);
	assert.equal(retryAfterSeconds(denied), 30);
});

test('prune 清理窗口外的时间戳，防止 Map 无限增长', () => {
	const c = clock();
	const limiter = new RateLimiter({ now: c.now });
	limiter.hit('read', '10.0.0.9');
	limiter.hit('read', '10.0.0.10');
	c.advance(120_000);
	assert.ok(limiter.prune() > 0, '窗口外的 IP 桶应被清理');
	assert.equal(limiter.peek('read', '10.0.0.9').used, 0);
});

test('未知分级抛错（防止调用方自造级别绕过分级）', () => {
	const limiter = new RateLimiter();
	assert.throws(
		// @ts-expect-error —— 故意传枚举外的值
		() => limiter.hit('unlimited', '127.0.0.1'),
		RangeError,
	);
});

test('三个分级都已定义（RATE_TIERS 与 DEFAULT_LIMITS 不漂移）', () => {
	for (const tier of RATE_TIERS) {
		assert.ok(DEFAULT_LIMITS[tier] !== undefined, `分级 ${tier} 缺少默认配额`);
	}
	assert.equal(RATE_TIERS.length, 3);
});
