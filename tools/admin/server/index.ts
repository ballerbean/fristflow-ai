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
 *   - **不实现**同源校验、CSRF、限流的判定逻辑本体——那是 A06 的 security.ts；
 *     本文件只负责**按正确顺序调用它**（鉴权之后、路由之前）。
 *   - **不 import** src/ 下任何模块（硬约束），也不 import web/。
 *   - 不落任何审计（audit.ts 由调用方按需接入）。
 *
 * 安全取舍说明：令牌校验**先于**任何「未实现」判断，因此对未实现的 API 路由
 * 而言，无令牌得到的是 401 而非 501——「无 token 一律 401」优先。
 * 非 API 路径（含 `/`）返回 404，不泄露内部结构。
 *
 * A06 接入后的中间件链（判序即语义）：
 *   环回校验 → 登录握手分流 → 令牌鉴权 → 同源 → CSRF → 限流 → 路由
 * 登录握手**不经过**安全中间件（此时还没有 CSRF token 可带），
 * 它单独走 login 级限流；登录成功后在响应体里下发 CSRF token。
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import {
	API_ROUTES,
	API_ROUTE_TABLE,
	SERVER_HOST,
	SERVER_PORT,
	type HttpMethod,
} from '../shared/protocol.ts';
import { ERROR_CATEGORY_BY_CODE, type ApiError, type ErrorCode } from '../shared/types.ts';
import { AuthGuard, generateToken, isLoopbackAddress } from './auth.ts';
import { handleEditorSave } from './editor.ts';
import { renderCard, type CardVariant } from './preview.ts';
import {
	createSecurityMiddleware,
	rejectRateLimited,
	SecurityGate,
	type SecurityGateOptions,
} from './security.ts';

/** 登录握手路径。A04 的 auth-client.ts 的 LOGIN_PATH 与此一致。 */
export const LOGIN_PATH = '/api/login';

/** 编辑器保存路径（A11）。 */
export const EDITOR_SAVE_PATH = API_ROUTES.editorSave;

/** 卡片预览路径（A11）。 */
export const PREVIEW_PATH = API_ROUTES.preview;

/** 请求体大小上限（编辑器提交的是 JSON，远小于 multipart 上传上限）。 */
const JSON_BODY_LIMIT_BYTES = 1024 * 1024;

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

/** 读取请求体文本（有界：超限即拒，不读一半）。 */
function readBody(req: IncomingMessage, limitBytes: number): Promise<string> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		let total = 0;
		req.on('data', (chunk: Buffer) => {
			total += chunk.length;
			if (total > limitBytes) {
				reject(new Error('body too large'));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on('end', () => {
			resolve(Buffer.concat(chunks).toString('utf8'));
		});
		req.on('error', reject);
	});
}

/**
 * POST /api/editor/save：编辑器保存（A11）。
 *
 * 双校验的服务端一半：handleEditorSave 与前端共用 shared/frontmatter.ts 的
 * validateDraft。**不落盘**——保存只是把结构化草稿交回前端（随后由 A12 挂到
 * 队列项上），落盘 src/content/ 仍是 published 阶段的职责（铁律 7）。
 */
function handleEditorSaveRoute(req: IncomingMessage, res: ServerResponse): void {
	void (async () => {
		let raw: string;
		try {
			raw = await readBody(req, JSON_BODY_LIMIT_BYTES);
		} catch {
			sendError(res, 413, apiError('E_SIZE', '请求体过大。'));
			return;
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			sendError(res, 400, apiError('E_STATE', '请求体不是合法 JSON。'));
			return;
		}
		const result = handleEditorSave(parsed);
		if (!result.ok) {
			// 字段级错误上屏：message 是 shared/frontmatter.ts 生成的脱敏文案。
			sendJson(res, 400, { ok: false, errors: result.errors });
			return;
		}
		sendJson(res, 200, { ok: true, markdown: result.markdown });
	})();
}

