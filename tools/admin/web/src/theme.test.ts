/**
 * theme.ts 单测（T1 / 需求 R1+R2）。
 *
 * 覆盖两件事：
 *   1. 三态轮转、持久化读写、system 态移除 data-theme——纯函数全部用假
 *      DOM/假存储驱动，Node 里不需要真浏览器。
 *   2. **令牌对齐（防漂移）**：解析 src/styles/global.css 与
 *      tools/admin/web/admin.css 的 :root 块与两处深色块，断言
 *      「admin ⊇ 站点且同名同值」。
 *
 * 为什么第 2 件事必须落在单测里：admin.css 顶部的令牌是**人工镜像**，
 * 注释承诺「站点改了 admin 跟着改」——承诺没有约束力。有了这个断言，
 * 今后站点动任何一个令牌，测试立刻红，逼 admin 同步，而不是靠自觉。
 * 需求文档 R2 的「防漂移机制」指的就是它。
 *
 * 解析用正则/括号扫描，不引依赖（N4：零新 npm 依赖）。
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import {
	applyMode,
	currentMode,
	modeLabel,
	nextMode,
	nextModeLabel,
	readStoredMode,
	THEME_STORAGE_KEY,
	type ThemeMode,
	type ThemeRootLike,
	type ThemeStorageLike,
} from './theme.ts';

// ============================================================================
// 假实现（DOM 与存储的窄接口）
// ============================================================================

/** 内存版存储假实现；failWrites 模拟隐私模式下写入抛异常。 */
function fakeStorage(failWrites = false): ThemeStorageLike & { readonly map: Map<string, string> } {
	const map = new Map<string, string>();
	const guard = (): void => {
		if (failWrites) {
			throw new Error('存储被禁用');
		}
	};
	return {
		map,
		getItem: (key) => map.get(key) ?? null,
		setItem: (key, value) => {
			guard();
			map.set(key, value);
		},
		removeItem: (key) => {
			guard();
			map.delete(key);
		},
	};
}

/** documentElement 假实现：只存属性表。 */
function fakeRoot(): ThemeRootLike & { readonly attrs: Map<string, string> } {
	const attrs = new Map<string, string>();
	return {
		attrs,
		getAttribute: (name) => attrs.get(name) ?? null,
		setAttribute: (name, value) => {
			attrs.set(name, value);
		},
		removeAttribute: (name) => {
			attrs.delete(name);
		},
	};
}

// ============================================================================
// 纯函数：三态轮转
// ============================================================================

describe('nextMode：三态轮转', () => {
	it('system → light → dark → system 循环，无死胡同', () => {
		assert.equal(nextMode('system'), 'light');
		assert.equal(nextMode('light'), 'dark');
		assert.equal(nextMode('dark'), 'system');
	});

	it('三个态各出现一次（轮转表不漏不重）', () => {
		const seen: ThemeMode[] = [];
		let mode: ThemeMode = 'system';
		for (let i = 0; i < 3; i += 1) {
			mode = nextMode(mode);
			seen.push(mode);
		}
		assert.deepEqual([...seen].sort(), ['dark', 'light', 'system']);
	});
});

describe('readStoredMode：持久化读取', () => {
	it('light / dark 原样读回', () => {
		const light = fakeStorage();
		light.map.set(THEME_STORAGE_KEY, 'light');
		assert.equal(readStoredMode(light), 'light');
		const dark = fakeStorage();
		dark.map.set(THEME_STORAGE_KEY, 'dark');
		assert.equal(readStoredMode(dark), 'dark');
	});

	it('缺失、空串、未知值、大小写变体一律回落 system（不猜）', () => {
		assert.equal(readStoredMode(fakeStorage()), 'system');
		for (const raw of ['', 'DARK', 'dark ', 'null', '"dark"', '0']) {
			const storage = fakeStorage();
			storage.map.set(THEME_STORAGE_KEY, raw);
			assert.equal(
				readStoredMode(storage),
				'system',
				`存储值 ${JSON.stringify(raw)} 应回落 system`,
			);
		}
	});

	it('存储不可用（null）时回落 system', () => {
		assert.equal(readStoredMode(null), 'system');
	});
});

