// R3 布局响应式 + 组件视觉对齐的浏览器侧实测（T2 验收证据）。
//
// 为什么单开一个脚本：e2e-360/e2e-queue/e2e-keyboard 盯的是「行为不回归」
// （守卫、快照、Tab、reduce），没有一个量过**布局尺寸**。R3 改的正是容器宽度
// 与组件视觉，缺了这把尺子，「放宽到 64rem」就只剩注释里的一句话。
//
// 实测四组（同一套静态服务器 + 桩 API，与 e2e-queue.mjs 同源）：
//   A. 1440×900 登录页：卡片容器收到 48rem 档，且卡片/按钮用的是卡片体系令牌
//      （背景 = --card-bg、圆角 = --card-radius、主按钮底色 = --color-accent）；
//   B. 1440×900 队列页：列表页容器收到 64rem 宽档（E4 的「挤在窄列」）；
//   C. 360×640 队列页/候选页：容器退回全宽、文档无横向滚动、页首可达
//      （#app 用 align-items:flex-start 后，高于视口的列表不再把顶部裁掉）；
//   D. 360×640 候选页：slug 输入框换行到第二行（既有 @media (max-width:30rem)）。
//
// 零新增 npm 依赖：CDP 走 Node 内置 WebSocket；.ts 用已依赖的 typescript 现擦。
// 用法：node ./e2e-responsive.mjs（找不到 Chrome 时退出码 2，不当成通过）。

import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import ts from 'typescript';

const WEB_ROOT = dirname(fileURLToPath(import.meta.url));
const SHARED_ROOT = dirname(WEB_ROOT) + '/shared';
const PORT = 4323;
const TOKEN = '0123456789abcdef0123456789abcdef';

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.ts': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
};

const CHROME_CANDIDATES = [
	'C:/Program Files/Google/Chrome/Application/chrome.exe',
	'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
	'/usr/bin/google-chrome',
	'/usr/bin/chromium',
];

function findChrome() {
	for (const p of CHROME_CANDIDATES) {
		try {
			if (statSync(p).isFile()) return p;
		} catch {
			/* next */
		}
	}
	return null;
}

function serveTs(filePath) {
	const out = ts.transpileModule(readFileSync(filePath, 'utf8'), {
		fileName: filePath,
		compilerOptions: {
			target: ts.ScriptTarget.ESNext,
			module: ts.ModuleKind.ESNext,
			verbatimModuleSyntax: false,
			isolatedModules: true,
		},
	});
	return out.outputText;
}

/** 合成队列快照：与 e2e-queue.mjs 同一份（覆盖 7 个 Stage）。 */
function queueSnapshot() {
	const stamp = '2026-10-14T00:00:00.000Z';
	const base = {
		storedName: 'stored',
		size: 2048,
		extension: 'md',
		attempts: 0,
		findings: [],
		manifest: null,
		createdAt: stamp,
		updatedAt: stamp,
	};
	const item = (id, originalName, stage, percent) => ({
		...base,
		id,
		originalName,
		stage,
		percent,
	});
	return {
		state: {
			items: [
				item('q-1', '待处理.md', 'pending', 0),
				item('q-2', '校验中.md', 'validating', 20),
				item('q-3', '扫描中.md', 'scanning', 40),
				item('q-4', '转换中.md', 'converting', 60),
				item('q-5', '已就绪.md', 'ready', 80),
				item('q-6', '已发布.md', 'published', 100),
				item('q-7', '失败项.md', 'failed', 40),
			],
			inFlight: 3,
			concurrency: 2,
			capacity: 20,
			maxFilesPerRequest: 5,
			updatedAt: stamp,
		},
	};
}

/** 合成候选列表：只含契约四键（source/title/date/reason），不掺正文。 */
function vaultCandidates() {
	return {
		candidates: [
			{ source: 'notes/alpha.md', title: '甲篇', date: '2026-10-01', reason: '已审' },
			{ source: 'notes/beta.md', title: '乙篇', date: '2026-10-02', reason: '已审' },
			{ source: 'notes/gamma.md', title: '丙篇', date: '2026-10-03', reason: '已审' },
		],
	};
}

