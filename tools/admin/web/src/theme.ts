// 主题三态切换（需求 R1）：亮 / 暗 / 跟随系统。
//
// 行为基准是站点 src/components/ThemeToggle.astro，逐条对齐的点：
//   - 三态语义：无 data-theme → 跟随系统；data-theme="light"/"dark" → 手动固定。
//     本站多出的 system 态正是「不写属性」，与站点「无 data-theme 即跟随系统」同源。
//   - 写入方式：documentElement 的 data-theme 属性，不刷新页面、不动视图状态。
//   - 存储键与策略：localStorage 的 'theme' 键，与站点用同一个键、同一种存储。
//     同源（:4321/admin/ 与 :4321/）下两边因此共享同一份偏好——站点切了深色，
//     admin 打开即是深色，这正是 R1 要的「不像另一个产品」。
//     注：token-store 禁 localStorage 是针对**令牌**（秘密，关页即焚），
//     主题偏好不是秘密，按站点策略走 localStorage。
//   - 按钮可访问名称指向「点击后会切到的模式」（站点同取向），避免歧义。
//
// 分层：上半是纯函数（DOM/存储都从参数注入，node:test 里用假实现驱动），
// 下半是薄挂载 mountThemeToggle（从全局对象取真实的 document/localStorage）。

import { el } from './dom.ts';

/** 主题三态。system = 不写 data-theme，跟随系统偏好。 */
export type ThemeMode = 'light' | 'dark' | 'system';

/** localStorage 键名。与站点 ThemeToggle 同一个键（见文件头说明）。 */
export const THEME_STORAGE_KEY = 'theme';

/** data-theme 属性名（站点与本模块唯一的状态载体）。 */
const THEME_ATTRIBUTE = 'data-theme';

/**
 * 轮转表：system → light → dark → system。
 * 站点只有两态（首次点击把「当前生效主题」固化成显式选择）；三态是本模块的增量，
 * 初始态即 system——没选过就跟随系统，与站点「无 data-theme」的默认态一致。
 */
const NEXT_MODE: Readonly<Record<ThemeMode, ThemeMode>> = {
	system: 'light',
	light: 'dark',
	dark: 'system',
};

/** 按钮文案：显示「点击后会切到的模式」（站点同取向）。 */
const MODE_LABELS: Readonly<Record<ThemeMode, string>> = {
	system: '跟随系统',
	light: '亮色',
	dark: '深色',
};

/** documentElement 的窄接口：只用得到 data-theme 的读写。 */
export interface ThemeRootLike {
	getAttribute(name: string): string | null;
	setAttribute(name: string, value: string): void;
	removeAttribute(name: string): void;
}

/** localStorage 的窄接口；不可用时传 null（隐私模式/存储被禁用）。 */
export interface ThemeStorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

/** 纯函数的宿主：DOM + 存储。 */
export interface ThemeHost {
	readonly root: ThemeRootLike;
	readonly storage: ThemeStorageLike | null;
}

/** 轮转中的下一个态。 */
export function nextMode(mode: ThemeMode): ThemeMode {
	return NEXT_MODE[mode];
}

/** 当前态的按钮文案（如「跟随系统」）。 */
export function modeLabel(mode: ThemeMode): string {
	return MODE_LABELS[mode];
}

/** 点击后会切到的那个态的文案。 */
export function nextModeLabel(mode: ThemeMode): string {
	return MODE_LABELS[nextMode(mode)];
}

/**
 * 读存储里记住的选择。
 * 缺失/未知/损坏值一律回落 system（跟随系统）——不猜用户想要什么。
 */
export function readStoredMode(storage: ThemeStorageLike | null): ThemeMode {
	const raw = storage?.getItem(THEME_STORAGE_KEY) ?? null;
	if (raw === 'light' || raw === 'dark' || raw === 'system') {
		return raw;
	}
	return 'system';
}

