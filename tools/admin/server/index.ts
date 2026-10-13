/**
 * admin 本地服务入口（A03 交付物 1）。
 *
 * 设计依据：docs/admin-架构设计.md §2.1、§4.1、§5。
 *
 * 本文件的职责边界（只做骨架，不做业务）：
 *   - 绑 **仅环回** 地址 `127.0.0.1:4322`；
 *   - 组装中间件链：**环回校验 → 令牌鉴权 → 路由**；
 *   - 启动时生成随机令牌并打印到终端（**不写文件、不进日志**）；
 *   - 提供登录握手 `POST /api/login`（A04 前端据此判定令牌有效性）；
 *   - 对其余 API 路由返回「未实现」（由 A05–A13 逐个接上）。
 *
 * 明确不做（避免越界到其它卡）：
 *   - **不做同源校验、不做 CSRF、不做限流**——那是 A06 的 security.ts，
 *     届时以中间件插入本文件的鉴权之后、路由之前；本文件不预先造这些闸。
 *   - **不 import** src/ 下任何模块（硬约束），也不 import web/。
 *   - 不落任何审计（audit.ts 由调用方按需接入）。
 *
 * 安全取舍说明：令牌校验**先于**任何「未实现」判断，因此对未实现的 API 路由
 * 而言，无令牌得到的是 401 而非 501——「无 token 一律 401」优先。
 * 非 API 路径（含 `/`）返回 404，不泄露内部结构。
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { API_ROUTE_TABLE, SERVER_HOST, SERVER_PORT, type HttpMethod } from '../shared/protocol.ts';
import { ERROR_CATEGORY_BY_CODE, type ApiError, type ErrorCode } from '../shared/types.ts';
import { AuthGuard, generateToken, isLoopbackAddress } from './auth.ts';

/** 登录握手路径。A04 的 auth-client.ts 的 LOGIN_PATH 与此一致。 */
export const LOGIN_PATH = '/api/login';

/** 令牌在终端打印时的标题行（唯一允许出现令牌的地方是 stdout）。 */
export const TOKEN_BANNER = 'admin 访问令牌（仅本次运行有效）：';

// ============================================================================
// 一、错误响应信封（§4.5）
// ============================================================================

/** 由错误码构造脱敏 ApiError；category 从共享表推导，避免两处漂移。 */
function apiError(code: ErrorCode, message: string): ApiError {
	return { code, category: ERROR_CATEGORY_BY_CODE[code], message };
}

/**
 * 写出统一错误信封。
 *
 * 脱敏铁律（§4.5）：`message` 只承载固定文案，**绝不回显**令牌、请求内容或
 * 用户输入的任何片段——因此本函数只接受错误码与已脱敏的固定说明。
 */
function sendError(
	res: ServerResponse,
	status: number,
	error: ApiError,
	headers?: Record<string, string>,
): void {
	const body = JSON.stringify({ error });
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
		...headers,
	});
	res.end(body);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
	});
	res.end(JSON.stringify(body));
}

// ============================================================================
// 二、中间件链：环回 → 鉴权 → 路由
// ============================================================================

/**
 * 提取 socket 远端地址。**只信 socket**，不读任何可伪造的头
 * （Host / X-Forwarded-For / X-Real-IP 一律不采信）。
 */
export function remoteAddressOf(req: IncomingMessage): string | undefined {
	return req.socket.remoteAddress ?? undefined;
}

/** 判定路径是否为已登记的 API 路由（含两条带参路由）。 */
function isRegisteredApiPath(pathname: string): boolean {
	if (API_ROUTE_TABLE.some((route) => route.path === pathname)) return true;
	return /^\/api\/queue\/[^/]+\/(retry|cancel)$/.test(pathname);
}

/** 已知路由要求的方法；未知路径返回 null。 */
function methodOfRegisteredRoute(pathname: string): HttpMethod | null {
	const exact = API_ROUTE_TABLE.find((route) => route.path === pathname);
	if (exact !== undefined) return exact.method;
	if (/^\/api\/queue\/[^/]+\/(retry|cancel)$/.test(pathname)) return 'POST';
	return null;
}

/** 鉴权失败的统一出口：401 + 固定脱敏文案，**绝不回显令牌**。 */
function rejectUnauthorized(
	res: ServerResponse,
	reason: 'missing' | 'invalid' | 'locked',
	retryAfterMs: number,
): void {
	if (reason === 'locked') {
		sendError(res, 401, apiError('E_AUTH', '尝试次数过多，登录已暂时锁定，请稍后再试。'), {
			'Retry-After': String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
		});
		return;
	}
	// 缺失与错误用同一文案，不向调用方区分，减少试探信息。
	sendError(res, 401, apiError('E_AUTH', '需要有效的访问令牌。'));
}

/**
 * 处理一个请求。导出以便单测直接驱动（无需真实监听端口）。
 *
 * 判序即语义：
 *   1. 非环回来源 → 403。
 *   2. 登录握手 POST /api/login → 走 AuthGuard，成功 200 否则 401。
 *   3. 其余 API 路径 → 先过令牌鉴权；过闸后：已知未实现 → 501，未知 → 404。
 *   4. 非 API 路径 → 404（不泄露内部结构，也无令牌要求）。
 */
