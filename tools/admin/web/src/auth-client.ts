// 登录与带鉴权请求（A04 交付物 2 的服务端交互部分）。
//
// 与 A03 的契约：服务启动时生成随机 token 并打印到终端（不写文件、不进日志），
// 用户把它粘进登录表单。登录动作本身是一次**验证握手**：
// 带着该 token 打一次 /api/login，服务端 200 即代表 token 有效，
// 401 即无效（响应体脱敏，不回显 token）。
//
// 铁律：请求头是唯一携带令牌的地方；任何日志、URL query、错误文案都不得出现令牌。
// 本模块无 console.*。

import {
	clearCsrfToken,
	clearToken,
	getCsrfToken,
	getToken,
	setCsrfToken,
	setToken,
} from './token-store';
import { NETWORK_ERROR_MESSAGE, toApiError, type ApiError } from './api-error';

/**
 * 本地服务地址：**同源相对路径（空串）**。
 *
 * admin 的静态资源与 API 同源，请求一律用相对路径，浏览器自动带 Origin，
 * 同源强校验天然通过；跨源反而会 403。
 *
 * 空串对两种启动形态都成立：
 *   - `npm run admin`（:4322 独立模式）：页面就在站点根，`/api/*` 解析回
 *     同一个 origin，行为与此前写死 `http://127.0.0.1:4322` 完全一致；
 *   - `npm run dev`（admin 挂在 `:4321/admin/`）：`/api/*` 解析到 dev server
 *     根，由同一个 admin handler 接管（见 astro.config.mjs 的 dev-only 中间件）。
 * 写死 `http://127.0.0.1:4322` 会让 dev 形态整站跨源——Origin 是 `:4321`，
 * 一个请求都过不了同源闸。故此处不写死任何 host:port。
 */
export const API_BASE = '';

/** 登录验证路径（A03 服务骨架提供）。 */
export const LOGIN_PATH = '/api/login';

/**
 * CSRF token 请求头名（与 shared/protocol.ts 的 CSRF_HEADER 一致）。
 *
 * 为什么前端要知道它：登录成功后服务端在响应体里下发一枚**一次性** token，
 * 此后所有写操作（POST /api/preview、/api/editor/save…）都必须带上它，
 * 否则被同源/CSRF 中间件判 403。不知道这个头名的前端会把每一个写操作
 * 都打成 403——A11 实测踩过：登录拿到了 token 却没人存、没人带。
 */
export const CSRF_HEADER = 'X-CSRF-Token';

/** 请求超时（ms）：本地服务不应让用户干等。 */
const REQUEST_TIMEOUT_MS = 10_000;

/** fetch 的 AbortSignal 需要一个 AbortController；单独持有以便 clearTimeout。 */
function timeoutSignal(): { signal: AbortSignal; done: () => void } {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
	return { signal: controller.signal, done: () => clearTimeout(timer) };
}

/**
 * 把 fetch 的失败归一为 ApiError。
 * 网络层失败（服务没起/超时）用固定脱敏文案；HTTP 错误解析响应体；
 * 其它意外异常（不应发生）只报「未知错误」，不泄漏异常细节。
 */
async function toApiErrorFromResponse(response: Response): Promise<ApiError> {
	let body: unknown = null;
	try {
		body = await response.json();
	} catch {
		// 响应体不是 JSON（如服务端崩溃时的 HTML 错误页）：交给归一化兜底。
	}
	return toApiError(body);
}

/**
 * 带鉴权的 fetch 封装：自动附加 Authorization 头；写操作额外带 CSRF token。
 *
 * CSRF token 是**一次性**的：服务端校验通过即消费。因此这里带的是「当前持有」
 * 的那一枚，消费掉之后 getCsrfToken() 返回 null，下一次写操作会因缺头被 403。
 * 上层（A10/A11 的视图）据此在收到 403 + E_CSRF 时重新登录换新 token——
 * 这个换 token 的闭环由调用方负责，本模块只负责「把该带的带上」。
 */
export async function authedFetch(path: string, init?: RequestInit): Promise<Response> {
	const token = getToken();
	const headers = new Headers(init?.headers);
	if (token !== null) {
		headers.set('Authorization', `Bearer ${token}`);
	}
	const method = (init?.method ?? 'GET').toUpperCase();
	if (method !== 'GET' && method !== 'HEAD') {
		const csrf = getCsrfToken();
		if (csrf !== null) {
			headers.set(CSRF_HEADER, csrf);
		}
	}
	const { signal, done } = timeoutSignal();
	try {
		return await fetch(`${API_BASE}${path}`, { ...init, headers, signal });
	} finally {
		done();
	}
}

