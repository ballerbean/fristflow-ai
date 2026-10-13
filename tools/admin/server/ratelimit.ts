/**
 * admin 端点分级限流（A12 交付物 2）。
 *
 * 设计依据：docs/admin-架构设计.md §5「限流（配合 #1/#4）」——单 IP 超频 → 429，
 *           按端点分级（读宽、写严、登录最严），默认写操作 60 次/分钟。
 * 威胁定位：TM-005（high）——部署凭据/令牌被暴力枚举或自动化滥用。
 *
 * 分级不是「多一个数字」，而是**按操作的可逆性定价**：
 *   读操作宽——GET 只读，重复调用最坏是多打几次日志；
 *   写操作严——上传/发布会改变站点内容，且受 A06 的三道闸保护，
 *             限流在这里的作用是「别让爆破脚本无限重试」；
 *   登录最严——令牌是单用户本地工具的入口，密码喷射的收益最高、代价最低，
 *               因此窗口最短、配额最小。
 *
 * 实现取向：滑动窗口 + 每 IP 每级一个时间戳队列。
 *   不用固定窗口（`每分钟清零`）：那会让边界处塞进两倍流量（第 59 秒 60 次 +
 *   第 61 秒 60 次，实际 2 秒内 120 次），正是爆破最理想的形状。
 *   不用计数器 + 锁：时间戳队列本身是原子的（单线程 Node），且天然支持
 *   「还剩多少配额」这类查询，便于给前端返回 Retry-After。
 *
 * 内存有界：每级每 IP 最多存 windowMs 内的时间戳（受配额约束，天然有界）；
 * 长期不活跃的 IP 由 prune() 清理，防止 Map 无限增长。
 */

import type { IncomingMessage } from 'node:http';

/** 限流分级的端点分类。取值封闭，防止调用方自造级别绕过分级。 */
export const RATE_TIERS = ['read', 'write', 'login'] as const;

export type RateTier = (typeof RATE_TIERS)[number];

/**
 * 分级配额。数值取「本地单用户 + 人工操作」的量级：
 *   read  —— 240/分钟：一次刷新页面会并发拉十几条，留足余量；
 *   write —— 60/分钟 ：对齐 A06 默认值，人工上传远够，脚本爆破很快撞墙；
 *   login —— 5/分钟  ：密码喷射在 5 次/分钟下需要 12 小时才试 3600 次，
 *                      而本地工具一天最多登录几十次，误伤为零。
 */
export const DEFAULT_LIMITS: Readonly<Record<RateTier, RateLimit>> = Object.freeze({
	read: Object.freeze({ limit: 240, windowMs: 60_000 }),
	write: Object.freeze({ limit: 60, windowMs: 60_000 }),
	login: Object.freeze({ limit: 5, windowMs: 60_000 }),
});

export interface RateLimit {
	/** 窗口内允许的最大请求数。 */
	limit: number;
	/** 窗口长度（毫秒）。 */
	windowMs: number;
}

/** 一次限流判定的结果。 */
export interface RateVerdict {
	allowed: boolean;
	/** 该 IP 在该级当前窗口内已计入的请求数（含本次）。 */
	used: number;
	/** 该级的窗口上限。 */
	limit: number;
	/** 距离窗口滑出还有多少毫秒（被拒时才需要，用于 Retry-After）。 */
	retryAfterMs: number;
}

export interface RateLimiterOptions {
	/** 覆盖默认配额；未指定的级沿用 DEFAULT_LIMITS。 */
	limits?: Partial<Record<RateTier, Partial<RateLimit>>>;
	/** 时钟注入（测试用），返回毫秒时间戳。 */
	now?: () => number;
}

/**
 * 提取请求的客户端 IP。
 *
 * 只信任 socket 远端地址，**不读** `X-Forwarded-For` / `X-Real-IP`：
 * 这两个头可被客户端任意伪造，读了就等于允许任意 IP 绕过单 IP 限流。
 * admin 只绑环回、前置反代尚未引入（见架构设计 §10 开放问题），
 * 因此 socket 地址既是真值也是唯一可用的键。
 */
export function clientIp(req: IncomingMessage): string {
	return req.socket?.remoteAddress ?? 'unknown';
}