const server = createServer((req, res) => {
	const url = req.url ?? '/';
	if (url.startsWith('/api/')) {
		const path = url.split('?')[0];
		if (path === '/api/queue') {
			res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
			res.end(JSON.stringify(queueSnapshot()));
			return;
		}
		if (path === '/api/vault/candidates') {
			res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
			res.end(JSON.stringify(vaultCandidates()));
			return;
		}
		res.writeHead(501, { 'Content-Type': 'application/json; charset=utf-8' });
		res.end(JSON.stringify({ error: { code: 'E_STATE', category: 'state', message: '未实现。' } }));
		return;
	}
	try {
		const parsed = new URL(url, `http://127.0.0.1:${PORT}`);
		let rel = parsed.pathname === '/' ? '/index.html' : parsed.pathname;
		let filePath =
			rel === '/shared' || rel.startsWith('/shared/')
				? join(SHARED_ROOT, rel.slice('/shared'.length))
				: join(WEB_ROOT, rel);
		if (extname(rel) === '') {
			const withTs = `${filePath}.ts`;
			if (existsSync(withTs) && statSync(withTs).isFile()) {
				rel = `${rel}.ts`;
				filePath = withTs;
			}
		}
		if (!existsSync(filePath) || !statSync(filePath).isFile()) {
			throw new Error(`not a file: ${filePath}`);
		}
		if (extname(rel) === '.ts') {
			res.writeHead(200, { 'content-type': MIME['.ts'] });
			res.end(serveTs(filePath));
			return;
		}
		res.writeHead(200, { 'content-type': MIME[extname(rel)] ?? 'application/octet-stream' });
		res.end(readFileSync(filePath));
	} catch (error) {
		if (!res.headersSent) res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
		res.end(`not found: ${error instanceof Error ? error.message : String(error)}`);
	}
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const chrome = findChrome();
if (chrome === null) {
	console.error('未找到 Chrome（退出码 2，不当成通过）。');
	server.close();
	process.exit(2);
}
const profileDir = await mkdtemp(join(tmpdir(), 'r3-responsive-'));
const child = spawn(chrome, [
	'--headless=new',
	'--disable-gpu',
	'--no-sandbox',
	'--disable-extensions',
	'--remote-debugging-port=9222',
	`--user-data-dir=${profileDir}`,
	'about:blank',
]);
await new Promise((r) => setTimeout(r, 1500));

const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const page = targets.find((t) => t.type === 'page' && t.url === 'about:blank');
if (page === undefined) {
	console.error('未找到 page target');
	child.kill();
	server.close();
	process.exit(3);
}

let nextId = 0;
const pending = new Map();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
	ws.addEventListener('open', resolve, { once: true });
	ws.addEventListener('error', reject, { once: true });
});
ws.addEventListener('message', (event) => {
	const msg = JSON.parse(String(event.data));
	if (msg.id !== undefined && pending.has(msg.id)) {
		const resolve = pending.get(msg.id);
		if (resolve !== undefined) resolve(msg);
		pending.delete(msg.id);
	}
});
function send(method, params = {}) {
	const id = ++nextId;
	return new Promise((resolve) => {
		pending.set(id, resolve);
		ws.send(JSON.stringify({ id, method, params }));
	});
}
async function evaluate(expression) {
	const r = await send('Runtime.evaluate', { expression, returnByValue: true });
	const raw = r.result?.result?.value;
	if (raw === undefined) {
		const detail = r.result?.exceptionDetails;
		const desc =
			detail?.exception?.description ??
			detail?.exception?.value ??
			detail?.text ??
			JSON.stringify(detail);
		throw new Error(`页面评估失败：${String(desc).slice(0, 500)}`);
	}
	return raw;
}

