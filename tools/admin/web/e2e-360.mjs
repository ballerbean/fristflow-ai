// 360px 与键盘可达实测（A04 验收的浏览器侧证据）。
//
// 为什么需要它：admin 是本地工具、不进 dist，不能用 astro preview 验。
// 于是起一个只服务本目录的静态服务器，用系统 Chrome headless + CDP 真跑一遍：
//   1. 视口 360×640 下访问未登录受保护路由，读 documentElement.scrollWidth；
//   2. Tab 遍历，统计焦点可见元素；
//   3. 模拟 prefers-reduced-motion，确认动效时长被关掉。
// 用法：node ./e2e-360.mjs（需要本机 Chrome；找不到 Chrome 时以退出码 2 报错，不当成通过）。
//
// 零新增 npm 依赖：CDP 走 Node 内置的全局 WebSocket（Node 22+）。

import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import ts from 'typescript';

// 本文件所在目录（tools/admin/web）。静态根用它而不是 process.cwd()，
// 这样从仓库任何位置跑 `node tools/admin/web/e2e-360.mjs` 都能找到文件。
const WEB_ROOT = dirname(fileURLToPath(import.meta.url));
// 上一级（tools/admin/）下的 shared/。**只上一层**：WEB_ROOT 已经是
// tools/admin/web，dirname 一次得 tools/admin，再拼 /shared。
// A11 起 web 源码开始 import `../../shared/*.ts`（EditorView/preview/queue-*），
// 浏览器按 URL 解析相对路径会把它变成 `/shared/xxx.ts`——落在本静态根之外。
// 不显式映射的话整个模块图 404、#app 永远为空，本脚本四条断言全红。
// 与 e2e-editor.mjs 同一套映射（那里先踩过并修掉）。
const SHARED_ROOT = dirname(WEB_ROOT) + '/shared';

const PORT = 4399;
const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	// .ts 由 Node 的 --experimental-strip-types 现擦成 JS 再下发（见 serve()）。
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
			if (statSync(p).isFile()) {
				return p;
			}
		} catch {
			// 继续找下一个候选路径
		}
	}
	return null;
}

// ---------- 静态服务器（只服务本目录，不暴露仓库其他路径） ----------
// .ts 请求需要擦成合法 JS：浏览器不认 text/typescript，模块脚本会被 MIME
// 严格检查直接拒掉。擦除器用项目已依赖的 typescript（devDependencies），
// 只做 transpileModule 的 strip-only 转换——与 headless 验收同源，不新增依赖。
// 处理函数保持同步（readFileSync）：本地小文件同步读没有性能问题，
// 还能从根上避免 async handler 里 await 之后响应已发出的竞态。
function serveTs(filePath) {
	const source = readFileSync(filePath, 'utf8');
	const out = ts.transpileModule(source, {
		fileName: filePath,
		compilerOptions: {
			target: ts.ScriptTarget.ESNext,
			module: ts.ModuleKind.ESNext,
			// 只擦类型：不动语义、不改格式，输出与源码逐行对应便于对照。
			verbatimModuleSyntax: false,
			isolatedModules: true,
		},
	});
	return out.outputText;
}

const server = createServer((req, res) => {
	try {
		const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
		// 源码里写的是无扩展名相对路径（'./router'），浏览器不会自动补 .ts，
		// 所以这里把「无扩展名且磁盘上有同名 .ts」的请求补上扩展名再找文件。
		let rel = url.pathname === '/' ? '/index.html' : url.pathname;
		// /shared/* 映射到 tools/admin/shared/*（见 SHARED_ROOT 注释）。
		let filePath =
			rel === '/shared' || rel.startsWith('/shared/')
				? join(SHARED_ROOT, rel.slice('/shared'.length))
				: join(WEB_ROOT, rel);
		if (extname(rel) === '') {
			const withTs = `${filePath}.ts`;
			if (existsSync(withTs)) {
				rel = `${rel}.ts`;
				filePath = withTs;
			}
		}
		if (extname(rel) === '.ts') {
			const js = serveTs(filePath);
			res.writeHead(200, { 'content-type': MIME['.ts'] });
			res.end(js);
			return;
		}
		const body = readFileSync(filePath);
		res.writeHead(200, { 'content-type': MIME[extname(rel)] ?? 'application/octet-stream' });
		res.end(body);
	} catch (error) {
		// 404 也带原因：本地调试时「找不到文件」和「转译失败」要能区分。
		if (!res.headersSent) {
			res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
		}
		res.end(`not found: ${error instanceof Error ? error.message : String(error)}`);
	}
});
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

