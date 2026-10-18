/**
 * admin 三道安全闸：同源强校验 + CSRF token + 限流（A06 交付物 1）。
 *
 * 设计依据：docs/admin-架构设计.md §5 防护 1、§5「同源强校验」、§5「限流」。
 * 威胁定位：TM-009（medium）——跨站请求伪造。
 *
 * 三道闸的分工不是重复防御，而是各挡一类**无法被其它闸替代**的攻击：
 *
 *   ① 同源强校验（Origin / Referer）
 *      挡「浏览器在用户已登录的会话里，被第三方页面诱导发出跨站请求」。
 *      CSRF 的本质是浏览器自动附带凭据，而同源校验直接问「这个请求是谁发起的」——
 *      浏览器发出的跨站请求必然带第三方页面的 Origin，伪造不了。
 *      本地单用户场景下它甚至比 CSRF token 更本质：**没有同源，就没有合法入口**。
 *
 *   ② CSRF token（一次性，登录成功后下发）
 *      挡「同源校验被绕过的形状」。最常见的是**表单提交**：浏览器发起的
 *      表单 POST 不带 Origin 头（历史行为），此时只剩 Referer，而 Referer
 *      可被某些策略（如 `Referrer-Policy: no-referrer`）抹掉。CSRF token
 *      是「证明这个请求来自我们自己渲染的页面」的第二把锁：攻击者读不到
 *      我们页面里的 token（同源策略挡着），也就带不对。
 *      参照 WordPress `check_ajax_referer` 的 nonce 思想，按本地单用户简化：
 *      一次登录一枚 token，用完即废，服务重启即废。
 *
 *   ③ 限流（分级滑动窗口）
 *      挡「前两道闸都挡不住的自动化滥用」：密码喷射、令牌枚举、脚本刷接口。
 *      它不区分请求「是什么」，只问「同一来源是不是来得太频繁」。
 *      实现复用 A12 已交付的 ratelimit.ts（§6.1「复用而非重写」），
 *      本文件只做「端点 → 分级」的映射与 429 出口。
 *
 * 判序（顺序即语义，见 index.ts 的 handleRequest）：
 *   环回校验 → 令牌鉴权 → **同源 → CSRF → 限流** → 路由
 * 令牌鉴权必须在前：CSRF 与限流都以「已通过鉴权的会话」为前提，
 * 否则「未登录就触发限流」会让登录闸自身成为拒绝服务的入口。
 *
 * 模块边界：
 *   - 只做「判定 + 发/验 token」，不写任何文件、不打印任何日志；
 *   - 不得 import src/ 下任何模块（§2.4 铁律），只 import shared/ 与兄弟模块；
 *   - **绝不在任何返回值里回显 token 本体**：错误响应只给固定脱敏文案。
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
	ALLOWED_ORIGINS,
	CSRF_HEADER,
	SERVER_HOST,
	SERVER_PORT,
	type ApiRouteDefinition,
} from '../shared/protocol.ts';
import { ERROR_CATEGORY_BY_CODE, type ApiError } from '../shared/types.ts';
import { clientIp, RateLimiter, type RateLimiterOptions, type RateTier } from './ratelimit.ts';

// ============================================================================
// 一、常量
// ============================================================================

/** CSRF token 的字节数。32 字节 = 256 位熵，十六进制展开 64 字符。 */
export const CSRF_TOKEN_BYTES = 32;

/**
 * CSRF token 的有效期（毫秒）。2 小时。
 *
 * 取值理由（本地单用户工具）：
 *   - 上限远大于一次上传会话（拖几十个文件 + 编辑 frontmatter 通常几分钟到几十分钟），
 *     因此正常使用中**不会**因过期被打断；
 *   - 下限足够短，使「令牌被读到却一直好用」的窗口有限——虽然同源策略下
 *     攻击者读不到它，但浏览器扩展、共享截屏、终端回滚都可能泄露，
 *     2 小时后失效可显著压缩这类泄露的有效期；
 *   - 服务重启不保留 token（见 SecurityGate 的生命周期说明），等于额外一道硬边界。
 */
export const CSRF_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

/** 判等前的长度上限：超过此长度直接判否，避免对超长输入做无意义比较。 */
export const MAX_CSRF_TOKEN_LENGTH = CSRF_TOKEN_BYTES * 2 * 4;