/** 切视口；width/height 为 CSS 像素。 */
async function setViewport(width, height) {
	await send('Emulation.setDeviceMetricsOverride', {
		width,
		height,
		deviceScaleFactor: 1,
		mobile: width < 480,
	});
}

/** 轮询等 #app 有子节点（文档就绪 ≠ 模块执行完）。 */
async function waitForRendered(timeoutMs = 10_000) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		const r = await send('Runtime.evaluate', {
			expression: `document.getElementById('app')?.children.length > 0`,
			returnByValue: true,
		});
		if (r.result?.result?.value === true) return true;
		await new Promise((res) => setTimeout(res, 200));
	}
	return false;
}

/** 登录态写入（与 e2e-queue.mjs 同方式：桩服务不实现 /api/login）。 */
async function signIn() {
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/login` });
	await waitForRendered();
	await evaluate(`(() => {
		sessionStorage.setItem('admin.token.v1', ${JSON.stringify(TOKEN)});
		sessionStorage.setItem('admin.csrf.v1', 'e'.repeat(64));
		return true;
	})()`);
}

const results = [];
function check(name, ok, detail) {
	results.push({ name, ok });
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');

// ============================================================================
// A. 1440×900 登录页：默认档（48rem）+ 卡片体系令牌
// ============================================================================

await setViewport(1440, 900);
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/login` });
await waitForRendered();
await new Promise((r) => setTimeout(r, 600));

// focus 环必须用**真实 Tab 键**测：脚本/自动焦点不触发 :focus-visible
// （Chrome 只在有键盘交互信号时匹配）——e2e-keyboard.mjs 头部记载过这个坑。
// 上一轮的假象：循环「先检查后按键」，而登录输入框有 autofocus，程序化焦点
// 直接 break，一次 Tab 都没按，量到的是 UA 默认环（3px 深色）。
// 正确姿势：先把焦点赶到 body（程序化），再按真实 Tab——被 Tab 移到的元素
// 才带键盘模态，:focus-visible 才匹配。登录页第一个可聚焦元素是主题切换
// 按钮（T1），输入框紧随其后，最多 5 次 Tab 内必达。
await evaluate(`(() => { document.activeElement?.blur(); document.body.focus(); return true; })()`);
for (let i = 0; i < 5; i += 1) {
	const onInput = await evaluate(
		`document.activeElement instanceof HTMLInputElement && document.activeElement.classList.contains('login-field__input')`,
	);
	if (onInput === true) break;
	await send('Input.dispatchKeyEvent', {
		type: 'rawKeyDown',
		key: 'Tab',
		code: 'Tab',
		windowsVirtualKeyCode: 9,
		nativeVirtualKeyCode: 9,
	});
	await send('Input.dispatchKeyEvent', {
		type: 'keyUp',
		key: 'Tab',
		code: 'Tab',
		windowsVirtualKeyCode: 9,
		nativeVirtualKeyCode: 9,
	});
	await new Promise((r) => setTimeout(r, 80));
}

