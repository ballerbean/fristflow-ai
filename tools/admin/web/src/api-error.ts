// admin 前端错误模型。
//
// 与 docs/admin-架构设计.md §8 错误码表一致（A02 的 shared/types.ts 亦从该表对齐）。
// 本文件是 web 侧的本地副本：admin 是独立子应用，web 与 server 之间隔着 HTTP，
// 类型只在编译期存在、运行期是 JSON，因此 web 侧需要一份「读响应时用的」判别器。
// 铁律不变量：这些常量与 §8 表格一一对应，改动必须同步改文档。

/** 已知错误码枚举（§8 表 10 项）。 */
export const ERROR_CODES = [
	'E_AUTH',
	'E_CSRF',
	'E_TYPE',
	'E_SIZE',
	'E_MAGIC',
	'E_POLICY',
	'E_SCAN',
	'E_CONVERT',
	'E_QUEUE_FULL',
	'E_STATE',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** 已知错误码集合（运行期判别未知值用）。 */
const ERROR_CODE_SET: ReadonlySet<string> = new Set<string>(ERROR_CODES);

/** 判断任意字符串是否为已知错误码。 */
export function isErrorCode(value: string): value is ErrorCode {
	return ERROR_CODE_SET.has(value);
}

/**
 * 服务端错误响应体：{ code, message }，message 已是脱敏文本。
 * A03 保证 401 响应体不回显 token 本身。
 */
export interface ApiErrorBody {
	readonly code?: unknown;
	readonly message?: unknown;
}

/** 前端统一错误类型：message 一律视为脱敏文本，可直接上屏。 */
export interface ApiError {
	readonly code: ErrorCode | 'E_UNKNOWN';
	/** 脱敏的人类可读说明；绝不含敏感原文，也不含 token。 */
	readonly message: string;
}

/** 本地（未发请求/网络层）失败的展示文案，脱敏：只描述现象，不带任何凭据。 */
export const NETWORK_ERROR_MESSAGE = '无法连接到本地管理服务，请确认服务已在 127.0.0.1:4322 启动。';

/** 响应体不是合法 JSON 或缺少 message 时的兜底文案。 */
export const MALFORMED_ERROR_MESSAGE = '服务端返回了无法解析的错误响应。';

/**
 * 从错误响应体构造 ApiError。
 * 未知 code 归一为 E_UNKNOWN；缺失/非字符串 message 用兜底文案。
 * 本函数只做判别与归一，不做任何「补全」——绝不臆造 token 或文件内容。
 */
export function toApiError(body: unknown): ApiError {
	if (typeof body !== 'object' || body === null) {
		return { code: 'E_UNKNOWN', message: MALFORMED_ERROR_MESSAGE };
	}
	const { code, message } = body as ApiErrorBody;
	const messageText =
		typeof message === 'string' && message.length > 0 ? message : MALFORMED_ERROR_MESSAGE;
	const codeText = typeof code === 'string' && isErrorCode(code) ? code : 'E_UNKNOWN';
	return { code: codeText, message: messageText };
}

/** 判断未知值是否为 Error 实例（catch 的类型收窄）。 */
export function isError(value: unknown): value is Error {
	return value instanceof Error;
}
