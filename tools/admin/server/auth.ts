/**
 * admin 本地单用户令牌鉴权（A03 交付物 2）。
 *
 * 设计依据：docs/admin-架构设计.md §4.1 鉴权表——
 *   模型：本地单用户令牌；令牌在服务启动时随机生成并**打印到终端**，
 *         **不写任何文件**、**不进日志**；
 *   失败：无 token / 错 token → 401（E_AUTH），**响应体不回显 token**；
 *   锁定：连续 5 次失败锁定 15 分钟（单测用**注入时钟**验证，不用 sleep）；
 *   环回：非环回来源一律拒绝（校验 socket 远端地址，不只校验 Host 头）。
 *
 * 威胁定位：TM-005（high）——部署凭据/令牌被暴力枚举或自动化滥用。
 *
 * 模块边界：本文件只做「令牌是否有效 + 是否被锁定 + 来源是否环回」，
 * 不碰 HTTP 报文解析与路由（那是 index.ts），也不写审计（那是 audit.ts）。
 * 不 import src/ 下任何模块。
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';

// ============================================================================
// 一、常量
// ============================================================================

/**
 * 随机令牌的字节数。16 字节 = 128 位熵，以十六进制呈现为 32 个字符。
 * 本地单用户工具，128 位足以使在线暴力枚举不可行（配合 5 次锁定更是如此）。
 */
export const TOKEN_BYTES = 16;

/** 连续失败多少次后锁定。 */
export const MAX_FAILED_ATTEMPTS = 5;

/** 锁定时长：15 分钟（毫秒）。 */
export const LOCKOUT_MS = 15 * 60 * 1000;

/**
 * 判等前的长度上限：超过此长度的候选令牌直接判否，
 * 避免对超长输入做无意义的逐字节比较（拒绝服务面）。
 * 合法令牌长度 = TOKEN_BYTES*2 = 32；留 4 倍余量。
 */
export const MAX_CANDIDATE_TOKEN_LENGTH = TOKEN_BYTES * 2 * 4;

/**
 * 令牌长度固定为 TOKEN_BYTES 的十六进制展开。启动时若不满足则**拒绝启动**——
 * 宁可服务起不来，也不能用一把弱令牌把入口敞开。
 */
const TOKEN_LENGTH = TOKEN_BYTES * 2;

/** 令牌形态：小写十六进制，长度固定。generateToken() 的产物恒满足。 */
const TOKEN_PATTERN = new RegExp(`^[0-9a-f]{${TOKEN_LENGTH}}$`);

// ============================================================================
// 二、令牌生成与常量时间比对
// ============================================================================

/**
 * 生成一枚随机令牌：TOKEN_BYTES 个随机字节的十六进制（小写）。
 *
 * 用 `randomBytes`（密码学安全）而非 `Math.random`——后者可预测，
 * 会让「随机 token」这道防线形同虚设。
 */
export function generateToken(): string {
	return randomBytes(TOKEN_BYTES).toString('hex');
}

/**
 * 常量时间判等，用于比对令牌，杜绝通过响应耗时侧信道逐字节猜令牌。
 *
 * 实现要点：
 *   - 长度不同**先短路返回 false**。timingSafeEqual 要求两个 Buffer 等长，
 *     否则抛错；这里不抛错是为了让调用方无需 try/catch，也让「长度不符」
 *     与「内容不符」走同一失败路径（都只是 401，不回显差异）。
 *   - 长度信息本身不构成有效泄露：合法令牌长度是公开且固定的，
 *     真正的秘密只在内容里，而内容比对是常量时间的。
 *   - 编码用 utf8：令牌恒为 ASCII 十六进制，utf8 与字节一一对应，
 *     无需额外做字符集校验即可安全比较。
 */
export function constantTimeEqual(a: string, b: string): boolean {
	const bufA = Buffer.from(a, 'utf8');
	const bufB = Buffer.from(b, 'utf8');
	if (bufA.length !== bufB.length) {
		return false;
	}
	return timingSafeEqual(bufA, bufB);
}