const loginWide = await evaluate(`(() => {
	const card = document.querySelector('.login-card');
	const submit = document.querySelector('.login-submit');
	const input = document.querySelector('.login-field__input');
	const active = document.activeElement;
	if (!card || !submit || !input) return null;
	const cardStyle = getComputedStyle(card);
	const submitStyle = getComputedStyle(submit);
	const inputStyle = getComputedStyle(input);
	const rootStyle = getComputedStyle(document.documentElement);
	return {
		cardWidth: Math.round(card.getBoundingClientRect().width),
		cardBg: cardStyle.backgroundColor,
		cardRadius: cardStyle.borderRadius,
		cardShadow: cardStyle.boxShadow,
		submitBg: submitStyle.backgroundColor,
		submitRadius: submitStyle.borderRadius,
		inputBorder: inputStyle.borderColor,
		inputFontSize: inputStyle.fontSize,
		// 只认「输入框真的带着键盘焦点」时测到的环：activeElement 不是它就不是焦点态证据
		activeIsInput: active === input,
		focusOutlineWidth: active === input ? inputStyle.outlineWidth : '',
		focusOutlineColor: active === input ? inputStyle.outlineColor : '',
		focusBorderColor: active === input ? inputStyle.borderColor : '',
		layoutMax: rootStyle.getPropertyValue('--layout-max').trim(),
		layoutPad: rootStyle.getPropertyValue('--layout-pad').trim(),
		spaceLg: rootStyle.getPropertyValue('--space-lg').trim(),
	};
})()`);
console.log(`1440 登录页：${JSON.stringify(loginWide)}`);
check(
	'1440px 登录卡片收到 48rem 档（768px）',
	loginWide !== null && loginWide.cardWidth === 768,
	`width=${loginWide?.cardWidth}`,
);
check(
	'登录卡片用卡片体系令牌（--card-bg / --card-radius）',
	loginWide !== null && loginWide.cardBg === 'rgb(255, 255, 255)' && loginWide.cardRadius === '8px',
	`bg=${loginWide?.cardBg} radius=${loginWide?.cardRadius}`,
);
check(
	'主按钮用 --color-accent 底色与 --radius-* 圆角',
	loginWide !== null &&
		loginWide.submitBg === 'rgb(26, 95, 180)' &&
		loginWide.submitRadius === '8px',
	`bg=${loginWide?.submitBg} radius=${loginWide?.submitRadius}`,
);
check(
	'输入框 focus 环为 2px --color-focus（边框同步变色；真实 Tab 键焦点）',
	loginWide !== null &&
		loginWide.activeIsInput === true &&
		loginWide.focusOutlineWidth === '2px' &&
		loginWide.focusOutlineColor === 'rgb(26, 95, 180)' &&
		loginWide.focusBorderColor === 'rgb(26, 95, 180)',
	`active=${loginWide?.activeIsInput} outline=${loginWide?.focusOutlineWidth} ${loginWide?.focusOutlineColor} border=${loginWide?.focusBorderColor}`,
);
check(
	'输入框字号 ≥16px（iOS 聚焦不放大视口）',
	loginWide !== null && Number.parseFloat(loginWide.inputFontSize) >= 16,
	`font-size=${loginWide?.inputFontSize}`,
);
check(
	'宽档视口下 --layout-pad 随站点基线升到 --space-lg（1.5rem）',
	loginWide !== null &&
		loginWide.layoutPad === loginWide.spaceLg &&
		loginWide.layoutPad === '1.5rem',
	`--layout-pad=${loginWide?.layoutPad} --space-lg=${loginWide?.spaceLg}`,
);

// ============================================================================
// B. 1440×900 队列页：列表页宽档 64rem
// ============================================================================

await signIn();
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/queue` });
await waitForRendered();
await send('Page.reload', { ignoreCache: true });
await waitForRendered();
await new Promise((r) => setTimeout(r, 1500));

const queueWide = await evaluate(`(() => {
	const q = document.querySelector('.queue');
	const item = document.querySelector('.queue-item');
	if (!q) return null;
	const itemStyle = item === null ? null : getComputedStyle(item);
	return {
		queueWidth: Math.round(q.getBoundingClientRect().width),
		itemCount: document.querySelectorAll('.queue-item').length,
		itemBg: itemStyle?.backgroundColor ?? null,
		itemRadius: itemStyle?.borderRadius ?? null,
		itemPad: itemStyle?.padding ?? null,
	};
})()`);
console.log(`1440 队列页：${JSON.stringify(queueWide)}`);
check(
	'1440px 队列容器收到 64rem 宽档（1024px，E4 的窄列已放开）',
	queueWide !== null && queueWide.queueWidth === 1024,
	`width=${queueWide?.queueWidth}`,
);
check(
	'队列项用卡片体系令牌（--card-bg / --card-radius / --card-pad）',
	queueWide !== null &&
		queueWide.itemBg === 'rgb(255, 255, 255)' &&
		queueWide.itemRadius === '8px' &&
		queueWide.itemPad === '16px',
	`bg=${queueWide?.itemBg} radius=${queueWide?.itemRadius} pad=${queueWide?.itemPad}`,
);

// ============================================================================
// B2. 1440×900 候选页：同一宽档 + 候选行背景修回 --card-bg
// ============================================================================

await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/vault` });
await waitForRendered();
await send('Page.reload', { ignoreCache: true });
await waitForRendered();
await new Promise((r) => setTimeout(r, 800));

