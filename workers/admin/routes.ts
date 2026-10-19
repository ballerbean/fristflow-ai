/**
 * Workers 侧路由判定（M1a）——tools/admin/server/index.ts 的同名判据搬移。
 *
 * isRegisteredApiPath / methodOfRegisteredRoute / matchQueueItemAction 与
 * API_ROUTE_TABLE 判定**逐字一致**：已登记路由（含两条带参路由）才进业务层，
 * 未知路径 404、方法不符 405。路由契约来自 shared/protocol.ts（不动）。
 */

import {
	API_ROUTES,
	API_ROUTE_TABLE,
	type ApiRouteDefinition,
} from '../../tools/admin/shared/protocol.ts';

/** 登录握手路径。 */
export const LOGIN_PATH = '/api/login';

/** 判定路径是否为已登记的 API 路由（含两条带参路由）。 */
export function isRegisteredApiPath(pathname: string): boolean {
	if (API_ROUTE_TABLE.some((route) => route.path === pathname)) return true;
	return /^\/api\/queue\/[^/]+\/(retry|cancel)$/.test(pathname);
}

/** 已知路由要求的方法；未知路径返回 null。 */
export function methodOfRegisteredRoute(pathname: string): 'GET' | 'POST' | null {
	const exact = API_ROUTE_TABLE.find((route) => route.path === pathname);
	if (exact !== undefined) return exact.method;
	if (/^\/api\/queue\/[^/]+\/(retry|cancel)$/.test(pathname)) return 'POST';
	return null;
}

/** 解析 `/api/queue/:id/(retry|cancel)`；不匹配返回 null。id 已解码。 */
export function matchQueueItemAction(
	pathname: string,
): { id: string; action: 'retry' | 'cancel' } | null {
	const match = /^\/api\/queue\/([^/]+)\/(retry|cancel)$/.exec(pathname);
	if (match === null) return null;
	const rawId = match[1];
	const action = match[2];
	if (rawId === undefined || (action !== 'retry' && action !== 'cancel')) return null;
	try {
		return { id: decodeURIComponent(rawId), action };
	} catch {
		return null;
	}
}

/** 该路径对应的路由定义（用于限流分级）；未知路径返回 undefined。 */
export function routeOf(pathname: string): ApiRouteDefinition | undefined {
	return API_ROUTE_TABLE.find((route) => route.path === pathname);
}

export { API_ROUTES };
