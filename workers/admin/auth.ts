/**
 * Workers 侧令牌鉴权闸（M1a）——AuthGuard 逻辑移植，失败计数/锁定时限 → KV。
 *
 * 来源：tools/admin/server/auth.ts。锁定语义**一字不改**（§4.1）：
 *   - 连续 5 次失败锁定 15 分钟；「连续」以**成功清零**为界；
 *   - 锁定期内不消耗计数、不重置计时，只等窗口到期；到期后计数归零重给满 5 次；
 *   - 缺失令牌同样计入失败（否则「不带头」可无限试探）；
 *   - 锁定即刻生效，本次也按 locked 返回（401 + Retry-After）。
 * 时钟经构造注入（测试用 ADMIN_NOW_MS 驱动，**不用 sleep**）。
 *
 * 存储：单用户单令牌，故锁定期状态只有一份，存 KV 键 `auth:v1` = { f, u }。
 * 成功即删键（清零）；失败/锁定写入并带 LOCKOUT_MS 过期（半锁状态最终自清）。
 * KV 读-改-写最终一致，并发下可能少计——单用户量级可接受，且 CF 边缘限流兜底。
 */

import { constantTimeEqual, randomHex } from './crypto.ts';
import type { KVNamespace } from './env.ts';

/** 随机令牌字节数。16 字节 = 128 位熵（auth.ts 同值）。 */
export const TOKEN_BYTES = 16;

/** 连续失败多少次后锁定。 */
export const MAX_FAILED_ATTEMPTS = 5;

/** 锁定时长：15 分钟（毫秒）。 */
export const LOCKOUT_MS = 15 * 60 * 1000;

/** 判等前的长度上限：超过此长度的候选令牌直接判否（拒绝服务面，auth.ts 同值）。 */
export const MAX_CANDIDATE_TOKEN_LENGTH = TOKEN_BYTES * 2 * 4;

/** 令牌长度固定为 TOKEN_BYTES 的十六进制展开（32）。 */
const TOKEN_LENGTH = TOKEN_BYTES * 2;

/** 令牌形态：小写十六进制，长度固定。 */
const TOKEN_PATTERN = new RegExp(`^[0-9a-f]{${TOKEN_LENGTH}}$`);

/** 生成一枚随机令牌（Web Crypto，128 位熵）。 */
export function generateToken(): string {
	return randomHex(TOKEN_BYTES);
}

/**
 * 从 Authorization 头解析 Bearer 令牌（auth.ts 的 parseBearer 逐字搬移）。
 * 接受 `Bearer <token>`，方案名大小写不敏感；缺失/不符/空令牌返回 null。
 */
export function parseBearer(header: string | undefined): string | null {
	if (header === undefined) return null;
	const match = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(header);
	return match === null ? null : match[1]!;
}

/** 鉴权成功。 */
export interface AuthSuccess {
	readonly ok: true;
	readonly reason: 'ok';
	readonly retryAfterMs: 0;
}

/** 鉴权失败：缺失 / 错误 / 锁定。 */
export interface AuthFailure {
	readonly ok: false;
	readonly reason: 'missing' | 'invalid' | 'locked';
	readonly retryAfterMs: number;
}

export type AuthResult = AuthSuccess | AuthFailure;

/** KV 里的锁定期状态。f=连续失败数，u=锁定截止毫秒戳（0=未锁）。 */
interface LockState {
	f: number;
	u: number;
}

const AUTH_KEY = 'auth:v1';

/** 令牌鉴权闸（KV 载体）。 */
export class AuthGuard {
	private readonly kv: KVNamespace;
	private readonly token: string;
	private readonly now: () => number;

	constructor(kv: KVNamespace, token: string, now: () => number) {
		if (!TOKEN_PATTERN.test(token)) {
			throw new Error(
				`令牌形态非法：必须是 ${TOKEN_LENGTH} 位小写十六进制（generateToken() 的产物）。拒绝以弱令牌启动。`,
			);
		}
		this.kv = kv;
		this.token = token;
		this.now = now;
	}

	private async load(): Promise<LockState> {
		const stored = await this.kv.get(AUTH_KEY, { type: 'json' });
		if (typeof stored !== 'object' || stored === null) {
			return { f: 0, u: 0 };
		}
		const rec = stored as Partial<LockState>;
		return {
			f: typeof rec.f === 'number' && rec.f >= 0 ? Math.floor(rec.f) : 0,
			u: typeof rec.u === 'number' && rec.u >= 0 ? rec.u : 0,
		};
	}

	private async save(state: LockState): Promise<void> {
		await this.kv.put(AUTH_KEY, JSON.stringify(state), {
			expirationTtl: Math.max(1, Math.ceil(LOCKOUT_MS / 1000)),
		});
	}

	/** 若锁定窗口已过，清空锁定与失败计数（必须在每次判定最前面调用）。 */
	private async refreshLockState(state: LockState): Promise<LockState> {
		if (state.u !== 0 && this.now() >= state.u) {
			const fresh = { f: 0, u: 0 };
			await this.save(fresh);
			return fresh;
		}
		return state;
	}

	/** 当前是否处于锁定期。 */
	async isLocked(): Promise<boolean> {
		const state = await this.load();
		return state.u !== 0 && this.now() < state.u;
	}

	/** 校验一枚候选令牌（auth.ts 的 verify 判定逐字保留，存储换 KV）。 */
	async verify(candidate: string | null): Promise<AuthResult> {
		const state = await this.refreshLockState(await this.load());
		if (state.u !== 0 && this.now() < state.u) {
			return { ok: false, reason: 'locked', retryAfterMs: Math.max(0, state.u - this.now()) };
		}
		if (
			candidate === null ||
			candidate.length === 0 ||
			candidate.length > MAX_CANDIDATE_TOKEN_LENGTH ||
			!constantTimeEqual(candidate, this.token)
		) {
			return this.registerFailure(state, 'invalid');
		}
		// 成功：清零并解除锁定。
		await this.kv.delete(AUTH_KEY);
		return { ok: true, reason: 'ok', retryAfterMs: 0 };
	}

	/** 校验 Authorization 头；缺失 → missing（同样计入失败）。 */
	async verifyHeader(header: string | undefined): Promise<AuthResult> {
		const state = await this.refreshLockState(await this.load());
		if (state.u !== 0 && this.now() < state.u) {
			return { ok: false, reason: 'locked', retryAfterMs: Math.max(0, state.u - this.now()) };
		}
		const token = parseBearer(header);
		if (token === null) {
			return this.registerFailure(state, 'missing');
		}
		return this.verify(token);
	}

	/**
	 * 计一次失败；达阈值即锁定并**即刻按 locked 返回**（auth.ts 的 registerFailure 对等）。
	 * 返回的是鉴权结果（locked 或 missing/invalid），与 Node 版一致——锁定那次也让
	 * 调用方拿到 locked（401 + Retry-After），而不是 invalid。
	 */
	private async registerFailure(
		state: LockState,
		reason: 'missing' | 'invalid',
	): Promise<AuthResult> {
		const f = state.f + 1;
		if (f >= MAX_FAILED_ATTEMPTS) {
			await this.save({ f, u: this.now() + LOCKOUT_MS });
			return { ok: false, reason: 'locked', retryAfterMs: LOCKOUT_MS };
		}
		await this.save({ f, u: 0 });
		return { ok: false, reason, retryAfterMs: 0 };
	}
}
