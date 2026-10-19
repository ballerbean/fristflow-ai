/**
 * Workers 侧分级限流（M1a）——存储后端从内存 Map 换成 KV，**判定逻辑不动**。
 *
 * 复用 tools/admin/server/ratelimit.ts 的分级表（DEFAULT_LIMITS / RATE_TIERS）与
 * retryAfterSeconds——那个文件只有 `import type node:http`（类型擦除）与纯逻辑，
 * 无运行期 node 依赖，可被本文件直接 import，配额数值只有一份、不会漂移。
 *
 * 滑动窗口语义（ratelimit.ts 原样保留）：
 *   - 每 (级, IP) 一个窗口内时间戳队列；超过 windowMs 的戳被滤掉；
 *   - 允许 = used <= limit；**被拒的请求也计入**（否则爆破可靠「被拒不占配额」重试）；
 *   - Retry-After = 最早戳 + windowMs - now（至少 1 秒）。
 *
 * KV 载体与一致性取舍：
 *   - 键 `rl:<tier>:<ip>`，值 = 窗口内时间戳的 JSON 数组，写回时带
 *     `expirationTtl = windowMs/1000`，过期键由 KV 自动清理（无需 prune）；
 *   - KV 是读-改-写且最终一致，并发下可能少计——对「本地单用户 + 人工操作」量级
 *     可接受；真正的爆破防护还有 AuthGuard 锁定期与 CF 边缘限流兜底。
 *
 * 客户端 IP：Workers 无 socket，改用 CF-Connecting-IP（Cloudflare 边缘写入、
 * 客户端不可伪造，是 socket 远端地址在 Workers 的对等物）；取不到回 'unknown'。
 */

import {
	DEFAULT_LIMITS,
	RATE_TIERS,
	retryAfterSeconds,
	type RateLimit,
	type RateTier,
	type RateVerdict,
} from '../../tools/admin/server/ratelimit.ts';
import type { ApiRouteDefinition } from '../../tools/admin/shared/protocol.ts';
import type { KVNamespace } from './env.ts';

export { DEFAULT_LIMITS, RATE_TIERS, retryAfterSeconds };
export type { RateTier, RateVerdict, RateLimit };

/**
 * 端点 → 限流分级（security.ts 的 rateTierOfRoute 搬移，判定不变）。
 *
 * 读操作（GET）宽、写操作严、未知路径按最严写级（deny-by-default：新端点不因
 * 「忘了登记」而自动获得更宽额度）。返回 null 表示不分级（登录握手由调用方
 * 单独按 login 级处理）。
 */
export function rateTierOfRoute(route: ApiRouteDefinition | undefined): RateTier | null {
	if (route === undefined) return 'write';
	return route.method === 'GET' ? 'read' : 'write';
}

/** 分级限流器（KV 载体）。 */
export class RateLimiterKV {
	private readonly kv: KVNamespace;
	private readonly now: () => number;
	private readonly limits: Record<RateTier, RateLimit>;

	constructor(
		kv: KVNamespace,
		now: () => number,
		limits: Record<RateTier, RateLimit> = DEFAULT_LIMITS,
	) {
		this.kv = kv;
		this.now = now;
		this.limits = limits;
	}

	/** 该级配额（只读副本）。 */
	limitOf(tier: RateTier): RateLimit {
		return { ...this.limits[tier] };
	}

	/**
	 * 计入一次请求并给出判定（允许与被拒都入队）。
	 *
	 * 与 ratelimit.ts 的 hit 同一判定，只是把「内存队列」换成「KV 读-改-写」。
	 */
	async hit(tier: RateTier, ip: string): Promise<RateVerdict> {
		if (!RATE_TIERS.includes(tier)) {
			throw new RangeError(`未知限流分级：${String(tier)}（只能是 ${RATE_TIERS.join(' / ')}）`);
		}
		const { limit, windowMs } = this.limits[tier];
		const now = this.now();
		const floor = now - windowMs;
		const key = `rl:${tier}:${ip}`;

		const stored = await this.kv.get(key, { type: 'json' });
		const prior = Array.isArray(stored)
			? (stored as unknown[]).filter((n): n is number => typeof n === 'number')
			: [];
		const timestamps = prior.filter((ts) => ts > floor);
		timestamps.push(now);

		const used = timestamps.length;
		const allowed = used <= limit;
		const retryAfterMs = allowed ? 0 : Math.max(1, (timestamps[0] ?? now) + windowMs - now);

		await this.kv.put(key, JSON.stringify(timestamps), {
			expirationTtl: Math.max(1, Math.ceil(windowMs / 1000)),
		});
		return { allowed, used, limit, retryAfterMs };
	}
}

/** 从 Request 取客户端 IP（只信 CF-Connecting-IP，不读可伪造的 X-Forwarded-For）。 */
export function clientIpOf(request: Request): string {
	return request.headers.get('CF-Connecting-IP') ?? 'unknown';
}