/**
 * 读当前主题态。
 *
 * 优先级：DOM 上显式写的 data-theme（页面此刻的真实状态）→ 存储里记住的选择
 * → system。存储也参与判定是因为挂载时它还没写到 DOM：此时若只认 DOM，
 * 第一次点击会从 system 起算，把用户上次选的深色跳成亮色。
 */
export function currentMode(root: ThemeRootLike, storage: ThemeStorageLike | null): ThemeMode {
	const explicit = root.getAttribute(THEME_ATTRIBUTE);
	if (explicit === 'light' || explicit === 'dark' || explicit === 'system') {
		return explicit;
	}
	return readStoredMode(storage);
}

/**
 * 把一个态写到 DOM 并持久化。
 *
 * system 态**移除** data-theme 属性并清掉存储：移除属性才等于「跟随系统」
 * （写 data-theme="system" 浏览器不认识，两处深色规则都不匹配，只剩一个
 * 谁也不认的属性）；清存储是为了「清除存储后回跟系统」——留着旧值的话，
 * 下次加载又会回到手动态。
 *
 * 存储抛异常（隐私模式/存储被禁用）时只丢持久化，不丢本次生效：切换仍然立刻
 * 可见，只是刷新后回到跟随系统。与站点 ThemeToggle 的 try/catch 同取向。
 */
export function applyMode(host: ThemeHost, mode: ThemeMode): void {
	if (mode === 'system') {
		host.root.removeAttribute(THEME_ATTRIBUTE);
	} else {
		host.root.setAttribute(THEME_ATTRIBUTE, mode);
	}
	try {
		if (mode === 'system') {
			host.storage?.removeItem(THEME_STORAGE_KEY);
		} else {
			host.storage?.setItem(THEME_STORAGE_KEY, mode);
		}
	} catch {
		// 隐私模式/存储被禁用：仅本次会话生效，不阻断切换。
	}
}

/**
 * 在给定容器渲染主题切换按钮（薄挂载）。
 *
 * 插在容器**最前面**：三个受保护视图的头部容器都是纵向 flex，第一个子项落在
 * 右上角（.theme-toggle 自带 align-self: flex-end，见 admin.css），三页入口
 * 位置因此完全一致，也不必改动各视图既有的子项顺序。
 *
 * 挂载时先把持久化的态应用一次：否则「上次选了深色」要等用户点一下才生效，
 * 而 R1 要求刷新后保持选择。
 */
export function mountThemeToggle(container: HTMLElement): void {
	const host: ThemeHost = { root: document.documentElement, storage: readLocalStorage() };
	applyMode(host, currentMode(host.root, host.storage));

	const label = el('span', { attrs: { 'data-theme-toggle-label': '' } });
	const button = el(
		'button',
		{ class: 'theme-toggle', attrs: { type: 'button', 'data-theme-toggle': '' } },
		[label],
	);

	// 每次切换后重算文案：按钮说的是「下一个模式」，而下一个模式随当前态变。
	function syncLabel(): void {
		const mode = currentMode(host.root, host.storage);
		label.textContent = nextModeLabel(mode);
		button.setAttribute('aria-label', `切换到${nextModeLabel(mode)}`);
		button.title = `当前：${modeLabel(mode)}，点击切换到${nextModeLabel(mode)}`;
	}

	button.addEventListener('click', () => {
		// 从 DOM 反读当前态（而不是闭包里存一份）：DOM 是唯一真相源，
		// 与站点 currentTheme() 读 getAttribute 同取向。
		applyMode(host, nextMode(currentMode(host.root, host.storage)));
		syncLabel();
	});

	syncLabel();
	container.prepend(button);
}

/**
 * 取 localStorage；不可用时返回 null，由 applyMode 兜住写入失败。
 *
 * 先探一次读：有些环境给得出 storage 对象，但一读写就抛 SecurityError
 * （与 token-store 的探测同取向）。
 */
function readLocalStorage(): ThemeStorageLike | null {
	try {
		const storage = window.localStorage;
		storage.getItem(THEME_STORAGE_KEY);
		return storage;
	} catch {
		return null;
	}
}
