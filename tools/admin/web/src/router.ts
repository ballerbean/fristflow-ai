// 极简 hash 路由 + 路由守卫（A04 交付物 1、3）。
//
// 设计取舍：admin 是本地单页工具，用 hash 路由而不是 History API——
// 无需服务端 rewrite 配合，`file://` 或任意静态服务器都能直接跑起来。
//
// 守卫硬约束（A04）：未带 token 访问受保护路由 → **立即跳登录页，不得渲染半页**。
// 实现方式：render() 在构建视图树**之前**先判定，命中守卫就直接导航，
// root 容器连一个节点都不挂——从根上杜绝「半页渲染」。
//
// 跳转出口：视图需要跳转时调本模块导出的 navigate()（而非自己写 location.hash），
// 使 hash 赋值格式只有一处实现。为此本模块持有一个「当前路由」单例，
// 由 createRouter 在实例化时登记——这样视图只依赖 router，不依赖入口 main.ts，
// 避免 视图→main→视图 的循环 import。

import { hasToken } from './token-store';
import { DEFAULT_AUTHED_PATH, type RouteContext, type ViewRenderer } from './view';

/** 路由路径（hash 去掉 # 后的部分）。 */
export type RoutePath = string;

export interface RouteDef {
	/** hash 路径，如 '/login'；'/' 视为 '/login'。 */
	readonly path: RoutePath;
	/** 是否需要已登录；未登录访问会被重定向到登录页。 */
	readonly authed: boolean;
	readonly render: ViewRenderer;
}

/** 登录路由路径常量（供跳转复用，避免各处散落字面量）。 */
export const LOGIN_ROUTE = '/login';

/** 登录成功/守卫跳转后可去的受保护路由（A10 交付后接入）。 */
export const QUEUE_ROUTE = '/queue';

/** frontmatter 编辑器路由（A11 交付）。 */
export const EDITOR_ROUTE = '/editor';

/** 知识库导入路由（B2 交付）。 */
export const VAULT_ROUTE = '/vault';

function normalizeHash(): string {
	const raw = window.location.hash.replace(/^#/, '');
	if (raw.length === 0) {
		return LOGIN_ROUTE;
	}
	// 去掉 query 再判前缀：'login?next=…' 也要能归一到 '/login'。
	const pathOnly = raw.split('?')[0] ?? raw;
	return pathOnly.startsWith('/') ? pathOnly : `/${pathOnly}`;
}

/** 从任意 hash 中解析 next 参数，只接受站内相对路径，防开放式重定向。 */
function sanitizeNext(hash: string): string {
	const queryIndex = hash.indexOf('?');
	if (queryIndex === -1) {
		return DEFAULT_AUTHED_PATH;
	}
	const params = new URLSearchParams(hash.slice(queryIndex + 1));
	const next = params.get('next');
	if (next === null || !next.startsWith('/') || next.startsWith('//')) {
		// 非站内路径（协议相对、外部 URL、空值）一律回落到默认落地页。
		return DEFAULT_AUTHED_PATH;
	}
	return next;
}

export interface Router {
	/** 启动：注册监听并立即渲染一次。 */
	start(): void;
	/** 停止监听（测试/热替换用）。 */
	stop(): void;
	/** 手动导航到某个 hash 路径。 */
	navigate(path: RoutePath): void;
	/** 当前路由路径。 */
	current(): RoutePath;
}

export function createRouter(root: HTMLElement, routes: readonly RouteDef[]): Router {
	const byPath = new Map<string, RouteDef>(routes.map((r) => [r.path, r]));
	let listening = false;

	function onHashChange(): void {
		render();
	}

	/** 构造给视图的上下文：登录视图拿 next，其余视图拿 null。 */
	function contextFor(path: RoutePath): RouteContext {
		if (path === LOGIN_ROUTE) {
			return { next: sanitizeNext(normalizeHash()) };
		}
		return { next: null };
	}

	function render(): void {
		const path = normalizeHash();
		const route = byPath.get(path) ?? byPath.get(LOGIN_ROUTE);
		if (route === undefined) {
			return;
		}

		// 已登录访问登录页 → 送去默认落地页，避免重复登录。
		if (path === LOGIN_ROUTE && hasToken()) {
			window.location.hash = `#${DEFAULT_AUTHED_PATH}`;
			return;
		}

		// 守卫：受保护路由无 token → 直接跳登录，root 保持空。
		if (route.authed && !hasToken()) {
			window.location.hash = `#${LOGIN_ROUTE}?next=${encodeURIComponent(path)}`;
			return;
		}

		// 恶意 next 防御：攻击者在地址栏手写 ?next=<外链> 时，路由本身不跳转，
		// 但渲染出来的登录视图会带着这个 next，登录成功后跳去外站。
		// 因此在渲染前净化 hash——把非站内 next 从地址栏抹掉，视图自然拿到
		// DEFAULT_AUTHED_PATH。这比只在视图里判 next 更彻底：地址栏不留外链。
		if (path === LOGIN_ROUTE) {
			const rawHash = window.location.hash.replace(/^#/, '');
			const queryIndex = rawHash.indexOf('?');
			const rawNext =
				queryIndex === -1 ? null : new URLSearchParams(rawHash.slice(queryIndex + 1)).get('next');
			if (rawNext !== null && rawNext !== sanitizeNext(rawHash)) {
				window.location.hash = `#${LOGIN_ROUTE}?next=${encodeURIComponent(sanitizeNext(rawHash))}`;
				return;
			}
		}

		root.replaceChildren();
		route.render(root, contextFor(path));
	}

	const router: Router = {
		start(): void {
			if (!listening) {
				window.addEventListener('hashchange', onHashChange);
				listening = true;
			}
			render();
		},
		stop(): void {
			if (listening) {
				window.removeEventListener('hashchange', onHashChange);
				listening = false;
			}
		},
		navigate(path: RoutePath): void {
			window.location.hash = `#${path}`;
		},
		current(): RoutePath {
			return normalizeHash();
		},
	};

	// 登记为当前路由，使 navigate() 在视图里可用（见文件头说明）。
	activeRouter = router;
	return router;
}

/**
 * 跳转到指定 hash 路径（供视图调用）。
 * 未初始化（无路由实例）时为 no-op：入口未启动前没有可跳转的上下文。
 */
export function navigate(path: RoutePath): void {
	activeRouter?.navigate(path);
}

/** 当前路由单例；仅在 createRouter 成功后非空。 */
let activeRouter: Router | null = null;
