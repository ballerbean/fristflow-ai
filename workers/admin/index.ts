/**
 * admin Worker 入口（M1a）——fetch 形态，替代 Node 版 index.ts 的 http 适配层。
 *
 * 中间件链（判序一字不改，§5.2 / docs/admin-架构设计.md）：
 *   POST /api/login → login 级限流 → 令牌鉴权 → 签发 CSRF（不过安全中间件）
 *   其余 /api/*    → 令牌鉴权 → 同源 → CSRF → 限流 → 路由分发
 *   非 /api/*      → Workers Assets（admin SPA 静态托管）
 *
 * 与 Node 版的差异只在**载体与门槛**：
 *   - 令牌鉴权的失败计数/锁定时限、限流计数、CSRF 一次性令牌 → KV（auth/ratelimit/security）；
 *   - 六态队列、审计、已发布内容 → D1（queue/audit/publish）；
 *   - 「仅环回 socket」门槛 → 「站长域名 + localhost」origin 白名单（security，可配置）。
 * 判序、错误码、响应形状全部对等；`handleFetch` 直接导出供测试用 getPlatformProxy 的
 * 真实 KV/D1 驱动（无需起 workerd 打包整包）。
 */

import type { Env, ExecutionContext } from './env.ts';
import { nowMs } from './env.ts';
import { AuthGuard, generateToken } from './auth.ts';
import { RateLimiterKV } from './ratelimit.ts';
import { SecurityGate, allowedOriginsOf, guardApi } from './security.ts';
import { UploadQueue } from './queue.ts';
import { AuditLog } from './audit.ts';
import {
	createDefenseBridge,
	createDefenseWorkerRunner,
	createImageStripper,
} from './defense-bridge.ts';
import {
	API_ROUTES,
	LOGIN_PATH,
	isRegisteredApiPath,
	matchQueueItemAction,
	methodOfRegisteredRoute,
} from './routes.ts';
import { apiError, errorResponse, json, sendError } from './errors.ts';
import {
	handleCancel,
	handleEditorSaveRoute,
	handlePublish,
	handlePreview,
	handleQueueSnapshot,
	handleRetry,
	handleUpload,
	handleContentImport,
	handleContentList,
	handleContentUpdate,
	handleVaultCandidates,
	handleVaultImport,
	type Wiring,
} from './handlers.ts';

/**
 * 未配置 env.ADMIN_TOKEN 时的本 isolate 回退令牌。
 *
 * Workers 模块作用域在同一 isolate 内跨请求存活，故只需生成一次；生产应经
 * `wrangler secret put ADMIN_TOKEN` 注入（不进源码/日志），此回退仅供本地 wrangler dev。
 * 横幅（令牌唯一允许出现的地方）在首次生成时打印一次到运行期日志。
 */
let fallbackToken: string | null = null;

function resolveToken(env: Env): string {
	if (typeof env.ADMIN_TOKEN === 'string' && env.ADMIN_TOKEN.length > 0) {
		return env.ADMIN_TOKEN;
	}
	if (fallbackToken === null) {
		fallbackToken = generateToken();
		// 令牌只在这里出现一次（本地 dev 无 secret 时）；不写文件、不进审计。
		console.warn(`[admin] 访问令牌（仅本次 isolate 有效，未配置 ADMIN_TOKEN）：${fallbackToken}`);
	}
	return fallbackToken;
}

/** 组装每请求的模块实例（无跨请求状态；存储皆在 KV/D1，故每请求新建零成本）。 */
function buildWiring(env: Env): Wiring {
	const token = resolveToken(env);
	const now = () => nowMs(env);
	const guard = new AuthGuard(env.SESSIONS, token, now);
	const limiter = new RateLimiterKV(env.SESSIONS, now);
	const security = new SecurityGate({
		kv: env.SESSIONS,
		now,
		allowedOrigins: allowedOriginsOf(env.ADMIN_ALLOWED_ORIGINS),
		rateLimiter: limiter,
	});
	const queue = new UploadQueue(env.DB, () => new Date(now()));
	const audit = new AuditLog(env.DB, () => new Date(now()));
	// M1b：真防线（Pyodide Worker，同进程 import scripts/publish/ 源码）
	const bridge = createDefenseBridge(
		createDefenseWorkerRunner(env.DEFENSE),
		createImageStripper(env.DEFENSE),
	);
	return { env, guard, security, queue, audit, bridge, token };
}

/** 鉴权失败统一出口：401 + 固定脱敏文案，locked 带 Retry-After，**绝不回显令牌**。 */
function rejectUnauthorized(
	reason: 'missing' | 'invalid' | 'locked',
	retryAfterMs: number,
): Response {
	if (reason === 'locked') {
		return sendError(401, apiError('E_AUTH', '尝试次数过多，登录已暂时锁定，请稍后再试。'), {
			'Retry-After': String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
		});
	}
	// 缺失与错误同一文案，不向调用方区分。
	return sendError(401, apiError('E_AUTH', '需要有效的访问令牌。'));
}

/**
 * 处理一个请求（Worker 的 fetch 核心）。导出供测试直接驱动。
 *
 * 判序即语义（见文件头）。任何未预期异常都归一为脱敏 500，绝不回显细节。
 */