// ============================================================================
// 三、Authorization 头解析
// ============================================================================

/**
 * 从 Authorization 头解析出 Bearer 令牌。
 *
 * 接受形态：`Bearer <token>`，方案名大小写不敏感（按 RFC 7235）。
 * 缺失、方案不符、空令牌一律返回 null（调用方据此判 401）。
 * **绝不**把解析结果写进任何日志。
 */
export function parseBearer(header: string | undefined): string | null {
	if (header === undefined) return null;
	const match = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(header);
	return match === null ? null : match[1]!;
}

// ============================================================================
// 四、环回来源判定
// ============================================================================

/**
 * 判断 socket 远端地址是否为环回。
 *
 * 只认 socket 远端地址，**不读** Host / X-Forwarded-For / X-Real-IP 等头——
 * 那些头客户端可任意伪造，信它们等于让「仅环回」失效。
 *
 * 覆盖形态：
 *   - IPv4：127.0.0.0/8 全域（127.0.0.1、127.1.2.3 …）；
 *   - IPv6：::1（含 Node 在某些栈下给出的 IPv4 映射形态 ::ffff:127.0.0.1）。
 * 明确**拒绝** `0.0.0.0`：它是「任意地址」而非环回，接受它等于放开全部来源。
 */
export function isLoopbackAddress(address: string | undefined | null): boolean {
	if (address === undefined || address === null) return false;
	let host = address.trim();
	// IPv6 字面量可能带方括号（如 [::1]），去掉。
	if (host.startsWith('[') && host.endsWith(']')) {
		host = host.slice(1, -1);
	}
	// IPv4 映射的 IPv6（::ffff:127.0.0.1）与 IPv4 兼容形态（::127.0.0.1）剥前缀。
	if (host.startsWith('::ffff:')) {
		host = host.slice('::ffff:'.length);
	} else if (host.startsWith('::') && host.includes('.')) {
		host = host.slice(2);
	}
	if (host === '::1') return true;
	// 仅接受点分四段十进制 IPv4；据此判断首段是否为 127。
	const parts = host.split('.');
	if (parts.length !== 4) return false;
	if (!parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) {
		return false;
	}
	return parts[0] === '127';
}

// ============================================================================
// 五、鉴权闸（令牌校验 + 失败锁定）
// ============================================================================

/** 鉴权成功。 */
export interface AuthSuccess {
	readonly ok: true;
	readonly reason: 'ok';
	readonly retryAfterMs: 0;
}

/** 鉴权失败：缺失 / 错误 / 锁定。`retryAfterMs` 仅锁定态非零。 */
export interface AuthFailure {
	readonly ok: false;
	readonly reason: 'missing' | 'invalid' | 'locked';
	readonly retryAfterMs: number;
}

/**
 * 鉴权结果。做成判别联合（以 `ok` 为判别键），使 `if (!result.ok)` 之后
 * TypeScript 自动把 `reason` 收窄为三种失败态，调用方无需再处理 `'ok'`。
 */
export type AuthResult = AuthSuccess | AuthFailure;

export interface AuthGuardOptions {
	/** 启动令牌；必须满足形态，否则构造即抛错（拒绝以弱令牌启动）。 */
	token: string;
	/** 时钟注入（测试用），返回毫秒时间戳。 */
	now?: () => number;
}

/**
 * 令牌鉴权闸。
 *
 * 锁定语义（§4.1）：连续 5 次**失败**后锁定 15 分钟。
 *   - 「连续」以成功清零为界：任何一次成功（verify 返回 ok）重置计数与锁定。
 *   - 锁定期内**不消耗**锁定计数、也不重置计时——只等窗口到期。
 *   - 失败计入的是「无效令牌」这一类；缺失令牌同样按失败计入
 *     （否则攻击者可用「不带头」无限试探而不触发锁定）。
 *   - 锁定到期后计数归零，重新给满 5 次。
 *
 * 时钟注入：所有时间判断都走 this.now()，单测据此推进时间，**不用 sleep**。
 */
