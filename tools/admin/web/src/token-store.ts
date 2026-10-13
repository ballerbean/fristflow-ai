// 令牌存取模块（A04 交付物 4）。
//
// 安全约束（AGENTS.md 铁律 5、docs/admin-架构设计.md §4.1）：
//   - 只存 sessionStorage：标签页/窗口关闭即失效，把泄露窗口压到单次会话内。
//   - 禁止 localStorage：那会把令牌留到用户手动清理为止。
//   - 绝不写日志：本模块没有任何 console.* 调用；上层也不得记录令牌本体。
//
// 为什么包装成一个模块而不是散在各处 setItem('token', …)：
//   存储键名、序列化、异常（隐私模式禁用 storage）只在这一处处理，
//   后续 A03 的鉴权响应接入也只改这里。

/** sessionStorage 键名。加 admin 前缀，避免与站点或其他本地页面混键。 */
const TOKEN_KEY = 'admin.token.v1';

/**
 * CSRF token 的 sessionStorage 键名。
 *
 * 与登录令牌同源同策略：只存 sessionStorage（关页即失效），禁止 localStorage。
 * 安全性依据：CSRF token 的威胁模型是「跨站请求被伪造」，而同源强校验已经把
 * 跨站请求挡在门外（ALLOWED_ORIGINS 白名单 + Origin 头不可伪造）。因此它
 * 不需要比登录令牌更强的存储保护——但也**不能更弱**，否则「读不到 token」的
 * 前提就不成立了。
 */
const CSRF_KEY = 'admin.csrf.v1';

/** 可用性探测专用键：不借用 TOKEN_KEY，避免在无令牌时留下空串残留键。 */
const PROBE_KEY = 'admin.storage.probe';

/** sessionStorage 不可用时的内存兜底（进程内有效，刷新即失）。 */
let memoryFallback: string | null = null;

/** CSRF token 的内存兜底，语义同上（禁用 storage 时兜底）。 */
let memoryCsrfFallback: string | null = null;

/** 探测 sessionStorage 是否可用（隐私模式/禁用 cookie 下会抛异常）。 */
function storage(): Storage | null {
	try {
		const s = window.sessionStorage;
		// 用专用键写一次探测：某些浏览器给对象但写入抛 SecurityError。
		s.setItem(PROBE_KEY, '1');
		s.removeItem(PROBE_KEY);
		return s;
	} catch {
		return null;
	}
}

/**
 * 读取当前令牌；无令牌返回 null。
 * 存储损坏（读到非字符串）时按无令牌处理并清理，避免把脏值带给请求头。
 */
export function getToken(): string | null {
	const s = storage();
	if (s === null) {
		return memoryFallback;
	}
	const raw = s.getItem(TOKEN_KEY);
	if (raw === null || raw.length === 0) {
		return null;
	}
	return raw;
}

/**
 * 写入令牌；传 null 表示清除（登出/鉴权失败）。
 * 空字符串视为「无令牌」直接清除，不落盘。
 */
export function setToken(token: string | null): void {
	const value = token !== null && token.length > 0 ? token : null;
	const s = storage();
	if (s === null) {
		memoryFallback = value;
		return;
	}
	if (value === null) {
		s.removeItem(TOKEN_KEY);
		return;
	}
	s.setItem(TOKEN_KEY, value);
}

/** 是否已持有令牌。 */
export function hasToken(): boolean {
	return getToken() !== null;
}

/**
 * 清空令牌并抹掉内存兜底。
 * 用于登出与被服务端判 401 后的强制下线——后者要把内存兜底也清掉，
 * 否则在禁用 storage 的环境里用户会被永久卡在「已登录」状态。
 */
export function clearToken(): void {
	memoryFallback = null;
	const s = storage();
	if (s !== null) {
		s.removeItem(TOKEN_KEY);
	}
}

/**
 * 读取当前 CSRF token；无则返回 null。
 * 存储损坏（读到非字符串）时按无 token 处理并清理，避免把脏值带进请求头。
 */
export function getCsrfToken(): string | null {
	const s = storage();
	const source = s === null ? memoryCsrfFallback : s.getItem(CSRF_KEY);
	if (source === null || source.length === 0) {
		return null;
	}
	return source;
}

/**
 * 写入 CSRF token；传 null 表示清除。
 * 空字符串视为「无 token」直接清除，不落盘。
 */
export function setCsrfToken(token: string | null): void {
	const value = token !== null && token.length > 0 ? token : null;
	const s = storage();
	if (s === null) {
		memoryCsrfFallback = value;
		return;
	}
	if (value === null) {
		s.removeItem(CSRF_KEY);
		return;
	}
	s.setItem(CSRF_KEY, value);
}

/** 清空 CSRF token 与内存兜底。登出、401 强制下线、token 被服务端消费后调用。 */
export function clearCsrfToken(): void {
	memoryCsrfFallback = null;
	const s = storage();
	if (s !== null) {
		s.removeItem(CSRF_KEY);
	}
}