export async function handleFetch(request: Request, env: Env, _ctx?: unknown): Promise<Response> {
	try {
		const wiring = buildWiring(env);
		const pathname = new URL(request.url).pathname;
		const method = request.method.toUpperCase();
		const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';

		// —— 登录握手（不过安全中间件：此时还没有 CSRF token 可带）——
		if (pathname === LOGIN_PATH) {
			if (method !== 'POST') {
				return errorResponse('E_AUTH', '登录握手只接受 POST。');
			}
			// login 级限流在前：计「所有到达的登录尝试」（含成功），与 AuthGuard 的
			// 「连续失败」叠加（见 Node 版 index.ts 同款判序说明）。
			const verdict = await wiring.security.limiter.hit('login', ip);
			if (!verdict.allowed) {
				return sendError(429, apiError('E_QUEUE_FULL', '请求过于频繁，请稍后再试。'), {
					'Retry-After': String(Math.max(1, Math.ceil(verdict.retryAfterMs / 1000))),
				});
			}
			const auth = await wiring.guard.verifyHeader(
				request.headers.get('authorization') ?? undefined,
			);
			if (!auth.ok) {
				return rejectUnauthorized(auth.reason, auth.retryAfterMs);
			}
			const csrf = await wiring.security.issueCsrf();
			return json({ ok: true, csrfToken: csrf.token });
		}

		// —— 其余 API：先令牌鉴权，再过安全闸（同源 → CSRF → 限流），再路由 ——
		if (pathname.startsWith('/api/')) {
			const auth = await wiring.guard.verifyHeader(
				request.headers.get('authorization') ?? undefined,
			);
			if (!auth.ok) {
				return rejectUnauthorized(auth.reason, auth.retryAfterMs);
			}
			const gate = await guardApi(request, pathname, wiring.security);
			if (gate !== null) {
				return gate;
			}
			if (!isRegisteredApiPath(pathname)) {
				return errorResponse('E_STATE', '未知的 API 路径。');
			}
			const expected = methodOfRegisteredRoute(pathname);
			if (expected !== null && expected !== method) {
				return errorResponse('E_STATE', `该路径只接受 ${expected}。`);
			}
			return dispatchApi(request, pathname, method, wiring);
		}

		// —— 非 API：admin SPA 静态托管（Workers Assets）——
		return serveAsset(request, env);
	} catch (error) {
		// 兜底：任何未预期异常归一为脱敏 500，**响应**绝不回显细节（可能含路径）；
		// 服务端 console 留一份堆栈供运维排查（本地工具的日志即审计补充）。
		console.error('[admin] 未预期异常:', error instanceof Error ? error.stack : String(error));
		return sendError(500, apiError('E_STATE', '服务内部错误。'));
	}
}

/** 路由分发（已过鉴权 + 安全闸 + 已登记 + 方法匹配）。 */
function dispatchApi(
	request: Request,
	pathname: string,
	method: string,
	wiring: Wiring,
): Promise<Response> | Response {
	if (pathname === API_ROUTES.queue && method === 'GET') {
		return handleQueueSnapshot(wiring);
	}
	if (pathname === API_ROUTES.vaultCandidates && method === 'GET') {
		return handleVaultCandidates(wiring);
	}
	if (pathname === API_ROUTES.vaultImport && method === 'POST') {
		return handleVaultImport(request, wiring);
	}
	// —— M1b：内容管理（已发布列表 + 远程编辑 + 导入禁用）——
	if (pathname === API_ROUTES.contentList && method === 'GET') {
		return handleContentList(wiring);
	}
	if (pathname === API_ROUTES.contentUpdate && method === 'POST') {
		return handleContentUpdate(request, wiring);
	}
	if (pathname === API_ROUTES.contentImport && method === 'POST') {
		return handleContentImport();
	}
	if (pathname === API_ROUTES.upload && method === 'POST') {
		return handleUpload(request, wiring);
	}
	if (pathname === API_ROUTES.publish && method === 'POST') {
		return handlePublish(request, wiring);
	}
	if (pathname === API_ROUTES.editorSave && method === 'POST') {
		return handleEditorSaveRoute(request);
	}
	if (pathname === API_ROUTES.preview && method === 'POST') {
		return handlePreview(request);
	}
	const itemAction = matchQueueItemAction(pathname);
	if (itemAction !== null && method === 'POST') {
		return itemAction.action === 'retry'
			? handleRetry(wiring, itemAction.id)
			: handleCancel(wiring, itemAction.id);
	}
	// 已登记、鉴权通过，但未接线（理论上不出现）——回落「未实现」。
	return sendError(501, apiError('E_STATE', '该接口尚未实现。'));
}

/**
 * 服务一个非 API 请求（admin SPA）。经 Workers Assets 绑定取静态文件。
 *
 * **M1a 限制**：admin SPA 是零构建 TS（`<script type="module" src="./src/main.ts">`），
 * 浏览器不认 TS，且 `/shared/*` 在 assets 目录之外——Assets 既不转译 TS 也不越出自身
 * 目录。故 M1a 的 SPA 托管是**结构性就位**（assets 绑定 + 回退），完整可点界面需一次
 * SPA 构建（把 TS 打包、shared 拷进 assets 目录），列为后续项。API 侧不受影响。
 */
async function serveAsset(request: Request, env: Env): Promise<Response> {
	try {
		const response = await env.ASSETS.fetch(request);
		if (response.ok) {
			return response;
		}
	} catch {
		// 落到下面的 404
	}
	return sendError(404, apiError('E_STATE', '未找到该资源。'));
}

/** Cloudflare Worker 默认导出（fetch 形态）。 */
export default {
	fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		return handleFetch(request, env, ctx);
	},
};