/**
 * POST /api/preview：卡片预览（A11）。
 *
 * 服务端渲染真实的 src/components/ContentCard.astro 并返回 HTML 片段。
 * 失败不阻塞编辑：返回 200 + error 字段，让前端在预览区显示脱敏原因，
 * 表单本身仍可提交（预览是辅助信息，不是提交前提）。
 */
async function handlePreviewRoute(req: IncomingMessage, res: ServerResponse): Promise<void> {
	let raw: string;
	try {
		raw = await readBody(req, JSON_BODY_LIMIT_BYTES);
	} catch {
		sendError(res, 413, apiError('E_SIZE', '请求体过大。'));
		return;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		sendError(res, 400, apiError('E_STATE', '请求体不是合法 JSON。'));
		return;
	}
	const draft = extractPreviewDraft(parsed);
	if (draft === null) {
		sendError(res, 400, apiError('E_STATE', '请求体缺少合规的 draft 对象。'));
		return;
	}
	const variant = extractVariant(parsed);
	const result = await renderCard(draft, variant);
	// 预览失败也返回 200：前端按 error 字段展示，不当成请求失败。
	sendJson(res, 200, { html: result.html, error: result.error });
}

/** 从预览请求体提取 draft；不合规返回 null。 */
function extractPreviewDraft(parsed: unknown): ManifestDraftLike | null {
	if (typeof parsed !== 'object' || parsed === null) {
		return null;
	}
	const candidate = parsed as { draft?: unknown };
	const draft = candidate.draft;
	if (typeof draft !== 'object' || draft === null) {
		return null;
	}
	const d = draft as Record<string, unknown>;
	if (
		typeof d.title !== 'string' ||
		typeof d.date !== 'string' ||
		typeof d.summary !== 'string' ||
		typeof d.slug !== 'string' ||
		!Array.isArray(d.tags)
	) {
		return null;
	}
	return {
		title: d.title,
		date: d.date,
		type: typeof d.type === 'string' ? (d.type as ManifestDraftLike['type']) : 'note',
		summary: d.summary,
		tags: d.tags.filter((tag): tag is string => typeof tag === 'string'),
		publish: d.publish === true,
		draft: d.draft !== false,
		reviewed: d.reviewed === true,
		slug: d.slug,
		route: typeof d.route === 'string' ? d.route : '',
	};
}

/** 预览请求里的 draft 形态（与 shared 的 ManifestDraft 结构一致）。 */
interface ManifestDraftLike {
	title: string;
	date: string;
	type: 'note' | 'case' | 'life' | 'resume';
	summary: string;
	tags: string[];
	publish: boolean;
	draft: boolean;
	reviewed: boolean;
	slug: string;
	route: string;
}