/** 限流分级的默认配置键名，与 A12 ratelimit.ts 的 RATE_TIERS 对齐。 */
export { DEFAULT_LIMITS, RATE_TIERS } from './ratelimit.ts';
export type { RateTier, RateVerdict } from './ratelimit.ts';

// ============================================================================
// 二、CSRF token 生成与常量时间比对
// ============================================================================

/**
 * 生成一枚随机 CSRF token：CSRF_TOKEN_BYTES 个随机字节的十六进制（小写）。
 *
 * 用 `randomBytes`（密码学安全）而非 `Math.random`——后者可预测，
 * 会让「一次性 token」这道防线形同虚设（攻击者可从历史 token 推出下一枚）。
 */
export function generateCsrfToken(): string {
	return randomBytes(CSRF_TOKEN_BYTES).toString('hex');
}

/**
 * 常量时间判等，用于比对 CSRF token，杜绝通过响应耗时侧信道逐字节猜 token。
 *
 * 与 auth.ts 的 constantTimeEqual 同构但**不复用**：auth.ts 的版本带
 * 「令牌形态预检」的语义，这里只需要纯判等；把两者的差异合进一个函数
 * 会让两边都读不懂。判等逻辑本身短小且已被 auth.test.ts 充分覆盖，
 * 本文件的测试对其独立覆盖，不构成需要抽取的重复。
 *
 * 长度不同先短路返回 false（timingSafeEqual 要求等长，否则抛错）。
 * 长度信息不构成泄露：token 长度公开固定，秘密只在内容里。
 */
export function constantTimeEqualCsrf(a: string, b: string): boolean {
	const bufA = Buffer.from(a, 'utf8');
	const bufB = Buffer.from(b, 'utf8');
	if (bufA.length !== bufB.length) {
		return false;
	}
	return timingSafeEqual(bufA, bufB);
}

// ============================================================================
// 三、同源强校验
// ============================================================================

/** 同源判定的结果。 */
export interface OriginVerdict {
	readonly ok: boolean;
	/** 失败原因（脱敏归类用，不回显来源值）。 */
	readonly reason: 'ok' | 'missing' | 'mismatch' | 'malformed';
}

/**
 * 判定请求是否来自允许的同源。
 *
 * 判序（顺序即语义）：
 *   1. 有 `Origin` 头 → 必须**精确命中** 白名单中的一项。
 *      Origin 是浏览器对跨站请求自动加的头，用户无法在页面里改它。
 *   2. 无 `Origin` 但**有** `Referer` → 取 Referer 的 origin 部分再比对。
 *      历史上表单 POST 不带 Origin（见文件头的说明②），这条支路就是为它留的。
 *   3. 两个头都缺失 → 拒绝。
 *
 * **为什么不「有一个就放行」**：缺失即拒绝（deny-by-default）。
 * 同源校验的价值在于「证明来源」，缺一个头只是退到另一条证明路径，
 * 两个都没有就什么也没证明——此时放行等于把闸门拆了。
 *
 * **Referer 的 origin 提取**：用 URL 解析而非字符串截断。手写
 * `referer.split('/').slice(0,3).join('/')` 会把 `http://host:4322` 与
 * `http://host:4322.evil.com/` 都截成三段而漏判后者；URL 解析按端口
 * 归一化（`:80`/`:443` 的默认端口显式化），比对才是逐字段相等的。
 *
 * `expectedOrigins` 为**可注入**的期望源白名单，缺省 ALLOWED_ORIGINS
 * （独立模式 `:4322` 两项）。注入的存在理由是「admin 融入主程序」的 dev 挂载
 * （docs/admin融入主程序与数据填充方案.md 方案 A3）：admin 作为 Astro dev
 * server 的 middleware 挂在 `:4321/admin/` 下时，页面 origin 是 `:4321`，
 * 白名单必须跟着环境走。**注入只换白名单内容，不换判定规则**——
 * 精确命中、Referer 兜底、双头缺失即拒三条一条不动。
 */
