// 视图契约：路由与视图之间只靠这两个类型通信，双方不互相 import 值。
// 这样 router.ts 不需要认识任何具体视图，视图也不需要 import 路由实现。

/** 路由上下文：守卫判定的结果，交给视图使用。 */
export interface RouteContext {
	/**
	 * 登录成功后要跳转的目标（不含 #）。
	 * 登录路由由 router 保证非空（取 next 参数，缺省 DEFAULT_AUTHED_PATH）；
	 * 其余视图用不到，为 null。
	 */
	readonly next: string | null;
}

/** 视图渲染函数：把整个视图挂到 root 下（路由不假设视图内部结构）。 */
export type ViewRenderer = (root: HTMLElement, context: RouteContext) => void;

/** 已登录时的默认落地路由（A10 的上传队列页）。 */
export const DEFAULT_AUTHED_PATH = '/queue';