const vaultWide = await evaluate(`(() => {
	const view = document.querySelector('.vault-view');
	const row = document.querySelector('.vault-row');
	const slug = document.querySelector('.vault-slug-input');
	if (!view || !row || !slug) return null;
	const rowStyle = getComputedStyle(row);
	const slugStyle = getComputedStyle(slug);
	return {
		viewWidth: Math.round(view.getBoundingClientRect().width),
		rowCount: document.querySelectorAll('.vault-row').length,
		rowBg: rowStyle.backgroundColor,
		rowRadius: rowStyle.borderRadius,
		slugRadius: slugStyle.borderRadius,
		slugFontSize: slugStyle.fontSize,
	};
})()`);
console.log(`1440 候选页：${JSON.stringify(vaultWide)}`);
check(
	'1440px 候选容器同样收到 64rem 宽档',
	vaultWide !== null && vaultWide.viewWidth === 1024,
	`width=${vaultWide?.viewWidth}`,
);
check(
	'候选行背景取自 --card-bg（原先引用了不存在的 --color-card）',
	vaultWide !== null && vaultWide.rowBg === 'rgb(255, 255, 255)',
	`bg=${vaultWide?.rowBg}`,
);
check(
	'候选行/slug 输入框圆角与字号走令牌',
	vaultWide !== null &&
		vaultWide.rowRadius === '8px' &&
		vaultWide.slugRadius === '4px' &&
		vaultWide.slugFontSize === '14px',
	`row=${vaultWide?.rowRadius} slug=${vaultWide?.slugRadius} font=${vaultWide?.slugFontSize}`,
);

// ============================================================================
// C. 360×640：全宽 + 无横向滚动 + 页首可达
// ============================================================================

await setViewport(360, 640);
// 360 登录页要先**清掉登录态**：带着 token 访问 #/login 会被路由守卫重定向
// 去 #/queue（已登录不给重复登录），.login-card 根本不会渲染——上一轮
// 这里量到 width=-1 就是撞了守卫，不是布局问题。量完再 signIn 回去，
// 后面的队列页断言才有登录态可用。
await evaluate(`(() => { sessionStorage.clear(); return true; })()`);
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/login` });
await waitForRendered();
await new Promise((r) => setTimeout(r, 400));

const loginNarrow = await evaluate(`(() => {
	const card = document.querySelector('.login-card');
	const root = document.documentElement;
	return {
		cardWidth: card === null ? -1 : Math.round(card.getBoundingClientRect().width),
		scrollWidth: root.scrollWidth,
		clientWidth: root.clientWidth,
	};
})()`);
console.log(`360 登录页：${JSON.stringify(loginNarrow)}`);
check(
	'360px 登录卡片全宽（328px = 360 - 2×1rem 内边距）',
	loginNarrow.cardWidth === 328,
	`width=${loginNarrow.cardWidth}`,
);
check(
	'360px 无横向滚动',
	loginNarrow.scrollWidth <= loginNarrow.clientWidth,
	`scrollWidth=${loginNarrow.scrollWidth} clientWidth=${loginNarrow.clientWidth}`,
);

// 量完登录页恢复登录态（队列页断言需要）
await signIn();

await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/queue` });
await waitForRendered();
await send('Page.reload', { ignoreCache: true });
await waitForRendered();
await new Promise((r) => setTimeout(r, 1500));