describe('applyMode：写 DOM 与持久化', () => {
	it('light / dark 写入 data-theme 并记住选择', () => {
		for (const mode of ['light', 'dark'] as const) {
			const root = fakeRoot();
			const storage = fakeStorage();
			applyMode({ root, storage }, mode);
			assert.equal(root.attrs.get('data-theme'), mode);
			assert.equal(storage.map.get(THEME_STORAGE_KEY), mode);
		}
	});

	it('system 态移除 data-theme 属性并清掉存储', () => {
		const root = fakeRoot();
		const storage = fakeStorage();
		storage.map.set(THEME_STORAGE_KEY, 'dark');
		applyMode({ root, storage }, 'system');
		// 移除属性才等于「跟随系统」：写 data-theme="system" 浏览器不认识。
		assert.equal(root.attrs.has('data-theme'), false);
		assert.equal(storage.map.has(THEME_STORAGE_KEY), false);
	});

	it('清除存储后回到跟系统（验收口径：不残留手动态）', () => {
		const root = fakeRoot();
		const storage = fakeStorage();
		applyMode({ root, storage }, 'dark');
		applyMode({ root, storage }, 'system');
		assert.equal(currentMode(root, storage), 'system');
	});

	it('存储写入抛异常时不阻断切换（DOM 仍然生效）', () => {
		const root = fakeRoot();
		const storage = fakeStorage(true);
		applyMode({ root, storage }, 'dark');
		assert.equal(root.attrs.get('data-theme'), 'dark');
		// 移除路径同样不能抛：隐私模式下点回 system 也要能生效。
		applyMode({ root, storage }, 'system');
		assert.equal(root.attrs.has('data-theme'), false);
	});

	it('存储为 null（完全不可用）时只丢持久化，不抛异常', () => {
		const root = fakeRoot();
		applyMode({ root, storage: null }, 'light');
		assert.equal(root.attrs.get('data-theme'), 'light');
	});
});

describe('currentMode：当前态读取', () => {
	it('DOM 显式值优先', () => {
		const root = fakeRoot();
		root.attrs.set('data-theme', 'dark');
		const storage = fakeStorage();
		storage.map.set(THEME_STORAGE_KEY, 'light');
		assert.equal(currentMode(root, storage), 'dark');
	});

	it('无 DOM 值时读存储（挂载前记住的选择仍算当前态）', () => {
		const root = fakeRoot();
		const storage = fakeStorage();
		storage.map.set(THEME_STORAGE_KEY, 'dark');
		assert.equal(currentMode(root, storage), 'dark');
	});

	it('DOM 与存储都没有 → system', () => {
		assert.equal(currentMode(fakeRoot(), fakeStorage()), 'system');
		assert.equal(currentMode(fakeRoot(), null), 'system');
	});

	it('DOM 上是未知属性值时按 system 处理', () => {
		const root = fakeRoot();
		root.attrs.set('data-theme', 'sepia');
		assert.equal(currentMode(root, fakeStorage()), 'system');
	});
});

describe('按钮文案：指向点击后会切到的模式', () => {
	it('三态各给出下一个模式的文案（站点同取向）', () => {
		assert.equal(nextModeLabel('system'), '亮色');
		assert.equal(nextModeLabel('light'), '深色');
		assert.equal(nextModeLabel('dark'), '跟随系统');
	});

	it('modeLabel 给当前态文案，与 nextModeLabel 互补', () => {
		assert.equal(modeLabel('system'), '跟随系统');
		assert.equal(modeLabel('light'), '亮色');
		assert.equal(modeLabel('dark'), '深色');
	});
});

// ============================================================================
// 令牌对齐（防漂移）：admin.css 必须镜像 src/styles/global.css
// ============================================================================

/** 站点样式：令牌的读取源（唯一真相源，本任务不许改它）。 */
const SITE_CSS = readFileSync(
	new URL('../../../../src/styles/global.css', import.meta.url),
	'utf8',
);

/** admin 样式：要对齐的对象。 */
const ADMIN_CSS = readFileSync(new URL('../admin.css', import.meta.url), 'utf8');

/**
 * 已知的、**有意的**同名不同值，每项必须写明理由与回收卡片。
 *
 * 目前只有 --layout-max：admin 是 30rem 窄列，站点是 48rem。收窄是 E4 记的
 * 「桌面全宽带浪费」，属 R3/T2「布局响应式放宽」的改造对象；本卡明确不做
 * 布局宽度调整，故留到 T2 对齐。测试下方还有一条用例盯着这张表——
 * 改完 CSS 忘了删表项会红，表项不会悄悄变成永久豁免。
 */
const INTENTIONAL_DIVERGENCE: Readonly<Record<string, string>> = {
	'--layout-max': 'R3/T2 布局响应式放宽（需求文档 E4），本卡不做布局宽度调整',
};

/** 一个 CSS 规则块：选择器 + 所属 @media 条件 + 自定义属性声明。 */
interface CssBlock {
	readonly prelude: string;
	readonly media: string | null;
	readonly declarations: ReadonlyMap<string, string>;
}

