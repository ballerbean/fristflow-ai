/**
 * Workers 侧统一错误信封与响应出口（M1a）。
 *
 * 定位：把 tools/admin/server/index.ts 的 sendError / sendJson / apiError /
 * errorStatus / classifyUploadError 搬到 **Web Response** 形态。脱敏铁律不变：
 * `message` 只承载固定文案，**绝不回显**令牌、请求内容或用户输入片段（§4.5）。
 *
 * 判序契约：错误码 → HTTP 状态位用 shared/types.ts 的 HTTP_STATUS_BY_CODE
 * （未登记码就近 400），与 Node 版逐字一致。
 */

import {
	ERROR_CATEGORY_BY_CODE,
	HTTP_STATUS_BY_CODE,
	type ApiError,
	type ErrorCode,
} from '../../tools/admin/shared/types.ts';

/** 由错误码构造脱敏 ApiError；category 从共享表推导，避免两处漂移。 */
export function apiError(code: ErrorCode, message: string): ApiError {
	return { code, category: ERROR_CATEGORY_BY_CODE[code], message };
}

/** 错误码 → HTTP 状态位；未登记的码就近映射 400。 */
export function errorStatus(code: ErrorCode): number {
	return HTTP_STATUS_BY_CODE[code] ?? 400;
}

/** JSON 响应头（禁缓存，避免令牌/CSRF/队列快照被中间层留存）。 */
function jsonHeaders(extra?: Record<string, string>): HeadersInit {
	return {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
		...extra,
	};
}

/** 成功 JSON 响应。 */
export function json(body: unknown, status = 200, headers?: Record<string, string>): Response {
	return new Response(JSON.stringify(body), { status, headers: jsonHeaders(headers) });
}

/** 统一错误信封响应 `{ error: ApiError }`。 */
export function sendError(
	status: number,
	error: ApiError,
	headers?: Record<string, string>,
): Response {
	return json({ error }, status, headers);
}

/** 由错误码直接构造错误响应。 */
export function errorResponse(
	code: ErrorCode,
	message: string,
	headers?: Record<string, string>,
): Response {
	return sendError(errorStatus(code), apiError(code, message), headers);
}