export function handleRequest(req: IncomingMessage, res: ServerResponse, guard: AuthGuard): void {
	const address = remoteAddressOf(req);
	if (!isLoopbackAddress(address)) {
		// 非环回：一律拒绝，且不回显来源地址。
		sendError(res, 403, apiError('E_AUTH', '仅接受来自本机环回地址的请求。'));
		return;
	}

	const method = req.method ?? 'GET';
	const url = new URL(req.url ?? '/', `http://${SERVER_HOST}:${SERVER_PORT}`);
	const pathname = url.pathname;

	// —— 登录握手 ——
	if (pathname === LOGIN_PATH) {
		if (method !== 'POST') {
			sendError(res, 405, apiError('E_AUTH', '登录握手只接受 POST。'));
			return;
		}
		const auth = guard.verifyHeader(req.headers.authorization);
		if (!auth.ok) {
			rejectUnauthorized(res, auth.reason, auth.retryAfterMs);
			return;
		}
		// 200 即代表令牌有效；A04 据此写入 sessionStorage。响应体不含令牌。
		// CSRF token 的签发属于 A06，此处不预先造。
		sendJson(res, 200, { ok: true });
		return;
	}

	// —— 其余 API：先鉴权 ——
	if (pathname.startsWith('/api/')) {
		const auth = guard.verifyHeader(req.headers.authorization);
		if (!auth.ok) {
			rejectUnauthorized(res, auth.reason, auth.retryAfterMs);
			return;
		}
		if (!isRegisteredApiPath(pathname)) {
			sendError(res, 404, apiError('E_STATE', '未知的 API 路径。'));
			return;
		}
		const expected = methodOfRegisteredRoute(pathname);
		if (expected !== null && expected !== method) {
			sendError(res, 405, apiError('E_STATE', `该路径只接受 ${expected}。`));
			return;
		}
		// 已登记、鉴权通过，但业务尚未接入（由 A05–A13 逐个实现）。
		sendError(res, 501, apiError('E_STATE', '该接口尚未实现。'));
		return;
	}

	// —— 非 API：404 ——
	sendError(res, 404, apiError('E_STATE', '未找到该资源。'));
}

// ============================================================================
// 三、服务启动
// ============================================================================

/** 打印到终端的信息集合。抽成纯函数，便于测试断言「令牌只出现在这里」。 */
export function startupBanner(token: string, host: string, port: number): string[] {
	return [
		'──────────────────────────────────────────────',
		'admin 本地服务已启动（仅环回可达）',
		`  监听：http://${host}:${port}`,
		`  ${TOKEN_BANNER} ${token}`,
		'  该令牌仅在本次运行有效；不写入任何文件，也不进入日志。',
		'  浏览器打开上面的地址，把令牌粘贴进登录表单即可。',
		'──────────────────────────────────────────────',
	];
}

export interface AdminServerOptions {
	/** 覆盖令牌（测试用）；缺省时随机生成。 */
	token?: string;
	/** 覆盖时钟（测试用，透传给 AuthGuard）。 */
	now?: () => number;
	/** 覆盖端口（测试用）。 */
	port?: number;
	/** 覆盖监听地址（测试用）；生产恒为 127.0.0.1。 */
	host?: string;
	/** 启动横幅的输出目标；缺省写 stdout。测试注入以捕获输出。 */
	log?: (line: string) => void;
}

export interface AdminServer {
	/** 实际监听的地址与端口。 */
	readonly address: string;
	readonly port: number;
	/** 本次运行的令牌（供测试使用；生产不在任何地方留存）。 */
	readonly token: string;
	/** 底层 http.Server，供测试关闭。 */
	readonly server: ReturnType<typeof createServer>;
	/** 关闭服务。 */
	close(): Promise<void>;
}

/**
 * 创建并启动 admin 服务。
 *
 * 绑定地址**恒为环回**：默认 SERVER_HOST（127.0.0.1）。host 参数仅测试可覆盖，
 * 且调用方一旦传入非环回地址将被拒绝——避免有人用「可配置」把服务开上公网。
 */
export function startAdminServer(options: AdminServerOptions = {}): Promise<AdminServer> {
	const host = options.host ?? SERVER_HOST;
	if (!isLoopbackAddress(host)) {
		return Promise.reject(
			new Error(
				`拒绝绑定非环回地址 ${host}：admin 只允许监听 127.0.0.1（docs/admin-架构设计.md §2.1）。`,
			),
		);
	}
	const port = options.port ?? SERVER_PORT;
	const token = options.token ?? generateToken();
	const guard = new AuthGuard({
		token,
		...(options.now !== undefined ? { now: options.now } : {}),
	});
	const log = options.log ?? ((line: string) => process.stdout.write(`${line}\n`));

	const server = createServer((req, res) => {
		try {
			handleRequest(req, res, guard);
		} catch {
			// 兜底：任何未预期异常都归一为脱敏 500，绝不回显异常细节（可能含路径）。
			if (!res.headersSent) {
				sendError(res, 500, apiError('E_STATE', '服务内部错误。'));
			} else {
				res.end();
			}
		}
	});

	return new Promise<AdminServer>((resolvePromise, rejectPromise) => {
		server.once('error', rejectPromise);
		server.listen(port, host, () => {
			const addressInfo = server.address();
			const actualPort =
				typeof addressInfo === 'object' && addressInfo !== null ? addressInfo.port : port;
			for (const line of startupBanner(token, host, actualPort)) log(line);
			resolvePromise({
				address: host,
				port: actualPort,
				token,
				server,
				close: () =>
					new Promise<void>((done) => {
						server.close(() => done());
					}),
			});
		});
	});
}

// 仅在被直接运行时才启动（被测试 import 时不产生副作用）。
if (import.meta.main) {
	startAdminServer().catch((error: unknown) => {
		const reason = error instanceof Error ? error.message : '未知错误';
		process.stderr.write(`admin 服务启动失败：${reason}\n`);
		process.exitCode = 1;
	});
}