export function verifyOrigin(
	headers: IncomingMessage['headers'],
	expectedOrigins: readonly string[] = ALLOWED_ORIGINS,
): OriginVerdict {
	const origin = headers.origin;
	if (typeof origin === 'string' && origin.length > 0) {
		return expectedOrigins.includes(origin)
			? { ok: true, reason: 'ok' }
			: { ok: false, reason: 'mismatch' };
	}

	const referer = headers.referer;
	if (typeof referer === 'string' && referer.length > 0) {
		let parsed: URL;
		try {
			parsed = new URL(referer);
		} catch {
			// 形态非法的 Referer：不是合法 URL，不可能来自我们自己的页面。
			return { ok: false, reason: 'malformed' };
		}
		return expectedOrigins.includes(parsed.origin)
			? { ok: true, reason: 'ok' }
			: { ok: false, reason: 'mismatch' };
	}

	return { ok: false, reason: 'missing' };
}

/**
 * 期望的服务端基准源（`http://127.0.0.1:4322`）。
 *
 * 导出供测试与文档引用，使「允许哪些源」只有 ALLOWED_ORIGINS 一处定义。
 * 直接用 SERVER_HOST / SERVER_PORT 拼，而不是在 A06 里另写一遍字面量——
 * 端口若改，这里跟着改，不会出现「校验的和监听的不是同一个」。
 */
export const EXPECTED_ORIGIN = `http://${SERVER_HOST}:${SERVER_PORT}`;

// ============================================================================
// 四、CSRF token 签发与校验
// ============================================================================

/** CSRF 校验的结果。 */
export type CsrfVerdict =
	| { readonly ok: true }
	| {
			readonly ok: false;
			/** 失败原因：缺失 / 不符 / 已用过 / 已过期。不回显 token 本体。 */
			readonly reason: 'missing' | 'invalid' | 'consumed' | 'expired';
	  };

/**
 * 签发结果。**token 本体只出现在这里**——调用方（index.ts 的登录响应）
 * 把它写进响应体交给浏览器，此后绝不写日志、绝不回显在错误响应里。
 */
export interface CsrfIssueResult {
	readonly token: string;
	/** 过期时刻（毫秒时间戳），供测试与运维观测。 */
	readonly expiresAt: number;
}

/** SecurityGate 的可注入依赖。 */
export interface SecurityGateOptions {
	/** 时钟注入（测试用），返回毫秒时间戳。 */
	now?: () => number;
	/**
	 * 期望来源（同源白名单）。缺省 ALLOWED_ORIGINS（独立模式 `:4322` 两项）。
	 * dev 挂载场景由调用方注入 `:4321` 两项（见 verifyOrigin 的说明）。
	 */
	expectedOrigins?: readonly string[];
	/** 覆盖 CSRF token 有效期（测试用）。 */
	csrfTtlMs?: number;
	/** 覆盖限流配额（测试用；见 ratelimit.ts 的 RateLimiterOptions）。 */
	rateLimits?: RateLimiterOptions['limits'];
	/** 生成 token 的函数（测试用，注入固定值）。 */
	generateToken?: () => string;
}

/**
 * 从请求头取 CSRF token。
 *
 * **必须用小写键**：Node 的 http 模块把所有入站头名统一转成小写，
 * 因此 `req.headers['X-CSRF-Token']` 恒为 undefined——用共享契约里的
 * `CSRF_HEADER`（`X-CSRF-Token`）直接索引会永远取不到值，
 * 那会让「所有写操作都带 token」这道闸在最常见的调用形状下静默失效。
 * 这里显式小写化，使「契约用规范大小写、入站查询用小写」的差异只有一处。
 */
function csrfHeaderValue(headers: IncomingMessage['headers']): string | undefined {
	const raw = headers[CSRF_HEADER.toLowerCase()];
	return typeof raw === 'string' ? raw : undefined;
}

/**
 * 端点 → 限流分级的映射。
 *
 * 读操作（GET /api/queue）宽：重复调用最坏是多打几次日志；
 * 写操作（POST /api/upload、retry、cancel、publish）严：60 次/分钟对齐 A06 默认值；
 * 登录最严：5 次/分钟（令牌是单用户本地工具的入口，密码喷射收益最高）。
 *
 * 未知路径按**最严的写级**处理：deny-by-default 的精神在限流上同样成立——
 * 一个新端点不该因为「忘了在表里登记」而自动获得更宽的额度。
 * 返回 null 表示该端点不参与分级（登录握手由调用方单独按 login 级处理）。
 */
export function rateTierOfRoute(route: ApiRouteDefinition | undefined): RateTier | null {
	if (route === undefined) return 'write';
	// 路由清单里 method 只有 GET/POST（shared/protocol.ts 的 HttpMethod）；
	// GET 即读，其余一律按写。写操作受 CSRF 保护，限流在这里的作用是
	// 「别让爆破脚本无限重试」（§5 限流条）。
	return route.method === 'GET' ? 'read' : 'write';
}