export class AuthGuard {
	private readonly token: string;
	private readonly now: () => number;
	private failedCount = 0;
	private lockedUntil = 0;

	constructor(options: AuthGuardOptions) {
		if (!TOKEN_PATTERN.test(options.token)) {
			throw new Error(
				`令牌形态非法：必须是 ${TOKEN_LENGTH} 位小写十六进制（generateToken() 的产物）。` +
					'拒绝以形态不符的令牌启动，避免弱令牌把入口敞开。',
			);
		}
		this.token = options.token;
		this.now = options.now ?? (() => Date.now());
	}

	/**
	 * 若锁定窗口已过，则清空锁定与失败计数。
	 * 必须在每次判定的最前面调用：否则锁定到期后 failedCount 仍是 5，
	 * 下一次失败会立刻再次触发锁定（等于永久锁定），与本意相悖。
	 */
	private refreshLockState(): void {
		if (this.lockedUntil !== 0 && this.now() >= this.lockedUntil) {
			this.lockedUntil = 0;
			this.failedCount = 0;
		}
	}

	/** 当前是否处于锁定期。 */
	isLocked(): boolean {
		return this.now() < this.lockedUntil;
	}

	/** 距解锁剩余毫秒；未锁定为 0。 */
	lockRemainingMs(): number {
		return Math.max(0, this.lockedUntil - this.now());
	}

	/** 当前累计的连续失败次数（锁定期内保持为触发锁定的值）。 */
	get failures(): number {
		return this.failedCount;
	}

	/**
	 * 校验一枚候选令牌。
	 *
	 * 判序（顺序即语义）：
	 *   1. 锁定中 → locked（不看令牌，避免在锁定窗口内继续泄露比对信息）；
	 *   2. 形态不符（超长/空/非十六进制）→ invalid，计入失败；
	 *   3. 内容不符 → invalid，计入失败；达阈值即锁定；
	 *   4. 内容相符 → ok，清零计数与锁定。
	 *
	 * 注意「先锁定后计数」：锁定期间调用 verify **不会**累加 failedCount，
	 * 因此解锁后仍从零开始，不会被锁定期内的无效尝试无限延后。
	 */
	verify(candidate: string | null): AuthResult {
		this.refreshLockState();
		if (this.isLocked()) {
			return { ok: false, reason: 'locked', retryAfterMs: this.lockRemainingMs() };
		}
		if (
			candidate === null ||
			candidate.length === 0 ||
			candidate.length > MAX_CANDIDATE_TOKEN_LENGTH
		) {
			return this.registerFailure('invalid');
		}
		if (!constantTimeEqual(candidate, this.token)) {
			return this.registerFailure('invalid');
		}
		// 成功：清零，解除锁定。
		this.failedCount = 0;
		this.lockedUntil = 0;
		return { ok: true, reason: 'ok', retryAfterMs: 0 };
	}

	/**
	 * 校验 Authorization 头。缺失 → missing（同样计入失败）。
	 * 这是中间件链使用的便捷入口。
	 */
	verifyHeader(header: string | undefined): AuthResult {
		this.refreshLockState();
		if (this.isLocked()) {
			return { ok: false, reason: 'locked', retryAfterMs: this.lockRemainingMs() };
		}
		const token = parseBearer(header);
		if (token === null) {
			return this.registerFailure('missing');
		}
		return this.verify(token);
	}

	private registerFailure(reason: 'missing' | 'invalid'): AuthResult {
		this.failedCount += 1;
		if (this.failedCount >= MAX_FAILED_ATTEMPTS) {
			this.lockedUntil = this.now() + LOCKOUT_MS;
			// 锁定即刻生效，本次也按 locked 返回（对调用方即 401 + Retry-After）。
			return { ok: false, reason: 'locked', retryAfterMs: LOCKOUT_MS };
		}
		return { ok: false, reason, retryAfterMs: 0 };
	}
}