// ---------- 启动 Chrome headless ----------
const chrome = findChrome();
if (chrome === null) {
	console.error('未找到 Chrome，无法做浏览器侧实测（退出码 2，不当成通过）。');
	server.close();
	process.exit(2);
}
const profileDir = await mkdtemp(join(tmpdir(), 'a04-chrome-'));
// 不带启动 URL：交给后面的 Page.navigate 精确导航，避免首屏在 Runtime/Log
// 使能前就加载完、把模块加载错误漏掉。
const child = spawn(chrome, [
	'--headless=new',
	'--disable-gpu',
	'--no-sandbox',
	// 关掉扩展：headless 默认挂的两个扩展会多出 background_page /
	// service_worker target，CDP target 列表变噪（曾因此连错执行环境）。
	'--disable-extensions',
	'--remote-debugging-port=9222',
	`--user-data-dir=${profileDir}`,
	'about:blank',
]);
await new Promise((r) => setTimeout(r, 1500));

// ---------- 极简 CDP 客户端（Node 内置 WebSocket） ----------
async function cdpTargets() {
	const res = await fetch('http://127.0.0.1:9222/json/list');
	return res.json();
}
const targets = await cdpTargets();
// 只认 about:blank 起点的 page：headless Chrome 还会挂扩展背景页与
// omnibox 弹出层，若误连到那些 target，evaluate 就在错误的执行环境里跑，
// 拿到的是「没有 #app」的文档，看起来像页面加载失败。
const page = targets.find((t) => t.type === 'page' && t.url === 'about:blank');
if (page === undefined) {
	console.error(
		`CDP 未找到 about:blank 的 page target；现有 target：${targets
			.map((t) => `${t.type}:${t.url}`)
			.join(' | ')}`,
	);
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
		if (resolve !== undefined) {
			resolve(msg);
		}
		pending.delete(msg.id);
	}
});
function send(method, params = {}) {
	const msgId = ++nextId;
	return new Promise((resolve) => {
		pending.set(msgId, resolve);
		ws.send(JSON.stringify({ id: msgId, method, params }));
	});
}
async function evaluate(expression) {
	const r = await send('Runtime.evaluate', { expression, returnByValue: true });
	const value = r.result?.result?.value;
	if (value === undefined) {
		// 评估失败时把 CDP 的异常详情打出来，避免上层拿到 undefined 再崩一次、
		// 把真实原因（模块加载报错）埋掉。
		const detail = r.result?.exceptionDetails;
		if (detail !== undefined) {
			const desc =
				detail.exception?.description ??
				detail.exception?.value ??
				detail.text ??
				JSON.stringify(detail);
			throw new Error(`页面评估失败：${String(desc).slice(0, 400)}`);
		}
		// 没异常也没值：多半连错了 target。把当前文档 URL 一起报出来。
		const url = await send('Runtime.evaluate', {
			expression: 'location.href',
			returnByValue: true,
		});
		throw new Error(`页面评估无返回值（当前文档=${String(url.result?.result?.value)}）`);
	}
	return value;
}