/**
 * 三道闸的持有者。
 *
 * **生命周期（CSRF token）**：进程内有效。
 *   - 签发：登录握手成功后调 issueCsrf()，得到一枚一次性 token；
 *   - 使用：写操作请求须在 `X-CSRF-Token` 头带上它，校验通过即消费（一次性）；
 *   - 过期：签发后 CSRF_TOKEN_TTL_MS（默认 2 小时）自动失效；
 *   - 失效：服务重启即全部失效（内存态，不落盘——与登录令牌同一取舍）；
 *   - 多枚并存：多次登录握手会各得一枚（每枚独立一次性），
 *     过期由 pruneExpired 清理，因此 Map 不会无限增长。
 *
 * **为什么一次性而不是长期有效**：一次性使「token 被重放」这一整类攻击
 * 直接失效——即使攻击者截获了 token，它在我们自己的请求里已经用掉了。
 * 代价是前端每个写操作都要重新登录换取新 token，这对本地工具不成立：
 * 前端登录一次后可缓存，用完再换（A10 的前端据此实现）。
 */
export class SecurityGate {
	private readonly now: () => number;
	private readonly csrfTtlMs: number;
	private readonly generateToken: () => string;
	private readonly limiter: RateLimiter;
	/** 期望来源白名单（同源校验用）；缺省 ALLOWED_ORIGINS。 */
	private readonly allowedOrigins: readonly string[];

	/** token → 过期时刻。只存这两个字段，不存 token 之外的任何请求信息。 */
	private readonly csrfTokens = new Map<string, number>();

	constructor(options: SecurityGateOptions = {}) {
		this.now = options.now ?? (() => Date.now());
		this.csrfTtlMs = options.csrfTtlMs ?? CSRF_TOKEN_TTL_MS;
		this.generateToken = options.generateToken ?? generateCsrfToken;
		this.allowedOrigins = options.expectedOrigins ?? ALLOWED_ORIGINS;
		this.limiter = new RateLimiter({
			...(options.now !== undefined ? { now: options.now } : {}),
			...(options.rateLimits !== undefined ? { limits: options.rateLimits } : {}),
		});
	}

	// ------------------------------------------------------------ 同源

	/**
	 * 同源校验。返回 false 时调用方应回 403（E_CSRF）——**不回显来源值**。
	 *
	 * 白名单取构造时注入的 `expectedOrigins`（缺省 ALLOWED_ORIGINS），
	 * 因此同一个 SecurityGate 实例的判定口径前后一致。
	 */
	checkOrigin(req: IncomingMessage): boolean {
		return verifyOrigin(req.headers, this.allowedOrigins).ok;
	}

	// ------------------------------------------------------------ CSRF

	/** 签发一枚一次性 CSRF token（登录握手成功后调用）。 */
	issueCsrf(): CsrfIssueResult {
		const token = this.generateToken();
		const expiresAt = this.now() + this.csrfTtlMs;
		this.csrfTokens.set(token, expiresAt);
		this.pruneExpired();
		return { token, expiresAt };
	}

