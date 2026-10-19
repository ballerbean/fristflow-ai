// 知识库导入客户端（B2）：web 层与 admin 服务之间的 HTTP 通信（vault 两条路由）。
//
// 铁律（docs/admin-架构设计.md §2.4）：web ⊥ server——本文件与 queue-client 一样
// 是那道边界的出入口，只走 HTTP JSON，返回的都是 shared 契约里的类型。
//
// 与 queue-client 的关系：CSRF 的存取与「403 换一枚重试一次」的闭环**复用**
// queue-client 导出的那套（readCsrfToken/writeCsrfToken/exchangeCsrf），
// 不复制第二份——两处 CSRF 实现一旦漂移，「哪个写操作换 token、哪个不换」
// 就会变成随机行为。本文件只多两件事：GET 候选列表（只读，无 CSRF）与
// POST 入队（写，带 CSRF）。
//
// 安全边界（与候选契约一起构成）：
//   1. **候选只有元数据**：parseCandidates 只认 source/title/date/reason 四个键，
//      响应里若多出 body/summary/text 之类字段，**在本层就被丢掉**——前端渲染
//      不到正文，不是因为服务端没给，而是因为这里不认（契约见 shared/types.ts）。
//   2. **错误脱敏**：统一走 api-error 的归一化，不回显响应原文。
//   3. **令牌只进请求头**：无 console.*，不落任何存储（CSRF 的 sessionStorage
//      策略见 queue-client 的说明）。

import { API_BASE } from './auth-client.ts';
import { getToken } from './token-store.ts';
import { NETWORK_ERROR_MESSAGE, toApiError, type ApiError } from './api-error.ts';
import { exchangeCsrf, readCsrfToken } from './queue-client.ts';
import { API_ROUTES, CSRF_HEADER } from '../../shared/protocol.ts';
import {
	ERROR_CATEGORY_BY_CODE,
	type VaultCandidate,
	type VaultImportRejection,
} from '../../shared/types.ts';

/** 请求超时（ms）：候选列表要起一次 Python 子进程（policy 逐篇判定），
 *  比普通 API 慢一截，故比 queue-client 的 10s 放宽；仍不允许永远转圈。 */
const REQUEST_TIMEOUT_MS = 30_000;

/** fetch 的超时封装。 */
function timeoutSignal(): { signal: AbortSignal; done: () => void } {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
	return { signal: controller.signal, done: () => clearTimeout(timer) };
}

/** 判别抛出的值是否已是脱敏 ApiError。 */
function isApiErrorShape(value: unknown): value is ApiError {
	return (
		typeof value === 'object' &&
		value !== null &&
		typeof (value as { code?: unknown }).code === 'string' &&
		typeof (value as { message?: unknown }).message === 'string'
	);
}

function toNetworkError(): ApiError {
	return toApiError({ code: 'E_UNKNOWN', message: NETWORK_ERROR_MESSAGE });
}

/** 从错误响应体构造脱敏 ApiError（拆 { error } 信封；与 queue-client 同口径）。 */
async function errorFromResponse(response: Response): Promise<ApiError> {
	let body: unknown = null;
	try {
		body = await response.json();
	} catch {
		// 非 JSON：交给归一化兜底，不回显原文。
	}
	const envelope = body as { error?: unknown } | null;
	return toApiError(envelope?.error ?? body);
}

/** 令牌只从 token-store 读，且只进请求头。 */
function authHeaders(): Record<string, string> {
	const token = getToken();
	return token !== null ? { Authorization: `Bearer ${token}` } : {};
}

function csrfHeaders(): Record<string, string> {
	const csrf = readCsrfToken();
	return csrf !== null ? { [CSRF_HEADER]: csrf } : {};
}

/**
 * 候选列表响应 → VaultCandidate[]。**只认四个键**（契约收窄）。
 *
 * 多出来的字段（哪怕服务端哪天误返了正文）在这里被丢弃：前端渲染不到，
 * 溯源时也有处可查（本函数是唯一的解析点）。
 */
export function parseCandidates(value: unknown): readonly VaultCandidate[] {
	if (typeof value !== 'object' || value === null) {
		return [];
	}
	const raw = (value as { candidates?: unknown }).candidates;
	if (!Array.isArray(raw)) {
		return [];
	}
	const items: VaultCandidate[] = [];
	for (const entry of raw) {
		if (typeof entry !== 'object' || entry === null) {
			continue;
		}
		const record = entry as { source?: unknown; title?: unknown; date?: unknown; reason?: unknown };
		if (typeof record.source !== 'string' || typeof record.title !== 'string') {
			continue;
		}
		items.push({
			source: record.source,
			title: record.title,
			date: typeof record.date === 'string' ? record.date : '',
			reason: typeof record.reason === 'string' ? record.reason : '',
		});
	}
	return items;
}