/** 从预览请求体提取变体；缺省或非法值回落 default。 */
function extractVariant(parsed: unknown): CardVariant {
	if (typeof parsed !== 'object' || parsed === null) {
		return 'default';
	}
	const variant = (parsed as { variant?: unknown }).variant;
	if (variant === 'compact' || variant === 'minimal' || variant === 'featured') {
		return variant;
	}
	return 'default';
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
 *   2. 登录握手 POST /api/login → 走 AuthGuard + login 级限流，成功 200
 *      （响应体带一次性 CSRF token）否则 401。
 *   3. 其余 API 路径 → 先过令牌鉴权；再过安全中间件（同源 → CSRF → 限流）；
 *      过闸后：已知未实现 → 501，未知 → 404。
 *   4. 非 API 路径 → 404（不泄露内部结构，也无令牌要求）。
 *
 * 登录握手为什么不过安全中间件：浏览器发起登录时手里还没有 CSRF token
 * （token 正是登录成功后才下发的），要求它携带会形成死锁。登录由
 * 「环回 + 令牌 + login 级限流 + AuthGuard 的失败锁定」四道闸保护，
 * 其中限流与锁定正是为它准备的。
 */
export function handleRequest(
	req: IncomingMessage,
	res: ServerResponse,
	guard: AuthGuard,
	security?: SecurityGate,
): void {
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
		// login 级限流：登录是令牌枚举与密码喷射的主战场，故分级最严
		//（5 次/分钟，见 ratelimit.ts 的 DEFAULT_LIMITS.login）。
		// 与 AuthGuard 的「5 次失败锁 15 分钟」叠加：前者按频率、后者按失败。
		//
		// 判序说明（两个闸的配额都是 5，谁先生效取决于调用形状）：
		//   限流在前——它计的是「所有到达的登录尝试」（含成功），
		//   而 AuthGuard 计的是「连续失败」。把限流放在前面意味着：
		//   即使攻击者手里有正确令牌，也无法用它在 1 分钟内刷进第 6 次；
		//   反过来，若 AuthGuard 先判，则「5 次失败即锁」会在第 5 次触发，
		//   而限流要到第 6 次才触发——前者的窗口更长、更早拦下爆破。
		//   两者叠加后的实际效果：第 5 次失败同时触发锁定与配额耗尽，
		//   第 6 次起两种拒绝（401+Retry-After / 429+Retry-After）都可能出现，
		//   由请求到达顺序决定。这对使用方无差别——都是「稍后再试」。
		if (security !== undefined) {
			const verdict = security.hitRateLimit('login', remoteAddressOf(req) ?? 'unknown');
			if (!verdict.allowed) {
				rejectRateLimited(res, verdict.retryAfterMs);
				return;
			}
		}
		const auth = guard.verifyHeader(req.headers.authorization);
		if (!auth.ok) {
			rejectUnauthorized(res, auth.reason, auth.retryAfterMs);
			return;
		}
		// 200 即代表令牌有效；A04 据此写入 sessionStorage。
		// CSRF token 只出现在这个响应体里——它是「登录成功的证明」，
		// 也是此后所有写操作的钥匙。响应体不含登录令牌本身。
		if (security !== undefined) {
			const csrf = security.issueCsrf();
			sendJson(res, 200, { ok: true, csrfToken: csrf.token });
			return;
		}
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
		if (security !== undefined) {
			// 同源 → CSRF → 限流。三道闸都在 security.ts 内，
			// 这里只按顺序调用；任一不过，它已直接写好 403/429 响应。
			const outcome = createSecurityMiddleware({ gate: security })(req, res, pathname);
			if (!outcome.ok) return;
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
		// —— A11 编辑器两条路由 ——
		// 读 body 后交给对应处理器；处理器只做纯校验/渲染，不落盘。
		if (pathname === EDITOR_SAVE_PATH) {
			handleEditorSaveRoute(req, res);
			return;
		}
		if (pathname === PREVIEW_PATH) {
			void handlePreviewRoute(req, res);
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
	/** 覆盖时钟（测试用，透传给 AuthGuard 与 SecurityGate）。 */
	now?: () => number;
	/** 覆盖端口（测试用）。 */
	port?: number;
	/** 覆盖监听地址（测试用）；生产恒为 127.0.0.1。 */
	host?: string;
	/** 启动横幅的输出目标；缺省写 stdout。测试注入以捕获输出。 */
	log?: (line: string) => void;
	/**
	 * 安全闸配置（A06）。缺省时用生产默认（2 小时 CSRF TTL、分级限流默认值）。
	 * 传 `undefined` 表示启用；**不传 null**——null 会让安全闸整个关掉，
	 * 那在本地面向单用户的工具里同样是不可接受的降级。
	 */
	security?: SecurityGateOptions;
}

export interface AdminServer {
	/** 实际监听的地址与端口。 */
	readonly address: string;
	readonly port: number;
	/** 本次运行的令牌（供测试使用；生产不在任何地方留存）。 */
	readonly token: string;
	/** 三道安全闸（同源 / CSRF / 限流），供测试驱动与运维观测。 */
	readonly security: SecurityGate;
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
	const security = new SecurityGate({
		...(options.now !== undefined ? { now: options.now } : {}),
		...options.security,
	});
	const log = options.log ?? ((line: string) => process.stdout.write(`${line}\n`));

	const server = createServer((req, res) => {
		try {
			handleRequest(req, res, guard, security);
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
				security,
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
