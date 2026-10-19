/**
 * Workers 侧三道安全闸（M1a）：同源强校验 + CSRF 一次性（KV）+ 分级限流。
 *
 * 来源：tools/admin/server/security.ts。三道闸的**判序与判定规则一字不改**
 * （§5 防护 1）：同源 → CSRF → 限流，令牌鉴权在其之前由 index.ts 先行。
 * 变化的只有存储：CSRF 一次性令牌从内存 Map 换成 KV 发/存/删；限流计数走 KV
 * （ratelimit.ts）。零新增依赖、不回显 token/来源值。
 *
 * origin 白名单（交付物 2）：从 Node 版「仅环回 socket」改为「**站长域名 +
 * localhost 开发用**，可配置」——Workers 无 socket 环回概念，来源判定上移到
 * Origin/Referer 白名单。缺省给 localhost 开发两项；生产经
 * env.ADMIN_ALLOWED_ORIGINS 注入站长域名（逗号分隔）。**注入只换白名单内容，
 * 不换判定规则**（精确命中 / Referer 兜底 / 双缺失即拒三条不动）。
 */

import { CSRF_HEADER } from '../../tools/admin/shared/protocol.ts';
import type { ApiError } from '../../tools/admin/shared/types.ts';
import { apiError, sendError } from './errors.ts';
import { randomHex } from './crypto.ts';
import { RateLimiterKV, rateTierOfRoute, clientIpOf } from './ratelimit.ts';
import { routeOf } from './routes.ts';
import type { KVNamespace } from './env.ts';

/** CSRF token 字节数。32 字节 = 256 位熵，十六进制 64 字符。 */
export const CSRF_TOKEN_BYTES = 32;

/** CSRF token 有效期（毫秒）。2 小时（security.ts 同值）。 */
export const CSRF_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

/** 判等前长度上限。 */
export const MAX_CSRF_TOKEN_LENGTH = CSRF_TOKEN_BYTES * 2 * 4;

/**
 * 默认同源白名单（wrangler dev 默认端口 8787 的 localhost 两项）。
 *
 * **生产必须经 env.ADMIN_ALLOWED_ORIGINS 注入站长域名**——写死的域名会让
 * 「允许哪些源」散落在源码里，且不同环境（本地/预览/生产）需要不同集合。
 * 这里只给本地开发可用的缺省，不预设任何看起来像生产的域名。
 */
export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [
	'http://localhost:8787',
	'http://127.0.0.1:8787',
];

/** 解析 env 的同源白名单（逗号分隔、去空白、去空项）；缺省走默认集合。 */
export function allowedOriginsOf(raw: string | undefined): readonly string[] {
	if (typeof raw !== 'string') return DEFAULT_ALLOWED_ORIGINS;
	const items = raw
		.split(',')
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
	return items.length > 0 ? items : DEFAULT_ALLOWED_ORIGINS;
}

/** 同源判定的结果。 */
export interface OriginVerdict {
	readonly ok: boolean;
	readonly reason: 'ok' | 'missing' | 'mismatch' | 'malformed';
}

/**
 * 判定请求是否来自允许的同源（security.ts 的 verifyOrigin 逐字搬移）。
 *
 * 判序：有 Origin → 精确命中白名单；无 Origin 有 Referer → 取 origin 比对；
 * 两者皆无 → 拒（deny-by-default）。Referer 用 URL 解析而非字符串截断。
 */
export function verifyOrigin(
	origin: string | null,
	referer: string | null,
	expectedOrigins: readonly string[],
): OriginVerdict {
	if (typeof origin === 'string' && origin.length > 0) {
		return expectedOrigins.includes(origin)
			? { ok: true, reason: 'ok' }
			: { ok: false, reason: 'mismatch' };
	}
	if (typeof referer === 'string' && referer.length > 0) {
		let parsed: URL;
		try {
			parsed = new URL(referer);
		} catch {
			return { ok: false, reason: 'malformed' };
		}
		return expectedOrigins.includes(parsed.origin)
			? { ok: true, reason: 'ok' }
			: { ok: false, reason: 'mismatch' };
	}
	return { ok: false, reason: 'missing' };
}

/** CSRF 校验结果。 */
export type CsrfVerdict =
	| { readonly ok: true }
	| { readonly ok: false; readonly reason: 'missing' | 'invalid' | 'consumed' | 'expired' };

/** 签发结果；token 本体只出现在这里（交给浏览器，此后绝不入日志）。 */
export interface CsrfIssueResult {
	readonly token: string;
	readonly expiresAt: number;
}

/** 三道闸持有者。CSRF 令牌存 KV（一次性：验过即删），限流走 RateLimiterKV。 */
export class SecurityGate {
	private readonly kv: KVNamespace;
	private readonly now: () => number;
	private readonly csrfTtlMs: number;
	private readonly allowedOrigins: readonly string[];
	readonly limiter: RateLimiterKV;