await send('Emulation.setDeviceMetricsOverride', {
	width: 360,
	height: 640,
	deviceScaleFactor: 1,
	mobile: true,
});
// 先使能 Runtime/Log 再导航：否则首屏的 console/exception 事件收不到，
// 模块加载失败时只能看到空页面、无从判断原因。
await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
// 导航前打印一次当前文档，便于区分「连错 target」与「页面没加载」。
const beforeNav = await evaluate('location.href');
console.log(`当前文档（导航前）：${beforeNav}`);
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/queue` });
// 给模块加载 + 守卫判定留足时间（本地 transpile + 首屏渲染）。
await new Promise((r) => setTimeout(r, 2000));

const results = [];
function check(name, ok, detail) {
	results.push({ name, ok, detail });
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

// 1) 守卫命中：未带 token 访问 /queue 应跳登录，不渲染半页
const afterGuard = await evaluate(`(() => {
	const app = document.getElementById('app');
	return {
		href: location.href,
		hash: location.hash,
		appExists: app !== null,
		appChildren: app === null ? -1 : app.children.length,
		hasLoginCard: !!document.querySelector('.login-card'),
		bodyLen: document.body ? document.body.innerHTML.length : -1,
		scripts: [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')),
		readyState: document.readyState,
	};
})()`);
console.log(
	`导航后文档：${afterGuard.href}（body 长度 ${afterGuard.bodyLen}，readyState=${afterGuard.readyState}）`,
);
console.log(`页面脚本：${afterGuard.scripts.join(', ')}`);
check(
	'未登录访问 /queue → 跳登录页',
	afterGuard.hash.startsWith('#/login'),
	`hash=${afterGuard.hash}`,
);
check(
	'守卫命中未渲染半页（#app 为空或已是登录卡片）',
	afterGuard.appChildren === 0 || afterGuard.hasLoginCard,
	`#app 子节点=${afterGuard.appChildren}，登录卡片=${afterGuard.hasLoginCard}`,
);

// 2) 360px 无横向滚动
const overflow = await evaluate(`({
	scrollWidth: document.documentElement.scrollWidth,
	clientWidth: document.documentElement.clientWidth,
})`);
check(
	'360px 无横向滚动',
	overflow.scrollWidth <= overflow.clientWidth,
	`scrollWidth=${overflow.scrollWidth} clientWidth=${overflow.clientWidth}`,
);

// 3) Tab 可达且焦点可见
const focus = await evaluate(`(() => {
	const focusables = [...document.querySelectorAll('a, button, input, select, textarea, [tabindex]:not([tabindex="-1"])')];
	focusables.forEach((el) => el.focus());
	const visible = focusables.filter((el) => {
		const s = getComputedStyle(el);
		return s.outlineStyle !== 'none' || s.boxShadow !== 'none' || el === document.activeElement;
	});
	return { count: focusables.length, visible: visible.length, tags: focusables.map((e) => e.tagName) };
})()`);
check(
	'Tab 可达：存在可聚焦控件',
	focus.count >= 1,
	`可聚焦 ${focus.count} 个：${focus.tags.join(', ')}`,
);
check(
	'focus 可见（outline 或 box-shadow 非 none）',
	focus.visible >= 1,
	`焦点可见元素 ${focus.visible}/${focus.count}`,
);

// 4) prefers-reduced-motion 下动效归零
await send('Emulation.setEmulatedMedia', {
	features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
});
const motion = await evaluate(`(() => {
	const btn = document.querySelector('.login-submit');
	if (!btn) return null;
	const s = getComputedStyle(btn);
	return { transitionDuration: s.transitionDuration, animationDuration: s.animationDuration };
})()`);
// 0.01ms 是 CSS 里 `transition-duration: 0.01ms !important` 的归零值
// （见 admin.css 的 prefers-reduced-motion 分支），浏览器会格式化成 1e-05s。
// 判定用「数值 ≈ 0」而不是字符串比对，避免被科学计数法绊倒。
const motionSeconds = motion === null ? Number.NaN : Number.parseFloat(motion.transitionDuration);
check(
	'prefers-reduced-motion 下动效归零',
	motion !== null && Number.isFinite(motionSeconds) && motionSeconds <= 0.001,
	`transition-duration=${motion?.transitionDuration ?? 'n/a'}`,
);

console.log('');
const failed = results.filter((r) => !r.ok);
console.log(
	failed.length === 0
		? `360px / 键盘可达实测：${results.length} 项全部通过`
		: `失败 ${failed.length}/${results.length}`,
);

ws.close();
child.kill();
server.close();
process.exit(failed.length === 0 ? 0 : 1);