/**
 * 登录：验证 token 有效性，成功即写入 sessionStorage。
 *
 * 成功时**同时保存服务端下发的 CSRF token**（响应体的 `csrfToken`）。
 * 为什么必须保存：它是此后所有写操作的钥匙，不存就意味着一登录完
 * 每一个 POST 都会被 403（A11 实测踩过）。CSRF token 不在 URL、
 * 不在日志里出现，只进 sessionStorage。
 *
 * 失败语义：
 *   - 服务端拒绝（401/403/429…）：抛出脱敏 ApiError，且**不写入**令牌，
 *     若本地残留旧令牌则一并清除（避免脏令牌继续参与后续请求）。
 *   - 网络层失败：抛出固定文案的 ApiError。
 */
export async function login(token: string): Promise<void> {
	const trimmed = token.trim();
	if (trimmed.length === 0) {
		// 空输入不发请求：本地就能判定的失败不该打扰服务端。
		throw toApiError({ code: 'E_AUTH', message: '请输入服务终端里打印的访问令牌。' });
	}
	const { signal, done } = timeoutSignal();
	let response: Response;
	try {
		response = await fetch(`${API_BASE}${LOGIN_PATH}`, {
			method: 'POST',
			// 不设 Content-Type：本请求无 body，避免触发 CORS 预检（本地工具无此需要）。
			headers: { Authorization: `Bearer ${trimmed}` },
			signal,
		});
	} catch {
		throw toApiError({ code: 'E_UNKNOWN', message: NETWORK_ERROR_MESSAGE });
	} finally {
		done();
	}

	if (response.ok) {
		setToken(trimmed);
		// CSRF token 只在登录响应体里出现这一次。解析失败（非 JSON / 字段缺失）
		// 不清除令牌本身——登录已成功，缺 CSRF 只影响后续写操作，由那些请求
		// 的 403 暴露出来，比在这里把用户踢回登录页更符合「失败不扩大」。
		setCsrfToken(await readCsrfToken(response));
		return;
	}
	// 失败路径：本地不落任何令牌，并清掉可能的旧值。
	clearToken();
	clearCsrfToken();
	throw await toApiErrorFromResponse(response);
}

/** 从登录响应体读 CSRF token；解析失败或字段缺失返回 null（不抛出）。 */
async function readCsrfToken(response: Response): Promise<string | null> {
	try {
		const payload: unknown = await response.json();
		if (typeof payload !== 'object' || payload === null) {
			return null;
		}
		const token = (payload as { csrfToken?: unknown }).csrfToken;
		return typeof token === 'string' && token.length > 0 ? token : null;
	} catch {
		return null;
	}
}

/**
 * 重新登录握手，换取一枚**新的** CSRF token。
 *
 * 为什么需要它：CSRF token 是**一次性**的（服务端校验通过即删除，见
 * server/security.ts 的 verifyCsrf）。admin 的写操作（预览渲染、保存草稿）
 * 在一次会话里会发起多次，第一次之后本地那枚就已作废。服务端没有「刷新
 * token」端点，唯一的获取途径就是再走一次登录握手——登录令牌本身没变，
 * 变的只是那枚一次性 CSRF token。
 *
 * 失败语义：登录令牌已失效（401）时**不重试**，直接抛错让上层跳登录页；
 * 只有握手成功才覆盖本地 CSRF token。
 *
 * @returns 是否换到了新 token（false 表示登录态已失效）
 */
export async function refreshCsrfToken(): Promise<boolean> {
	const token = getToken();
	if (token === null) {
		return false;
	}
	const { signal, done } = timeoutSignal();
	try {
		const response = await fetch(`${API_BASE}${LOGIN_PATH}`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${token}` },
			signal,
		});
		if (!response.ok) {
			// 登录令牌失效：清干净，让上层据此跳登录页。
			logout();
			return false;
		}
		setCsrfToken(await readCsrfToken(response));
		return getCsrfToken() !== null;
	} catch {
		// 网络层失败：不动本地状态，上层按「刷新失败」处理即可。
		return false;
	} finally {
		done();
	}
}

/**
 * 强制下线：清令牌与 CSRF token（用于收到 401 后的统一处理）。
 * 返回后由路由负责跳登录页。
 */
export function logout(): void {
	clearToken();
	clearCsrfToken();
}
