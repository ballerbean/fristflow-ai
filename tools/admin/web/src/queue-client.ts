/**
 * 队列客户端（A10）：web 层与 admin 服务之间的 HTTP 通信。
 *
 * 铁律（docs/admin-架构设计.md §2.4）：**web ⊥ server**——前端不得 import 任何
 * 服务端模块，只通过 HTTP JSON 通信。本文件就是那道边界的唯一出入口：
 * 所有与队列相关的请求都从这里发，返回的都是 shared 契约里的类型。
 *
 * 三条安全/正确性边界（本文件的硬约束）：
 *
 * 1. **前端只做投影，不本地维护第二份队列状态**。本模块不缓存、不改写、不做
 *    乐观更新：每次读都真发一次 `GET /api/queue`，写操作成功后也由调用方重新
 *    拉快照，而不是本地把那条改成「已取消」。本地副本一旦与服务端漂移，用户
 *    看到的进度就是假的，而取消失败也不会被发现。
 *
 * 2. **写操作必须带一次性 CSRF token**（A06 的 security.ts 签发、校验、消费）。
 *    每枚只能用一次（verifyCsrf 通过即删除），而队列页一次会话里会有多次写
 *    （上传/取消/重试）。因此本模块自带「换 token」闭环：写操作收到
 *    403 + E_CSRF 时，用**登录令牌**再走一次登录握手换一枚新 CSRF
 *    （`POST /api/login` 是唯一签发点），然后重试原请求一次。
 *    仍失败才抛错——用户点一次「取消」就该成功，不该因为「上一枚用过了」撞墙。
 *
 * 3. **令牌只进请求头，绝不进日志/URL/错误文案**。本模块无 console.*；
 *    错误统一归一为脱敏 ApiError（code + 固定文案），不回显任何响应原文。
 *
 * 为什么轮询而不是 SSE/WebSocket（A10 需决定的开放问题 Q2）：
 *   队列快照本身就是 `GET /api/queue`，且 percent 由服务端算好总体值，
 *   轮询拿到的数据与推送完全同源。本地单用户工具的量级下，1s 间隔的轮询
 *   开销可忽略；而 SSE 需要服务端改造（连接管理、心跳、断线重连），
 *   收益只有「省几次请求」。协议层已为此预留（protocol.ts 的 PROGRESS_SOURCE
 *   注释：后续改推送不改 UploadTask/QueueState 字段），故这里选轮询。
 */

import { API_BASE, LOGIN_PATH } from './auth-client.ts';
import { getToken } from './token-store.ts';
import { NETWORK_ERROR_MESSAGE, toApiError, type ApiError } from './api-error.ts';
import {
	API_ROUTES,
	buildCancelPath,
	buildRetryPath,
	CSRF_HEADER,
	UPLOAD_DRAFT_FIELD_NAME,
	type PublishFailure,
	type UploadRejection,
} from '../../shared/protocol.ts';
import { parseQueueState, type QueueStateLike } from './queue-view-model.ts';
import type { ManifestDraft, UploadTask } from '../../shared/types.ts';

/** 队列快照轮询间隔（ms）。本地单用户工具，1s 足够跟手又不吵。 */
export const QUEUE_POLL_INTERVAL_MS = 1000;

/** 请求超时（ms）：与 auth-client 同量级，本地服务不该让用户干等。 */
const REQUEST_TIMEOUT_MS = 10_000;

/** 上传字段名（§7 数据流第 1 步；协议常量，不散落字面量）。 */
export const UPLOAD_FIELD = 'files';

/**
 * CSRF token 的 sessionStorage 键。
 *
 * 与登录令牌同策略：只存 sessionStorage（关页即失效），禁止 localStorage。
 * 安全性依据：同源强校验已把跨站请求挡在门外（ALLOWED_ORIGINS 白名单 +
 * Origin 头不可伪造），CSRF token 不需要比登录令牌更强的存储保护——但也
 * **不能更弱**，否则「读不到 token」的前提就不成立。
 */
export const CSRF_STORAGE_KEY = 'admin.csrf.v1';

/** 快照变更回调。 */
export type QueueListener = (state: QueueStateLike) => void;

/** 错误回调（脱敏后的 ApiError）。 */
export type QueueErrorListener = (error: ApiError) => void;