/** 归一化选择器：折叠空白 + 统一引号，避免纯排版差异让断言误判。 */
function normalizePrelude(prelude: string): string {
	return prelude.replace(/\s+/g, ' ').replace(/"/g, "'").trim();
}

/** 归一化值：跨行/多空格折叠成单空格（两文件的换行位置未必一致）。 */
function normalizeValue(value: string): string {
	return value.replace(/\s+/g, ' ').trim();
}

/** 把一条 `--name: value` 写进声明表；非自定义属性直接忽略。 */
function addDeclaration(target: Map<string, string>, raw: string): void {
	const text = raw.trim();
	const colon = text.indexOf(':');
	if (colon <= 0) {
		return;
	}
	const name = text.slice(0, colon).trim();
	if (!name.startsWith('--')) {
		return;
	}
	target.set(name, normalizeValue(text.slice(colon + 1)));
}

/**
 * 解析 CSS 里的规则块（括号扫描，不引依赖）。
 *
 * 只收「带自定义属性声明的块」，并记录它所属的 @media 条件——两处深色源
 * （:root[data-theme='dark'] 与 prefers-color-scheme 里的 :root:not(...)）
 * 正是靠 media 字段区分的。注释先整段剥掉：global.css 的注释里提到了令牌名，
 * 不剥会把注释文字当成声明。
 */
function parseCssBlocks(css: string): readonly CssBlock[] {
	const source = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
	const blocks: CssBlock[] = [];
	const stack: { prelude: string; media: string | null; declarations: Map<string, string> }[] = [];
	let buffer = '';

	for (let index = 0; index < source.length; index += 1) {
		const char = source[index];
		if (char === '{') {
			const prelude = normalizePrelude(buffer);
			buffer = '';
			const parent = stack.length > 0 ? stack[stack.length - 1] : undefined;
			// @media 的媒体条件记在它的子块上；其余块原样继承父级的条件。
			const media =
				parent === undefined
					? null
					: parent.prelude.startsWith('@media')
						? parent.prelude
						: parent.media;
			stack.push({ prelude, media, declarations: new Map() });
			continue;
		}
		if (char === '}') {
			const frame = stack.pop();
			if (frame !== undefined && frame.declarations.size > 0) {
				blocks.push({
					prelude: frame.prelude,
					media: frame.media,
					declarations: frame.declarations,
				});
			}
			buffer = '';
			continue;
		}
		if (char === ';') {
			// 分号只归当前栈顶块；栈为空时是 @import 之类的 at 语句，忽略。
			const frame = stack.length > 0 ? stack[stack.length - 1] : undefined;
			if (frame !== undefined) {
				addDeclaration(frame.declarations, buffer);
			}
			buffer = '';
			continue;
		}
		buffer += char;
	}
	return blocks;
}

/** 取顶层 :root 令牌块。断点里的 :root（带 @media）是响应式覆盖，不参与对齐。 */
function rootBlock(blocks: readonly CssBlock[], label: string): CssBlock {
	const found = blocks.find((block) => block.prelude === ':root' && block.media === null);
	assert.ok(found !== undefined, `${label} 必须有顶层 :root 令牌块`);
	return found;
}

/** 取手动深色块 :root[data-theme='dark']。 */
function darkBlock(blocks: readonly CssBlock[], label: string): CssBlock {
	const found = blocks.find((block) => block.prelude === ":root[data-theme='dark']");
	assert.ok(found !== undefined, `${label} 必须有 :root[data-theme='dark'] 深色块`);
	return found;
}

/** 取跟随系统的深色块：@media (prefers-color-scheme: dark) 里的 :root:not([data-theme='light'])。 */
function systemDarkBlock(blocks: readonly CssBlock[], label: string): CssBlock {
	const found = blocks.find(
		(block) =>
			block.prelude === ":root:not([data-theme='light'])" &&
			block.media !== null &&
			block.media.includes('prefers-color-scheme: dark'),
	);
	assert.ok(found !== undefined, `${label} 必须有 prefers-color-scheme: dark 里的深色块`);
	return found;
}

/**
 * 断言 admin 的令牌集合覆盖站点，且同名同值。
 *
 * 方向是「admin ⊇ 站点」而非「两边完全相同」：admin 有自己的
 * --color-danger* / --color-on-accent（站点没有），那是 admin 特有的语义令牌，
 * 不影响视觉同源；反过来站点有而 admin 没有，就是漂移，必须补。
 */
function assertAligned(
	label: string,
	site: ReadonlyMap<string, string>,
	admin: ReadonlyMap<string, string>,
): void {
	const missing: string[] = [];
	const drifted: string[] = [];
	for (const [name, value] of site) {
		const mirrored = admin.get(name);
		if (mirrored === undefined) {
			missing.push(name);
			continue;
		}
		if (mirrored !== value && INTENTIONAL_DIVERGENCE[name] === undefined) {
			drifted.push(`${name}：站点 ${value} / admin ${mirrored}`);
		}
	}
	assert.deepEqual(missing, [], `${label}：admin 缺这些令牌（以站点值为准补齐）`);
	assert.deepEqual(drifted, [], `${label}：同名不同值（对齐，或登记进 INTENTIONAL_DIVERGENCE）`);
}

describe('令牌对齐：:root 亮色令牌 admin ⊇ 站点', () => {
	it('站点 :root 的每个令牌 admin 都有且同值', () => {
		const site = rootBlock(parseCssBlocks(SITE_CSS), 'src/styles/global.css');
		const admin = rootBlock(parseCssBlocks(ADMIN_CSS), 'tools/admin/web/admin.css');
		assertAligned(':root', site.declarations, admin.declarations);
	});

	it('卡片体系令牌逐个到位（E3 记的那批）', () => {
		const admin = rootBlock(parseCssBlocks(ADMIN_CSS), 'tools/admin/web/admin.css').declarations;
		for (const name of [
			'--card-bg',
			'--card-radius',
			'--card-pad',
			'--card-gap-inner',
			'--card-title-size',
			'--card-shadow',
			'--card-shadow-hover',
			'--card-thumb-ratio',
		]) {
			assert.ok(admin.has(name), `admin :root 缺 ${name}`);
		}
	});
});

describe('令牌对齐：两处深色块 admin ⊇ 站点', () => {
	it(":root[data-theme='dark']（手动深色）", () => {
		const site = darkBlock(parseCssBlocks(SITE_CSS), 'src/styles/global.css');
		const admin = darkBlock(parseCssBlocks(ADMIN_CSS), 'tools/admin/web/admin.css');
		assertAligned(":root[data-theme='dark']", site.declarations, admin.declarations);
	});

	it('@media (prefers-color-scheme: dark) 里的跟随系统深色', () => {
		const site = systemDarkBlock(parseCssBlocks(SITE_CSS), 'src/styles/global.css');
		const admin = systemDarkBlock(parseCssBlocks(ADMIN_CSS), 'tools/admin/web/admin.css');
		assertAligned('prefers-color-scheme: dark', site.declarations, admin.declarations);
	});

	it('两处深色在各自文件内同值（手动深色与跟随系统不互相漂移）', () => {
		for (const [label, css] of [
			['站点', SITE_CSS],
			['admin', ADMIN_CSS],
		] as const) {
			const blocks = parseCssBlocks(css);
			const manual = darkBlock(blocks, label);
			const system = systemDarkBlock(blocks, label);
			for (const [name, value] of manual.declarations) {
				const mirrored = system.declarations.get(name);
				if (mirrored === undefined) {
					continue;
				}
				assert.equal(mirrored, value, `${label} 的 ${name} 在两处深色块不同值`);
			}
		}
	});
});

describe('令牌对齐：有意的偏差表必须与现实一致', () => {
	it('表里每项都真的在两边不同（改完 CSS 忘了删表项会红）', () => {
		const site = rootBlock(parseCssBlocks(SITE_CSS), 'src/styles/global.css').declarations;
		const admin = rootBlock(parseCssBlocks(ADMIN_CSS), 'tools/admin/web/admin.css').declarations;
		const stale: string[] = [];
		for (const [name, reason] of Object.entries(INTENTIONAL_DIVERGENCE)) {
			if (!site.has(name)) {
				stale.push(`${name} 已不在站点 :root（${reason}）`);
				continue;
			}
			if (!admin.has(name)) {
				stale.push(`${name} 不在 admin :root（${reason}）`);
				continue;
			}
			if (site.get(name) === admin.get(name)) {
				stale.push(`${name} 两边已同值，表项已过期（${reason}）`);
			}
		}
		assert.deepEqual(stale, []);
	});
});

describe('CSS 解析器自身可信', () => {
	it('注释里出现的令牌名不会被当成声明', () => {
		const blocks = parseCssBlocks(':root { /* --fake-token: 1px; */ --real: 2px; }');
		assert.deepEqual([...(blocks[0]?.declarations.keys() ?? [])], ['--real']);
	});

	it('跨行值与多空格被归一化', () => {
		const blocks = parseCssBlocks(':root {\n\t--font: a,\n\t\tb, c;\n}');
		assert.equal(blocks[0]?.declarations.get('--font'), 'a, b, c');
	});

	it('媒体条件记到子块上，顶层块 media 为 null', () => {
		const blocks = parseCssBlocks(
			"@media (prefers-color-scheme: dark) { :root:not([data-theme='light']) { --x: 1px; } }",
		);
		assert.equal(blocks[0]?.media, '@media (prefers-color-scheme: dark)');
		assert.equal(blocks[0]?.prelude, ":root:not([data-theme='light'])");
	});
});
