/**
 * auth.ts 单测（A03 交付物 3）。
 *
 * 覆盖三组性质：
 *   1. 纯函数：令牌生成形态、常量时间判等、Bearer 解析、环回判定；
 *   2. 鉴权闸：正确/缺失/错误令牌的判定；
 *   3. 锁定机制：连续 5 次失败锁 15 分钟，**用注入时钟推进**验证，不 sleep。
 *
 * 时钟注入：所有时间相关断言都推进一个可控计数器，绝不用真实等待——
 * 这样测试是确定性的、毫秒级完成，且能精确验证「窗口边界」这类语义。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
	AuthGuard,
	MAX_FAILED_ATTEMPTS,
	LOCKOUT_MS,
	MAX_CANDIDATE_TOKEN_LENGTH,
	TOKEN_BYTES,
	constantTimeEqual,
	generateToken,
	isLoopbackAddress,
	parseBearer,
} from './auth.ts';

/** 可控时钟：按毫秒推进。与 ratelimit.test.ts 同款，保持仓库内一致。 */
function clock(start = 0): { now: () => number; advance: (ms: number) => void } {
	let t = start;
	return { now: () => t, advance: (ms: number) => (t += ms) };
}

/** 一枚形态合法的固定令牌（供需要确定性输入的用例）。 */
const FIXED_TOKEN = 'a'.repeat(TOKEN_BYTES * 2);

// ============================================================================
// 一、令牌生成与判等
// ============================================================================

test('生成的令牌是固定长度的小写十六进制', () => {
	const token = generateToken();
	assert.equal(token.length, TOKEN_BYTES * 2);
	assert.match(token, /^[0-9a-f]+$/);
});

test('两次生成的令牌不同（随机性）', () => {
	const a = generateToken();
	const b = generateToken();
	assert.notEqual(a, b);
});

test('常量时间判等：相等为真、不等为假', () => {
	assert.equal(constantTimeEqual(FIXED_TOKEN, FIXED_TOKEN), true);
	assert.equal(constantTimeEqual(FIXED_TOKEN, `${'a'.repeat(TOKEN_BYTES * 2 - 1)}b`), false);
});

test('常量时间判等：长度不同直接判否，且不抛错', () => {
	// timingSafeEqual 对不等长会抛错；constantTimeEqual 必须把它吞成 false。
	assert.equal(constantTimeEqual('short', FIXED_TOKEN), false);
	assert.equal(constantTimeEqual('', FIXED_TOKEN), false);
});

// ============================================================================
// 二、Bearer 解析
// ============================================================================

test('Bearer 解析：标准形态', () => {
	assert.equal(parseBearer(`Bearer ${FIXED_TOKEN}`), FIXED_TOKEN);
});

test('Bearer 解析：方案名大小写不敏感、允许多个空格与尾随空白', () => {
	assert.equal(parseBearer(`bearer   ${FIXED_TOKEN}`), FIXED_TOKEN);
	assert.equal(parseBearer(`BEARER ${FIXED_TOKEN}  `), FIXED_TOKEN);
});

test('Bearer 解析：缺失 / 方案不符 / 空令牌 → null', () => {
	assert.equal(parseBearer(undefined), null);
	assert.equal(parseBearer(''), null);
	assert.equal(parseBearer(FIXED_TOKEN), null); // 无方案前缀
	assert.equal(parseBearer('Basic abc'), null);
	assert.equal(parseBearer('Bearer'), null); // 有方案无令牌
	assert.equal(parseBearer('Bearer '), null);
});

// ============================================================================
// 三、环回判定
// ============================================================================

test('环回判定：接受 IPv4 环回全域与 IPv6 ::1', () => {
	assert.equal(isLoopbackAddress('127.0.0.1'), true);
	assert.equal(isLoopbackAddress('127.5.5.5'), true);
	assert.equal(isLoopbackAddress('::1'), true);
	assert.equal(isLoopbackAddress('[::1]'), true);
	assert.equal(isLoopbackAddress('::ffff:127.0.0.1'), true);
});

test('环回判定：拒绝非环回、通配地址与缺失', () => {
	assert.equal(isLoopbackAddress('0.0.0.0'), false, '0.0.0.0 是通配地址，绝不能当作环回');
	assert.equal(isLoopbackAddress('192.168.1.10'), false);
	assert.equal(isLoopbackAddress('10.0.0.1'), false);
	assert.equal(isLoopbackAddress('::ffff:192.168.1.1'), false);
	assert.equal(isLoopbackAddress('::'), false);
	assert.equal(isLoopbackAddress(undefined), false);
	assert.equal(isLoopbackAddress(null), false);
	assert.equal(isLoopbackAddress(''), false);
	assert.equal(isLoopbackAddress('not-an-ip'), false);
});

// ============================================================================
// 四、鉴权闸：基本判定
// ============================================================================

test('构造拒绝形态非法的令牌（拒绝以弱令牌启动）', () => {
	assert.throws(() => new AuthGuard({ token: 'short' }), /令牌形态非法/);
	assert.throws(() => new AuthGuard({ token: 'A'.repeat(TOKEN_BYTES * 2) }), /令牌形态非法/); // 大写
	assert.throws(() => new AuthGuard({ token: '' }), /令牌形态非法/);
});