/** 需要重新登录（登录令牌失效）时的回调。 */
export type ReauthListener = () => void;

export interface QueueClientOptions {
	/** 轮询间隔；默认 QUEUE_POLL_INTERVAL_MS。 */
	readonly pollIntervalMs?: number;
	/** fetch 实现（测试注入）。 */
	readonly fetchImpl?: typeof fetch;
	/** 重新登录握手换 CSRF 的实现（测试注入；缺省走本模块的 exchangeCsrf）。 */
	readonly exchangeCsrf?: () => Promise<boolean>;
	/** 需要重新登录时调用（登出并跳登录页由调用方决定）。 */
	readonly onReauth?: ReauthListener;
}

/** 队列客户端。所有方法都不持有队列副本，只搬运快照。 */
export interface QueueClient {
	/** 拉一次快照（失败抛脱敏 ApiError）。 */
	fetchQueue(): Promise<QueueStateLike>;
	/**
	 * 上传文件（multipart）。返回受理项与被拒项；失败抛脱敏 ApiError。
	 *
	 * `draft` 可选：编辑器产出的 `ManifestDraft`，作为 multipart 的 draft 文本字段
	 * 随文件一并上传（决策 1）。服务端重新校验后才挂到队列项上；缺省时该条目的
	 * manifest 为 null（发布时被 deny-by-default 拦下）。
	 */
	uploadFiles(
		files: readonly File[],
		draft?: ManifestDraft | null,
	): Promise<{
		readonly accepted: readonly UploadTask[];
		readonly rejected: readonly UploadRejection[];
	}>;
	/** 取消一个队列项（仅 ready 之前）。 */
	cancel(id: string): Promise<void>;
	/** 重试一个队列项（仅 failed）。 */
	retry(id: string): Promise<void>;
	/** 发布一批已 ready 的队列项（真实落盘）。返回逐项结果；失败抛脱敏 ApiError。 */
	publish(ids: readonly string[]): Promise<{
		readonly published: readonly string[];
		readonly failed: readonly PublishFailure[];
	}>;
	/** 开始轮询；返回停止函数。 */
	startPolling(onState: QueueListener, onError?: QueueErrorListener): () => void;
	/** 立即停轮询（视图卸载时调用，避免泄漏定时器）。 */
	stopPolling(): void;
}

// ---------------------------------------------------------------------------
// CSRF token 的本地存取（sessionStorage；与 token-store 同源的安全姿态）
// ---------------------------------------------------------------------------

/** 读 CSRF token；存储不可用/无值返回 null。 */
export function readCsrfToken(): string | null {
	try {
		const raw = window.sessionStorage.getItem(CSRF_STORAGE_KEY);
		return raw !== null && raw.length > 0 ? raw : null;
	} catch {
		return null;
	}
}

/** 写 CSRF token（登录握手拿到新 token 后调用）。 */
export function writeCsrfToken(token: string): void {
	try {
		window.sessionStorage.setItem(CSRF_STORAGE_KEY, token);
	} catch {
		// 存储不可用（隐私模式）：写不进去，后续写操作会因缺头被 403，
		// 由 runWrite 的换 token 分支暴露，不会静默变成「无 CSRF 也发请求」。
	}
}

/** 清 CSRF token（登出/重新登录时调用）。 */
export function clearCsrfToken(): void {
	try {
		window.sessionStorage.removeItem(CSRF_STORAGE_KEY);
	} catch {
		// 清理失败不影响登出本身（登录令牌已由 auth-client.logout 清掉）。
	}
}

/**
 * 走一次登录握手，换一枚新的 CSRF token。
 *
 * 为什么用登录握手而不是专用刷新端点：服务端（A03/A06）**没有** refresh 端点，
 * 唯一的签发点是 `POST /api/login` 成功后的响应体。登录令牌本身不变，
 * 变的只是那枚一次性 CSRF token。
 *
 * 失败语义：登录令牌已失效（非 2xx）时不动本地 CSRF（留着旧值只会继续 403，
 * 由调用方的 onReauth 跳登录页），返回 false 让上层按「换不到」处理。
 */