	constructor(options: {
		kv: KVNamespace;
		now: () => number;
		allowedOrigins?: readonly string[];
		csrfTtlMs?: number;
		rateLimiter: RateLimiterKV;
	}) {
		this.kv = options.kv;
		this.now = options.now;
		this.csrfTtlMs = options.csrfTtlMs ?? CSRF_TOKEN_TTL_MS;
		this.allowedOrigins = options.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS;
		this.limiter = options.rateLimiter;
	}

	/** 同源校验（白名单构造时定，判定口径一致）。 */
	checkOrigin(request: Request): boolean {
		return verifyOrigin(
			request.headers.get('origin'),
			request.headers.get('referer'),
			this.allowedOrigins,
		).ok;
	}

	/** 签发一枚一次性 CSRF token（登录握手成功后调用）。 */
	async issueCsrf(): Promise<CsrfIssueResult> {
		const token = randomHex(CSRF_TOKEN_BYTES);
		const expiresAt = this.now() + this.csrfTtlMs;
		await this.kv.put(`csrf:${token}`, String(expiresAt), {
			expirationTtl: Math.max(1, Math.ceil(this.csrfTtlMs / 1000)),
		});
		return { token, expiresAt };
	}

	/**
	 * 校验一枚 CSRF token，通过即消费（一次性）。
	 *
	 * KV 按 key 取（token 256 位熵，枚举不可行），故不需要 Node 版「扫表 + 常量
	 * 时间」那道针对内存 Map 时序的加固；一次性语义由「验过即删」保证。
	 */
	async verifyCsrf(candidate: string | null): Promise<CsrfVerdict> {
		if (candidate === null || candidate.length === 0) {
			return { ok: false, reason: 'missing' };
		}
		if (candidate.length > MAX_CSRF_TOKEN_LENGTH) {
			return { ok: false, reason: 'invalid' };
		}
		const key = `csrf:${candidate}`;
		const raw = await this.kv.get(key);
		if (raw === null) {
			// 未登记（从未签发或已用过）对调用方都是 invalid，不区分。
			return { ok: false, reason: 'invalid' };
		}
		const expiresAt = Number(raw);
		if (!Number.isFinite(expiresAt) || this.now() >= expiresAt) {
			await this.kv.delete(key);
			return { ok: false, reason: 'expired' };
		}
		await this.kv.delete(key);
		return { ok: true };
	}

	/** 该级当前配额（只读副本）。 */
	rateLimitOf(tier: Parameters<RateLimiterKV['limitOf']>[0]): ReturnType<RateLimiterKV['limitOf']> {
		return this.limiter.limitOf(tier);
	}
}

/** 由错误码构造脱敏 ApiError（三种失败同一文案，不区分，减少试探信息）。 */
function csrfError(): ApiError {
	return apiError('E_CSRF', '请求未通过同源或 CSRF 校验。');
}

/** 同源/CSRF 失败出口：403 + 固定文案，不回显来源/token。 */
export function rejectCsrf(): Response {
	return sendError(403, csrfError());
}

/** 限流超限出口：429 + Retry-After。 */
export function rejectRateLimited(retryAfterMs: number): Response {
	return sendError(429, apiError('E_QUEUE_FULL', '请求过于频繁，请稍后再试。'), {
		'Retry-After': String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
	});
}

/**
 * 对非登录 API 请求跑三道闸：同源 → CSRF → 限流。
 *
 * @returns 全部通过返回 null；任一不过返回对应的 403/429 Response（调用方直接回）。
 * 登录握手不走本函数（它由 index.ts 单独按 login 级限流 + 令牌鉴权处理）。
 */
export async function guardApi(
	request: Request,
	pathname: string,
	gate: SecurityGate,
): Promise<Response | null> {
	// ① 同源强校验
	if (!gate.checkOrigin(request)) {
		return rejectCsrf();
	}
	// ② CSRF（仅写操作；读操作不要求 token）
	const method = request.method.toUpperCase();
	if (method !== 'GET' && method !== 'HEAD') {
		const verdict = await gate.verifyCsrf(request.headers.get(CSRF_HEADER));
		if (!verdict.ok) {
			return rejectCsrf();
		}
	}
	// ③ 限流（分级）；被拒的请求也计入（RateLimiterKV.hit 的语义）
	const tier = rateTierOfRoute(routeOf(pathname));
	if (tier !== null) {
		const verdict = await gate.limiter.hit(tier, clientIpOf(request));
		if (!verdict.allowed) {
			return rejectRateLimited(verdict.retryAfterMs);
		}
	}
	return null;
}
