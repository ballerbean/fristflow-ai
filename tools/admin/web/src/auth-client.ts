// 登录与带鉴权请求（A04 交付物 2 的服务端交互部分）。
//
// 与 A03 的契约：服务启动时生成随机 token 并打印到终端（不写文件、不进日志），
// 用户把它粘进登录表单。登录动作本身是一次**验证握手**：
// 带着该 token 打一次 /api/login，服务端 200 即代表 token 有效，
// 401 即无效（响应体脱敏，不回显 token）。
//
// 铁律：请求头是唯一携带令牌的地方；任何日志、URL query、错误文案都不得出现令牌。
// 本模块无 console.*。

import { clearToken, getToken, setToken } from './token-store';
import { NETWORK_ERROR_MESSAGE, toApiError, type ApiError } from './api-error';

/**
 * 本地服务地址。默认只连环回——与 A03「仅绑 127.0.0.1」对齐，
 * 前端不会把令牌发往任何非环回地址。
 */
export const API_BASE = 'http://127.0.0.1:4322';

/** 登录验证路径（A03 服务骨架提供）。 */
export const LOGIN_PATH = '/api/login';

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
 * 带鉴权的 fetch 封装：自动附加 Authorization 头。
 * 供 A10/A11 的后续视图复用；登录本身不走这里（那时还没有 token）。
 */
export async function authedFetch(path: string, init?: RequestInit): Promise<Response> {
	const token = getToken();
	const headers = new Headers(init?.headers);
	if (token !== null) {
		headers.set('Authorization', `Bearer ${token}`);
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
		return;
	}
	// 失败路径：本地不落任何令牌，并清掉可能的旧值。
	clearToken();
	throw await toApiErrorFromResponse(response);
}

/**
 * 强制下线：清令牌（用于收到 401 后的统一处理）。
 * 返回后由路由负责跳登录页。
 */
export function logout(): void {
	clearToken();
}