export async function exchangeCsrf(fetchImpl: typeof fetch = fetch): Promise<boolean> {
	const token = getToken();
	if (token === null) {
		return false;
	}
	const { signal, done } = timeoutSignal();
	try {
		const response = await fetchImpl(`${API_BASE}${LOGIN_PATH}`, {
			method: 'POST',
			// 不设 Content-Type：本请求无 body，避免触发 CORS 预检。
			headers: { Authorization: `Bearer ${token}` },
			signal,
		});
		if (!response.ok) {
			return false;
		}
		const payload: unknown = await response.json();
		const csrf = (payload as { csrfToken?: unknown } | null)?.csrfToken;
		if (typeof csrf !== 'string' || csrf.length === 0) {
			return false;
		}
		writeCsrfToken(csrf);
		return true;
	} catch {
		return false;
	} finally {
		done();
	}
}

// ---------------------------------------------------------------------------
// 实现
// ---------------------------------------------------------------------------

/** fetch 的超时封装：本地服务挂起时不该让按钮永远转圈。 */
function timeoutSignal(): { signal: AbortSignal; done: () => void } {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
	return { signal: controller.signal, done: () => clearTimeout(timer) };
}

/** 把 fetch 的异常归一为脱敏 ApiError。 */
function toNetworkError(): ApiError {
	return toApiError({ code: 'E_UNKNOWN', message: NETWORK_ERROR_MESSAGE });
}

/**
 * 从错误响应体构造脱敏 ApiError。
 *
 * 信封要拆一层：服务端统一用 `{ error: ApiError }`（shared/protocol.ts 的
 * ErrorResponseBody），而 toApiError 读的是 ApiError 本身的 code/message。
 * 不拆的后果是**每一个服务端错误都归一成 E_UNKNOWN**——调用方再也分不清
 * 「队列已满」「状态不允许」还是「鉴权失效」，只能显示一句笼统的失败。
 * 拆完仍容忍「直接给 ApiError」的形状（防御服务端哪天去掉信封）。
 *
 * 解析失败（非 JSON）用兜底文案，不回显任何响应原文。
 */
async function errorFromResponse(response: Response): Promise<ApiError> {
	let body: unknown = null;
	try {
		body = await response.json();
	} catch {
		// 非 JSON（服务崩溃时的 HTML 错误页）：交给归一化兜底。
	}
	const envelope = body as { error?: unknown } | null;
	const inner = envelope?.error ?? body;
	return toApiError(inner);
}

/** 判别抛出的值是否已是脱敏 ApiError（本模块的归一产物）。 */
function isApiErrorShape(value: unknown): value is ApiError {
	return (
		typeof value === 'object' &&
		value !== null &&
		typeof (value as { code?: unknown }).code === 'string' &&
		typeof (value as { message?: unknown }).message === 'string'
	);
}

/**
 * 创建一个队列客户端。
 *
 * 依赖（fetch / 换 token / reauth 回调）全部可注入，因此本模块可在
 * node:test 里用假 fetch 驱动，不需要起真服务。
 */