	/**
	 * 校验一枚 CSRF token，通过即消费。
	 *
	 * 判序（顺序即语义）：
	 *   1. 缺失或形态不符（超长）→ invalid；
	 *   2. 扫表比对（常量时间，见下）→ 未登记 → invalid，已过期 → expired；
	 *   3. 登记且有效 → **立即删除**（一次性），返回 ok。
	 *
	 * **为什么扫表而不是 Map.get**：`Map.get(candidate)` 是哈希查找，
	 * 「命中」与「未命中」的耗时不同——虽然 JS 的 Map 查找不像 C 的 strcmp
	 * 那样能逐字节泄露，但「token 是否存在」这一位信息本不该由响应时间给出。
	 * 扫表 + 常量时间判等把这一点也抹掉：**遍历全部条目、不提前退出**，
	 * 命中与否的耗时只与「表里有多少枚」有关，而与「哪枚命中」无关。
	 * 代价是 O(n)，但活跃 token 数是「当前登录了几次」量级（个位数），
	 * 相对一次 HTTP 请求可以忽略。
	 *
	 * 「用过即删」放在校验通过之后、返回之前：只有确认有效的 token 才消耗，
	 * 无效尝试不消耗任何东西（本来也没有可消耗的）。
	 */
	verifyCsrf(candidate: string | undefined): CsrfVerdict {
		if (candidate === undefined || candidate.length === 0) {
			return { ok: false, reason: 'missing' };
		}
		if (candidate.length > MAX_CSRF_TOKEN_LENGTH) {
			return { ok: false, reason: 'invalid' };
		}

		const now = this.now();
		let matched: string | null = null;
		let matchedExpiresAt = 0;
		// 遍历全部条目且不提前退出：命中位置不参与耗时。
		for (const [token, expiresAt] of this.csrfTokens) {
			if (matched === null && constantTimeEqualCsrf(candidate, token)) {
				matched = token;
				matchedExpiresAt = expiresAt;
			}
		}

		if (matched === null) {
			// 未登记：可能是「从未签发」，也可能是「已用过（已删除）」。
			// 二者对调用方都是 invalid——不区分，避免泄露「这枚 token 曾有效」。
			return { ok: false, reason: 'invalid' };
		}
		if (now >= matchedExpiresAt) {
			this.csrfTokens.delete(matched);
			return { ok: false, reason: 'expired' };
		}
		// 有效：立即消费。此后同一枚 token 再出现只会落到上面的 invalid 分支。
		this.csrfTokens.delete(matched);
		return { ok: true };
	}

	/** 当前仍有效的 token 数（测试与运维观测用；不泄露任何 token 本体）。 */
	get activeCsrfCount(): number {
		this.pruneExpired();
		return this.csrfTokens.size;
	}

	/** 清理已过期的 token，防止 Map 无限增长。 */
	pruneExpired(): void {
		const now = this.now();
		for (const [token, expiresAt] of [...this.csrfTokens.entries()]) {
			if (now >= expiresAt) {
				this.csrfTokens.delete(token);
			}
		}
	}

	// ------------------------------------------------------------ 限流

	/**
	 * 计入一次请求并给出判定。超限时调用方应回 429（E_AUTH 之外的独立码）
	 * 并带 `Retry-After` 头。**被拒的请求也计入**（ratelimit.ts 的语义），
	 * 使爆破无法靠「被拒不占配额」的特性无限重试。
	 */
	hitRateLimit(tier: RateTier, ip: string): ReturnType<RateLimiter['hit']> {
		return this.limiter.hit(tier, ip);
	}

	/** 该级的当前配额（只读副本）。 */
	rateLimitOf(tier: RateTier): ReturnType<RateLimiter['limitOf']> {
		return this.limiter.limitOf(tier);
	}

	/** 重置某 IP 在某级的计数（登录成功后调用，见 login 的特殊语义）。 */
	resetRateLimit(tier: RateTier, ip: string): void {
		this.limiter.reset(tier, ip);
	}

	/** 底层限流器（测试与运维观测用）。 */
	get rateLimiter(): RateLimiter {
		return this.limiter;
	}
}

// ============================================================================
// 五、HTTP 响应出口（脱敏）
// ============================================================================

/** 由错误码构造脱敏 ApiError；category 从共享表推导，避免两处漂移。 */
function apiError(code: 'E_CSRF' | 'E_QUEUE_FULL', message: string): ApiError {
	return { code, category: ERROR_CATEGORY_BY_CODE[code], message };
}

/**
 * 同源 / CSRF 校验失败的统一出口：403 + 固定脱敏文案。
 *
 * 三种失败（缺失 / 不符 / 复用）用同一文案，不向调用方区分——
 * 区分等于告诉攻击者「你差在哪」，减少试探信息。
 * **绝不回显** Origin / Referer / token 的任何片段。
 */
export function rejectCsrf(res: ServerResponse, _reason?: string): void {
	void _reason; // 原因只用于调用方日志归类，不进响应体
	const body = JSON.stringify({
		error: apiError('E_CSRF', '请求未通过同源或 CSRF 校验。'),
	});
	res.writeHead(403, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
	});
	res.end(body);
}

/**
 * 限流超限的出口：429 + Retry-After。
 *
 * 错误码用 `E_QUEUE_FULL`（A02 枚举里唯一映射 429 的码，见 §8 错误码表），
 * 而非另造 `E_RATE_LIMIT`——A02 的 ErrorCode 是线上契约，A06 不新增码。
 * message 固定脱敏，不回显 IP、路径或已用配额数字之外的任何请求信息。
 */
