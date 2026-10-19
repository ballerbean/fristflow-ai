// admin 前端入口（A04 交付物 1）。
//
// 组装顺序：挂载点 → 路由表 → 启动。路由表在 web 层内闭环，
// 不 import src/ 任何业务组件（A04 硬约束；ContentCard 的预览复用属 A11）。
//
// 视图的跳转走 router.navigate() 出口（见 router.ts 单例说明），
// 入口不导出跳转函数，避免「视图→main→视图」的循环依赖。
//
// 生产构建零引用：astro.config.mjs 与 src/pages/ 均不含本目录，
// 验收方式见 .kanban/A04.md 的验收命令。

import {
	createRouter,
	EDITOR_ROUTE,
	LOGIN_ROUTE,
	QUEUE_ROUTE,
	VAULT_ROUTE,
	type Router,
} from './router';
import { renderLogin } from './LoginView';
import { renderQueue } from './QueueView';
import { renderEditor } from './EditorView';
import { renderVault } from './VaultView';

const root = document.getElementById('app');
if (root === null) {
	throw new Error('admin 前端缺少挂载点 #app');
}

const router: Router = createRouter(root, [
	{ path: LOGIN_ROUTE, authed: false, render: renderLogin },
	{ path: QUEUE_ROUTE, authed: true, render: renderQueue },
	{ path: EDITOR_ROUTE, authed: true, render: renderEditor },
	// B2：从知识库导入（候选列表 + 勾选入队）。
	{ path: VAULT_ROUTE, authed: true, render: renderVault },
]);

router.start();

// 供调试与后续 E2E（A13）检查当前路由；不暴露令牌，只暴露路径。
declare global {
	interface Window {
		__adminRouter?: { current: () => string; navigate: (path: string) => void };
	}
}

window.__adminRouter = {
	current: () => router.current(),
	navigate: (path: string) => router.navigate(path),
};
