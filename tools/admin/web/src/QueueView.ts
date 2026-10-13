// 队列页占位视图：A04 只交付骨架，上传队列 UI 由 A10 落地。
// 之所以现在就留一个受保护路由，是为了让「守卫跳转」有真实目标可测——
// 否则未登录跳登录、登录后无处可去，验收只能看半成品。

import { el } from './dom';
import { logout } from './auth-client';
import { navigate, LOGIN_ROUTE } from './router';
import type { RouteContext } from './view';

export function renderQueue(root: HTMLElement, _context: RouteContext): void {
	function onLogout(): void {
		logout();
		navigate(LOGIN_ROUTE);
	}

	const logoutButton = el('button', {
		class: 'admin-button',
		attrs: { type: 'button' },
		text: '退出登录',
	});
	logoutButton.addEventListener('click', onLogout);

	root.replaceChildren(
		el('section', { class: 'admin-card' }, [
			el('h1', { class: 'admin-card__title', text: '上传队列' }),
			el('p', {
				class: 'admin-card__lede',
				text: '骨架阶段：登录守卫已验证通过。上传队列与进度反馈由 A10 交付。',
			}),
			logoutButton,
		]),
	);
}