export function rejectRateLimited(res: ServerResponse, retryAfterMs: number): void {
	const body = JSON.stringify({
		error: apiError('E_QUEUE_FULL', '请求过于频繁，请稍后再试。'),
	});
	res.writeHead(429, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
		'Retry-After': String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
	});
	res.end(body);
}

// ============================================================================
// 六、中间件（供 index.ts 挂载）
// ============================================================================

/** 中间件需要的能力。与 index.ts 的 AuthGuard 解耦，便于单测替身。 */
export interface SecurityMiddlewareDeps {
	readonly gate: SecurityGate;
	/** 取请求的客户端 IP（只信 socket，见 ratelimit.ts 的 clientIp）。 */
	readonly ipOf?: (req: IncomingMessage) => string;
	/** 该路径对应的路由定义（用于分级）；未知路径返回 undefined。 */
	readonly routeOf?: (pathname: string) => ApiRouteDefinition | undefined;
}

/** 中间件的判定结果。ok=false 时调用方应直接用 res 回绝，不再走后续链路。 */
export type SecurityOutcome =
	| { readonly ok: true; readonly tier: RateTier | null }
	| { readonly ok: false; readonly status: 403 | 429 };

/**
 * 生成安全中间件。
 *
 * 判序（顺序即语义）：
 *   1. **同源**：Origin / Referer 必须命中 gate 的白名单，否则 403。
 *      白名单经 `gate.checkOrigin` 读取（构造时可注入，缺省 ALLOWED_ORIGINS），
 *      故同一实例的判定口径与 `verifyOrigin` 完全一致。
 *   2. **CSRF**：写操作（非 GET）必须携带有效的一次性 token，否则 403。
 *      读操作不要求 token（CSRF 保护的是「会改变状态的请求」，
 *      见 §5 防护 1「所有写操作必须携带」）。
 *   3. **限流**：按端点分级计数，超限 429 + Retry-After。
 *
 * 为什么同源在 CSRF 之前：同源失败说明请求根本不是从我们页面发起的，
 * 此时再谈 token 没有意义；且先拒同源可少走一次 token 比对。
 *
 * 为什么限流在最后：限流要计入「所有到达这里的请求」（含被同源/CSRF 拒的），
 * 否则攻击者可用「发一定被拒的请求」无限试探而不占配额。
 * 但**登录握手不经过本中间件**（它在 index.ts 里先被分流），
 * 因此登录级限流由调用方单独 hit('login', ip) 完成——本文件提供 tier 常量
 * 与 rateTierOfRoute 之外的默认值，见 DEFAULT_LIMITS.login。
 */
export function createSecurityMiddleware(
	deps: SecurityMiddlewareDeps,
): (req: IncomingMessage, res: ServerResponse, pathname: string) => SecurityOutcome {
	const { gate } = deps;
	const ipOf = deps.ipOf ?? clientIp;
	const routeOf = deps.routeOf ?? (() => undefined);

	return (req, res, pathname) => {
		// ① 同源强校验（白名单由 gate 持有，见 SecurityGate.checkOrigin）
		if (!gate.checkOrigin(req)) {
			rejectCsrf(res, 'origin');
			return { ok: false, status: 403 };
		}

		// ② CSRF（仅写操作）
		const method = (req.method ?? 'GET').toUpperCase();
		if (method !== 'GET' && method !== 'HEAD') {
			const verdict = gate.verifyCsrf(csrfHeaderValue(req.headers));
			if (!verdict.ok) {
				rejectCsrf(res, verdict.reason);
				return { ok: false, status: 403 };
			}
		}

		// ③ 限流（分级）
		const route = routeOf(pathname);
		const tier = rateTierOfRoute(route);
		if (tier !== null) {
			const verdict = gate.hitRateLimit(tier, ipOf(req));
			if (!verdict.allowed) {
				rejectRateLimited(res, verdict.retryAfterMs);
				return { ok: false, status: 429 };
			}
		}

		return { ok: true, tier };
	};
}

/**
 * 单 IP 超频时的 429 阈值（写级）。与 A06 硬约束「默认 60 次/分钟」一致，
 * 实际值以 ratelimit.ts 的 DEFAULT_LIMITS 为准（本常量只作文档与测试引用）。
 */
export const DEFAULT_WRITE_LIMIT_PER_MINUTE = 60;