export function createQueueClient(options: QueueClientOptions = {}): QueueClient {
	const fetchImpl = options.fetchImpl ?? fetch;
	const exchange = options.exchangeCsrf ?? (() => exchangeCsrf(fetchImpl));
	const pollIntervalMs = options.pollIntervalMs ?? QUEUE_POLL_INTERVAL_MS;

	let pollTimer: number | undefined;
	let polling = false;
	/** 串行化写操作：每枚 CSRF 只能用一次，并发写会互相顶掉对方那枚。 */
	let writeChain: Promise<unknown> = Promise.resolve();

	/** 令牌只从 token-store 读，且只进请求头；不记录、不回显。 */
	function authHeaders(): Record<string, string> {
		const token = getToken();
		return token !== null ? { Authorization: `Bearer ${token}` } : {};
	}

	/** CSRF 请求头；没有 token 时返回空对象（写操作会因缺头被 403 而走换 token 分支）。 */
	function csrfHeaders(): Record<string, string> {
		const csrf = readCsrfToken();
		return csrf !== null ? { [CSRF_HEADER]: csrf } : {};
	}

	async function fetchQueue(): Promise<QueueStateLike> {
		const { signal, done } = timeoutSignal();
		try {
			const response = await fetchImpl(`${API_BASE}${API_ROUTES.queue}`, {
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
			// 响应体是 QueueResponseBody（{ state }）；也容忍直接给 state 的形状，
			// 判别逻辑在 parseQueueState 里，这里只做取值。
			const envelope = payload as { state?: unknown } | null;
			const state = parseQueueState(envelope?.state ?? payload);
			if (state === null) {
				throw toApiError({ code: 'E_STATE', message: '队列快照格式不正确。' });
			}
			return state;
		} catch (error: unknown) {
			throw isApiErrorShape(error) ? error : toNetworkError();
		} finally {
			done();
		}
	}

	async function uploadFiles(
		files: readonly File[],
		draft?: ManifestDraft | null,
	): Promise<{
		readonly accepted: readonly UploadTask[];
		readonly rejected: readonly UploadRejection[];
	}> {
		if (files.length === 0) {
			return { accepted: [], rejected: [] };
		}
		const form = new FormData();
		for (const file of files) {
			form.append(UPLOAD_FIELD, file, file.name);
		}
		// 决策 1：上传时携带 manifest（draft 文本字段）。服务端用 validateDraft
		// 重新校验后才挂到条目上——前端这里只是把编辑器草稿原样交给服务端，
		// 不做任何构造或补全。
		if (draft !== undefined && draft !== null) {
			form.append(UPLOAD_DRAFT_FIELD_NAME, JSON.stringify(draft));
		}
		const { signal, done } = timeoutSignal();
		try {
			let response = await fetchImpl(`${API_BASE}${API_ROUTES.upload}`, {
				method: 'POST',
				headers: { ...authHeaders(), ...csrfHeaders() },
				body: form,
				signal,
			});
			// 上一枚 CSRF 已用过：换一枚再试一次（仅一次，避免无限重试）。
			if (response.status === 403 && (await exchange())) {
				response = await fetchImpl(`${API_BASE}${API_ROUTES.upload}`, {
					method: 'POST',
					headers: { ...authHeaders(), ...csrfHeaders() },
					body: form,
					signal,
				});
			}
			if (response.status === 401) {
				options.onReauth?.();
				throw await errorFromResponse(response);
			}
			if (!response.ok) {
				throw await errorFromResponse(response);
			}
			const payload: unknown = await response.json();
			const accepted = Array.isArray((payload as { accepted?: unknown }).accepted)
				? ((payload as { accepted: unknown[] }).accepted as UploadTask[])
				: [];
			const rejected = Array.isArray((payload as { rejected?: unknown }).rejected)
				? (payload as { rejected: UploadRejection[] }).rejected
				: [];
			return { accepted, rejected };
		} catch (error: unknown) {
			throw isApiErrorShape(error) ? error : toNetworkError();
		} finally {
			done();
		}
	}

	/**
	 * 发一个带 CSRF 的写操作（取消/重试共用）。
	 *
	 * 串行化（writeChain）：每枚 CSRF 只能用一次，两个写操作并发时会互相顶掉
	 * （后到的消耗掉前一枚）。用 Promise 链把它们排成一行，等前一个落定再发
	 * 下一个。代价是取消+重试连点时不并行——本地单用户场景下这是正确取舍。
	 *
	 * 403 自动换一枚新 CSRF 重试一次：用户点「取消」的意图明确，不该因为
	 * 「上一枚已被别的写操作消耗」而失败。仍失败才抛脱敏错误。
	 */
	function sendWrite(path: string): Promise<void> {
		const run = writeChain.then(async () => {
			const { signal, done } = timeoutSignal();
			try {
				let response = await fetchImpl(`${API_BASE}${path}`, {
					method: 'POST',
					headers: { ...authHeaders(), ...csrfHeaders() },
					signal,
				});
				if (response.status === 403 && (await exchange())) {
					response = await fetchImpl(`${API_BASE}${path}`, {
						method: 'POST',
						headers: { ...authHeaders(), ...csrfHeaders() },
						signal,
					});
				}
				if (response.status === 401) {
					options.onReauth?.();
					throw await errorFromResponse(response);
				}
				if (!response.ok) {
					throw await errorFromResponse(response);
				}
			} catch (error: unknown) {
				throw isApiErrorShape(error) ? error : toNetworkError();
			} finally {
				done();
			}
		});
		// 链不能因单次失败而断掉：吞掉这一次的错，继续接下一次。
		writeChain = run.catch(() => undefined);
		return run;
	}

	/**
	 * 发布一批已 ready 的队列项（真实落盘）。
	 *
	 * 写操作：带 Authorization + CSRF，且**串行化到 writeChain**——每枚 CSRF 只能
	 * 用一次，发布与取消/重试并发时会互相顶掉（见 sendWrite 的说明）。403 换一枚
	 * 新 CSRF 重试一次（与 sendWrite 同策略）。
	 *
	 * 请求体是 JSON `{ ids }`（协议 PublishRequestBody）。返回**服务端逐项结果**
	 * （published / failed），**不本地改状态**——发布成功的项由下一次快照体现
	 * （D3：前端不维护第二份队列状态）。整批中止（E_POLICY/E_SCAN 等）由服务端在
	 * failed 里逐项给出，故这里正常返回而不是抛错；只有网络/鉴权失败才抛。
	 */
	function publish(ids: readonly string[]): Promise<{
		readonly published: readonly string[];
		readonly failed: readonly PublishFailure[];
	}> {
		const body = JSON.stringify({ ids: [...ids] });
		const run = writeChain.then(async () => {
			const { signal, done } = timeoutSignal();
			const send = (): Promise<Response> =>
				fetchImpl(`${API_BASE}${API_ROUTES.publish}`, {
					method: 'POST',
					headers: {
						...authHeaders(),
						...csrfHeaders(),
						'Content-Type': 'application/json',
					},
					body,
					signal,
				});
			try {
				let response = await send();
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
				const published = Array.isArray((payload as { published?: unknown }).published)
					? (payload as { published: unknown[] }).published.filter(
							(id): id is string => typeof id === 'string',
						)
					: [];
				const failed = Array.isArray((payload as { failed?: unknown }).failed)
					? (payload as { failed: PublishFailure[] }).failed
					: [];
				return { published, failed };
			} catch (error: unknown) {
				throw isApiErrorShape(error) ? error : toNetworkError();
			} finally {
				done();
			}
		});
		writeChain = run.catch(() => undefined);
		return run;
	}

	/**
	 * 当前轮询链的停止函数（模块级单例）。
	 *
	 * 为什么提成实例字段而不是每次新建闭包：调用方（视图）会把拿到的停止函数
	 * 存起来，卸载时调一次。若每次 startPolling 都返回新闭包，那么「后一次
	 * startPolling 的返回值」与「前一次存下的」不是同一个函数，重复启动时
	 * 调用方无法确认自己停的是同一条链。提成单例后，无论启动几次，
	 * 拿到的都是同一个停止入口。
	 */
	let stopActivePolling: (() => void) | null = null;

	function startPolling(onState: QueueListener, onError?: QueueErrorListener): () => void {
		if (polling && stopActivePolling !== null) {
			return stopActivePolling;
		}
		polling = true;
		// stopped 由停止函数置位（在途请求回来后不再回调、不再排下一轮）。
		let stopped = false;

		async function tick(): Promise<void> {
			if (stopped) {
				return;
			}
			try {
				const state = await fetchQueue();
				if (!stopped) {
					onState(state);
				}
			} catch (error: unknown) {
				if (!stopped && onError !== undefined) {
					onError(isApiErrorShape(error) ? error : toNetworkError());
				}
			} finally {
				if (!stopped) {
					pollTimer = setTimeout(() => void tick(), pollIntervalMs) as unknown as number;
				}
			}
		}

		const stop = (): void => {
			stopped = true;
			stopPolling();
		};
		stopActivePolling = stop;
		void tick();
		return stop;
	}

	function stopPolling(): void {
		polling = false;
		stopActivePolling = null;
		if (pollTimer !== undefined) {
			clearTimeout(pollTimer);
			pollTimer = undefined;
		}
	}

	return {
		fetchQueue,
		uploadFiles,
		cancel: (id: string) => sendWrite(buildCancelPath(id)),
		retry: (id: string) => sendWrite(buildRetryPath(id)),
		publish,
		startPolling,
		stopPolling,
	};
}