/**
 * 分级限流器。
 *
 * 用法：
 *   const limiter = new RateLimiter();
 *   const verdict = limiter.hit('login', clientIp(req));
 *   if (!verdict.allowed) { res.writeHead(429, ...); return; }
 */
export class RateLimiter {
	private readonly limits: Record<RateTier, RateLimit>;
	private readonly now: () => number;
	/** 级 → IP → 窗口内的时间戳队列。 */
	private readonly buckets = new Map<RateTier, Map<string, number[]>>();

	constructor(options: RateLimiterOptions = {}) {
		this.now = options.now ?? (() => Date.now());
		this.limits = {
			read: { ...DEFAULT_LIMITS.read, ...options.limits?.read },
			write: { ...DEFAULT_LIMITS.write, ...options.limits?.write },
			login: { ...DEFAULT_LIMITS.login, ...options.limits?.login },
		};
	}

	/** 该级的配额（只读副本）。 */
	limitOf(tier: RateTier): RateLimit {
		return { ...this.limits[tier] };
	}

	/**
	 * 计入一次请求并给出判定。
	 *
	 * 允许时把本次时间戳入队；拒绝时**同样入队**——这是有意的：
	 * 若拒绝不计入，攻击者可用「被拒的请求不占配额」的特性持续重试，
	 * 使限流形同虚设。代价是合法用户在超限期间继续被拒（正确行为）。
	 */
	hit(tier: RateTier, ip: string): RateVerdict {
		if (!RATE_TIERS.includes(tier)) {
			throw new RangeError(`未知限流分级：${String(tier)}（只能是 ${RATE_TIERS.join(' / ')}）`);
		}
		const { limit, windowMs } = this.limits[tier];
		const now = this.now();
		const floor = now - windowMs;

		const perIp = this.buckets.get(tier) ?? new Map<string, number[]>();
		if (!this.buckets.has(tier)) this.buckets.set(tier, perIp);

		const timestamps = (perIp.get(ip) ?? []).filter((ts) => ts > floor);
		timestamps.push(now);
		perIp.set(ip, timestamps);

		const used = timestamps.length;
		const allowed = used <= limit;
		const retryAfterMs = allowed ? 0 : Math.max(1, timestamps[0]! + windowMs - now);
		return { allowed, used, limit, retryAfterMs };
	}

	/** 只看不计数（用于状态查询/健康检查，不消耗配额）。 */
	peek(tier: RateTier, ip: string): RateVerdict {
		if (!RATE_TIERS.includes(tier)) {
			throw new RangeError(`未知限流分级：${String(tier)}（只能是 ${RATE_TIERS.join(' / ')}）`);
		}
		const { limit, windowMs } = this.limits[tier];
		const now = this.now();
		const timestamps = (this.buckets.get(tier)?.get(ip) ?? []).filter((ts) => ts > now - windowMs);
		const used = timestamps.length;
		const allowed = used < limit;
		const retryAfterMs = allowed ? 0 : Math.max(1, timestamps[0]! + windowMs - now);
		return { allowed, used, limit, retryAfterMs };
	}

	/** 重置某个 IP 在某级的计数（登录成功后调用，见 login 的特殊语义）。 */
	reset(tier: RateTier, ip: string): void {
		this.buckets.get(tier)?.delete(ip);
	}

	/**
	 * 清理窗口外的时间戳与空 IP 桶，防止 Map 无限增长。
	 * 返回清理掉的 IP 桶数量（便于测试与运维观测）。
	 */
	prune(): number {
		const now = this.now();
		let removed = 0;
		for (const tier of RATE_TIERS) {
			const perIp = this.buckets.get(tier);
			if (perIp === undefined) continue;
			const floor = now - this.limits[tier].windowMs;
			for (const [ip, timestamps] of [...perIp.entries()]) {
				const alive = timestamps.filter((ts) => ts > floor);
				if (alive.length === 0) {
					perIp.delete(ip);
					removed += 1;
				} else {
					perIp.set(ip, alive);
				}
			}
		}
		return removed;
	}
}

/**
 * 把 retryAfterMs 换算为 HTTP `Retry-After` 头（秒，向上取整，至少 1 秒）。
 */
export function retryAfterSeconds(verdict: RateVerdict): number {
	return Math.max(1, Math.ceil(verdict.retryAfterMs / 1000));
}