test('正确令牌 → ok，并清零失败计数', () => {
	const guard = new AuthGuard({ token: FIXED_TOKEN });
	guard.verify('wrong');
	guard.verify('wrong');
	assert.equal(guard.failures, 2);
	const result = guard.verify(FIXED_TOKEN);
	assert.equal(result.ok, true);
	assert.equal(result.reason, 'ok');
	assert.equal(guard.failures, 0, '成功必须清零失败计数');
});

test('错误令牌 → invalid', () => {
	const guard = new AuthGuard({ token: FIXED_TOKEN });
	const result = guard.verify('b'.repeat(TOKEN_BYTES * 2));
	assert.equal(result.ok, false);
	assert.equal(result.reason, 'invalid');
});

test('verifyHeader：缺失头 → missing，错误 → invalid，正确 → ok', () => {
	const guard = new AuthGuard({ token: FIXED_TOKEN });
	assert.equal(guard.verifyHeader(undefined).reason, 'missing');
	assert.equal(guard.verifyHeader('Bearer nope').reason, 'invalid');
	assert.equal(guard.verifyHeader(`Bearer ${FIXED_TOKEN}`).reason, 'ok');
});

test('超长候选令牌直接判否（拒绝服务面）', () => {
	const guard = new AuthGuard({ token: FIXED_TOKEN });
	const result = guard.verify('a'.repeat(MAX_CANDIDATE_TOKEN_LENGTH + 1));
	assert.equal(result.ok, false);
	assert.equal(result.reason, 'invalid');
});

// ============================================================================
// 五、锁定机制（注入时钟）
// ============================================================================

test('连续 5 次失败触发锁定，第 5 次即返回 locked', () => {
	const c = clock();
	const guard = new AuthGuard({ token: FIXED_TOKEN, now: c.now });
	for (let i = 1; i < MAX_FAILED_ATTEMPTS; i += 1) {
		const r = guard.verify('wrong');
		assert.equal(r.reason, 'invalid', `第 ${i} 次应为 invalid 而非锁定`);
	}
	const fifth = guard.verify('wrong');
	assert.equal(fifth.ok, false);
	assert.equal(fifth.reason, 'locked', '第 5 次失败应立即锁定');
	assert.equal(fifth.retryAfterMs, LOCKOUT_MS);
});

test('锁定期内即使令牌正确也拒绝，且不累加失败计数', () => {
	const c = clock();
	const guard = new AuthGuard({ token: FIXED_TOKEN, now: c.now });
	for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) guard.verify('wrong');
	assert.equal(guard.isLocked(), true);

	// 正确令牌在锁定期内仍被拒。
	const blocked = guard.verify(FIXED_TOKEN);
	assert.equal(blocked.ok, false);
	assert.equal(blocked.reason, 'locked');

	// 锁定期内的调用不改变失败计数（解锁后仍从零开始）。
	const failuresDuringLock = guard.failures;
	guard.verify('wrong');
	guard.verify(FIXED_TOKEN);
	assert.equal(guard.failures, failuresDuringLock, '锁定期内不得累加失败计数');
});

test('锁定 15 分钟后自动解锁（推进时钟，不 sleep）', () => {
	const c = clock();
	const guard = new AuthGuard({ token: FIXED_TOKEN, now: c.now });
	for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) guard.verify('wrong');
	assert.equal(guard.verify(FIXED_TOKEN).ok, false, '锁定中');

	// 差 1 毫秒仍未解锁。
	c.advance(LOCKOUT_MS - 1);
	assert.equal(guard.isLocked(), true);
	assert.equal(guard.verify(FIXED_TOKEN).ok, false);

	// 越过锁定窗口即解锁。
	c.advance(1);
	assert.equal(guard.isLocked(), false);
	const after = guard.verify(FIXED_TOKEN);
	assert.equal(after.ok, true, '窗口到期后正确令牌应放行');
	assert.equal(guard.failures, 0);
});

test('锁定到期后重新给满 5 次（计数归零）', () => {
	const c = clock();
	const guard = new AuthGuard({ token: FIXED_TOKEN, now: c.now });
	for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) guard.verify('wrong');
	c.advance(LOCKOUT_MS);
	// 解锁后第 1 次失败是 invalid（而非立刻又锁定）。
	assert.equal(guard.verify('wrong').reason, 'invalid');
});

test('中途成功会打断「连续」：4 次失败 + 成功 + 4 次失败 不触发锁定', () => {
	const c = clock();
	const guard = new AuthGuard({ token: FIXED_TOKEN, now: c.now });
	for (let i = 0; i < 4; i += 1) guard.verify('wrong');
	assert.equal(guard.verify(FIXED_TOKEN).ok, true);
	for (let i = 0; i < 4; i += 1) {
		assert.equal(guard.verify('wrong').reason, 'invalid', '成功后计数已清零，不应锁定');
	}
	assert.equal(guard.isLocked(), false);
});

test('缺失令牌同样计入失败（否则可用不带头无限试探）', () => {
	const c = clock();
	const guard = new AuthGuard({ token: FIXED_TOKEN, now: c.now });
	for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) guard.verifyHeader(undefined);
	assert.equal(guard.isLocked(), true);
});

test('lockRemainingMs 随时钟递减', () => {
	const c = clock();
	const guard = new AuthGuard({ token: FIXED_TOKEN, now: c.now });
	for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) guard.verify('wrong');
	assert.equal(guard.lockRemainingMs(), LOCKOUT_MS);
	c.advance(60_000);
	assert.equal(guard.lockRemainingMs(), LOCKOUT_MS - 60_000);
});