/** 入队响应的 rejected 分区（error 是脱敏 ApiError，shared 契约形状）。 */
function parseRejections(value: unknown): readonly VaultImportRejection[] {
	if (typeof value !== 'object' || value === null) {
		return [];
	}
	const raw = (value as { rejected?: unknown }).rejected;
	if (!Array.isArray(raw)) {
		return [];
	}
	const items: VaultImportRejection[] = [];
	for (const entry of raw) {
		if (typeof entry !== 'object' || entry === null) {
			continue;
		}
		const record = entry as { source?: unknown; error?: unknown };
		if (typeof record.source !== 'string') {
			continue;
		}
		// 服务端 envelope 里的 error 是 shared 形状（含 category）；前端
		// api-error 的 toApiError 只产 code/message，category 从共享表补，
		// 保证推给视图的对象与 shared 契约同形（视图只读 code）。
		// E_UNKNOWN 是前端归一化的兜底码（不在 ErrorCode 里），归到 state 类。
		const normalized = toApiError(record.error);
		const code = normalized.code;
		// E_UNKNOWN 是前端兜底码、不在 shared ErrorCode 内； ApiError.code 必须是合法
		// ErrorCode，故就近归到 E_STATE（与下一行 category 归 state 一致，deny-by-default）。
		const safeCode = code === 'E_UNKNOWN' ? 'E_STATE' : code;
		items.push({
			source: record.source,
			error: {
				code: safeCode,
				category: code === 'E_UNKNOWN' ? 'state' : ERROR_CATEGORY_BY_CODE[code],
				message: normalized.message,
			},
		});
	}
	return items;
}

/** 一条入队请求（勾选一行 + 填 slug）。 */
export interface VaultImportItem {
	readonly source: string;
	readonly slug: string;
	readonly type?: 'note' | 'case' | 'life' | 'resume';
}

/** 入队结果：受理数与被拒数（前端只做投影，队列进度去队列页看）。 */
export interface VaultImportResult {
	readonly acceptedCount: number;
	readonly rejected: readonly VaultImportRejection[];
}

export interface VaultClientOptions {
	/** fetch 实现（测试注入）。 */
	readonly fetchImpl?: typeof fetch;
	/** 需要重新登录（登录令牌失效）时的回调。 */
	readonly onReauth?: () => void;
	/** 403 时换 CSRF 的实现（测试注入；缺省走 queue-client 的 exchangeCsrf）。 */
	readonly exchangeCsrf?: () => Promise<boolean>;
}

/** 知识库导入客户端。 */
export interface VaultClient {
	/** 拉候选列表（只读，无 CSRF）。失败抛脱敏 ApiError。 */
	fetchCandidates(): Promise<readonly VaultCandidate[]>;
	/** 入队（写，带一次性 CSRF；403 换一枚重试一次）。 */
	importItems(items: readonly VaultImportItem[]): Promise<VaultImportResult>;
}

export function createVaultClient(options: VaultClientOptions = {}): VaultClient {
	const fetchImpl = options.fetchImpl ?? fetch;
	const exchange = options.exchangeCsrf ?? (() => exchangeCsrf(fetchImpl));

	async function fetchCandidates(): Promise<readonly VaultCandidate[]> {
		const { signal, done } = timeoutSignal();
		try {
			const response = await fetchImpl(`${API_BASE}${API_ROUTES.vaultCandidates}`, {
				headers: authHeaders(),
				signal,
			});
			if (response.status === 401) {
				options.onReauth?.();
				throw await errorFromResponse(response);
			}
			if (!response.ok) {
				throw await errorFromResponse(response);
			}
			const payload: unknown = await response.json();
			return parseCandidates(payload);
		} catch (error: unknown) {
			throw isApiErrorShape(error) ? error : toNetworkError();
		} finally {
			done();
		}
	}

	async function importItems(items: readonly VaultImportItem[]): Promise<VaultImportResult> {
		if (items.length === 0) {
			return { acceptedCount: 0, rejected: [] };
		}
		const body = JSON.stringify({ requests: [...items] });
		const { signal, done } = timeoutSignal();
		const send = (): Promise<Response> =>
			fetchImpl(`${API_BASE}${API_ROUTES.vaultImport}`, {
				method: 'POST',
				headers: { ...authHeaders(), ...csrfHeaders(), 'Content-Type': 'application/json' },
				body,
				signal,
			});
		try {
			let response = await send();
			// 上一枚 CSRF 已被别的写操作消耗：换一枚再试一次（仅一次）。
			// exchange() 内部已把新 token 写进 sessionStorage，这里不重复写。
			if (response.status === 403 && (await exchange())) {
				response = await send();
			}
			if (response.status === 401) {
				options.onReauth?.();
				throw await errorFromResponse(response);
			}
			if (!response.ok) {
				throw await errorFromResponse(response);
			}
			const payload: unknown = await response.json();
			const accepted = (payload as { accepted?: unknown }).accepted;
			return {
				acceptedCount: Array.isArray(accepted) ? accepted.length : 0,
				rejected: parseRejections(payload),
			};
		} catch (error: unknown) {
			throw isApiErrorShape(error) ? error : toNetworkError();
		} finally {
			done();
		}
	}

	return { fetchCandidates, importItems };
}