const queueNarrow = await evaluate(`(() => {
	const q = document.querySelector('.queue');
	const root = document.documentElement;
	// 滚到顶后页首必须可见：#app 若仍是 align-items:center，高于视口的列表
	// 会把标题推到不可滚回的负坐标处（flex 居中的老毛病）。
	root.scrollTo(0, 0);
	const title = document.querySelector('.queue-header__title');
	const rect = title === null ? null : title.getBoundingClientRect();
	return {
		queueWidth: q === null ? -1 : Math.round(q.getBoundingClientRect().width),
		scrollWidth: root.scrollWidth,
		clientWidth: root.clientWidth,
		scrollHeight: root.scrollHeight,
		titleTop: rect === null ? null : Math.round(rect.top),
		itemCount: document.querySelectorAll('.queue-item').length,
	};
})()`);
console.log(`360 队列页：${JSON.stringify(queueNarrow)}`);
check(
	'360px 队列容器全宽（328px）',
	queueNarrow.queueWidth === 328,
	`width=${queueNarrow.queueWidth}`,
);
check(
	'360px 队列页无横向滚动',
	queueNarrow.scrollWidth <= queueNarrow.clientWidth,
	`scrollWidth=${queueNarrow.scrollWidth} clientWidth=${queueNarrow.clientWidth}`,
);
check(
	'360px 页首可达（滚到顶后标题坐标 ≥ 0，列表高于视口时顶部不被裁掉）',
	queueNarrow.titleTop !== null && queueNarrow.titleTop >= 0,
	`titleTop=${queueNarrow.titleTop} scrollHeight=${queueNarrow.scrollHeight}`,
);

// ============================================================================
// D. 360×640 候选页：slug 输入框换行到第二行（既有窄屏规则不回归）
// ============================================================================

await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/vault` });
await waitForRendered();
await send('Page.reload', { ignoreCache: true });
await waitForRendered();
await new Promise((r) => setTimeout(r, 800));

const vaultNarrow = await evaluate(`(() => {
	const row = document.querySelector('.vault-row');
	const slug = document.querySelector('.vault-slug-input');
	const title = document.querySelector('.vault-row-title');
	const root = document.documentElement;
	if (!row || !slug || !title) return null;
	const slugRect = slug.getBoundingClientRect();
	const titleRect = title.getBoundingClientRect();
	return {
		scrollWidth: root.scrollWidth,
		clientWidth: root.clientWidth,
		columns: getComputedStyle(row).gridTemplateColumns.split(' ').length,
		// slug 独占第二行 ⇒ 它的顶边在标题下方
		slugBelowTitle: slugRect.top > titleRect.bottom,
		slugWidth: Math.round(slugRect.width),
	};
})()`);
console.log(`360 候选页：${JSON.stringify(vaultNarrow)}`);
check(
	'360px 候选页无横向滚动',
	vaultNarrow !== null && vaultNarrow.scrollWidth <= vaultNarrow.clientWidth,
	`scrollWidth=${vaultNarrow?.scrollWidth} clientWidth=${vaultNarrow?.clientWidth}`,
);
check(
	'360px 候选行折成两列、slug 输入框换行到标题下方',
	vaultNarrow !== null && vaultNarrow.columns === 2 && vaultNarrow.slugBelowTitle === true,
	`columns=${vaultNarrow?.columns} slugBelowTitle=${vaultNarrow?.slugBelowTitle}`,
);

console.log('');
const failed = results.filter((r) => !r.ok);
console.log(
	failed.length === 0
		? `R3 布局响应式实测：${results.length} 项全部通过`
		: `失败 ${failed.length}/${results.length}：${failed.map((f) => f.name).join('；')}`,
);

ws.close();
child.kill();
server.close();
process.exit(failed.length === 0 ? 0 : 1);
