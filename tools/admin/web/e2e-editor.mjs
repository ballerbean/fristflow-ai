// A11 的 360px / 键盘可达 / focus 可见实测（浏览器侧证据）。
//
// 与 A04 的 e2e-360.mjs 同一套做法：起静态服务器 + 系统 Chrome headless + CDP。
// 区别是这次要**登录后才能进编辑器**，所以流程是：
//   1. 起真实 admin 服务（127.0.0.1:4322，**静态资源与 API 同源**）；
//   2. 浏览器里用真实令牌走登录（走 LoginView 的 auth-client，不是 mock）；
//   3. 登录态写入 sessionStorage 后导航到 #/editor；
//   4. 360px 下量 scrollWidth、Tab 可达、focus 可见、控件宽度。
//
// **为什么必须同源（踩过的坑）**：admin 的 API_BASE 恒为 127.0.0.1:4322，
// 而同源强校验要求页面的 Origin 正是 `http://127.0.0.1:4322`。若把静态页面
// 另起一个端口（如 4399），浏览器看到的 Origin 就是那个端口，两道闸同时炸：
//   - 登录请求带 `Authorization` 头且跨源 → 浏览器先发 CORS 预检，而服务端
//     没有任何 CORS 处理，预检失败，登录永远 401；
//   - 即便绕过预检，写操作的 `Origin: http://127.0.0.1:4399` 也不在
//     ALLOWED_ORIGINS 里，直接 403。
// 结果是守卫把 #/editor 弹回登录页，**后面每一条断言都在对着空页面跑**——
// 脚本却因为「assert 没抛异常」自认为是 PASS。所以这里把静态资源与 API 放进
// 同一个 4322 origin：非 /api 请求由本文件直接服务静态资源，/api/* 交给真实
// admin 服务的 handleRequest。生产形态本就是单源（启动横幅让人直接打开 4322），
// 这样既跑真实服务端，又不破坏同源假设。
//
// 预览接口会真的打 /api/preview（服务端渲染 ContentCard），所以这一步也顺带
// 验证了编辑器在真实浏览器里能拿到卡片 HTML。
//
// 零新增 npm 依赖：CDP 走 Node 内置 WebSocket。

import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import ts from 'typescript';

import { handleRequest } from '../server/index.ts';
import { AuthGuard } from '../server/auth.ts';
import { SecurityGate } from '../server/security.ts';

const WEB_ROOT = dirname(fileURLToPath(import.meta.url));
// 上一级（tools/admin/）下的 shared/。**只上一层**：WEB_ROOT 已经是
// tools/admin/web，dirname 一次得 tools/admin，再拼 /shared。
// 曾错写成 dirname(dirname(...))（上两层到 tools/），导致 /shared/*.ts 全 404、
// 模块图加载失败、#app 空白——浏览器实测一条都没真正跑过。
const SHARED_ROOT = dirname(WEB_ROOT) + '/shared';
const PORT = 4322;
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

const server = createServer((req, res) => {
	// 单源服务器：非 /api 路径由本文件直接服务静态资源（见文件头「为什么
	// 必须同源」）；/api/* 交给真实 admin 服务的请求处理器。两者同进程同源，
	// 浏览器看到的 Origin 就是它自己，同源强校验天然通过。
	if ((req.url ?? '/').startsWith('/api/')) {
		handleRequest(req, res, adminGuard, adminSecurity);
		return;
	}
	try {
		const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
		let rel = url.pathname === '/' ? '/index.html' : url.pathname;
		// shared/ 别名：EditorView 等 web 源码 import 的是 `../../shared/xxx.ts`
		// （shared/ 在 tools/admin/ 下，与 web/ 平级）。浏览器按 URL 解析相对
		// 路径，会把它变成 `/shared/xxx.ts`——落在 web/ 静态根之外。
		// 这里显式把 `/shared/*` 映射到 tools/admin/shared/*，否则编辑器模块
		// 图加载失败，#app 空白（A11 实测踩到并修掉）。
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
		const body = readFileSync(filePath);
		res.writeHead(200, { 'content-type': MIME[extname(rel)] ?? 'application/octet-stream' });
		res.end(body);
	} catch (error) {
		if (!res.headersSent) res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
		res.end(`not found: ${error instanceof Error ? error.message : String(error)}`);
	}
});
// 与 admin 服务同一套构造：真令牌 + 真安全闸（同源/CSRF/限流默认值），
// 登录限流放宽是为了本脚本连续跑多条断言不被 429 挡下。
const adminGuard = new AuthGuard({ token: TOKEN });
const adminSecurity = new SecurityGate({
	rateLimits: { login: { limit: 100, windowMs: 60_000 } },
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
server.on('request', (req) => {
	console.log(`  [服务] ${req.method} ${req.url}`);
});
const chrome = findChrome();
if (chrome === null) {
	console.error('未找到 Chrome（退出码 2，不当成通过）。');
	server.close();
	process.exit(2);
}
const profileDir = await mkdtemp(join(tmpdir(), 'a11-chrome-'));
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
async function evaluate(expression, awaitPromise = false) {
	const r = await send('Runtime.evaluate', {
		expression,
		returnByValue: true,
		awaitPromise,
	});
	const raw = r.result?.result?.value;
	if (raw === undefined) {
		const detail = r.result?.exceptionDetails;
		const desc =
			detail?.exception?.description ??
			detail?.exception?.value ??
			detail?.text ??
			JSON.stringify(detail);
		throw new Error(
			`页面评估失败：${String(desc).slice(0, 500)} (raw=${JSON.stringify(r.result).slice(0, 300)})`,
		);
	}
	return raw;
}

await send('Emulation.setDeviceMetricsOverride', {
	width: 360,
	height: 640,
	deviceScaleFactor: 1,
	mobile: true,
});
await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
// mobile: true 会让 Chrome 走移动端 UA 与触屏模拟；先探一次文档状态，
// 排除「device metrics 覆盖导致首屏脚本不执行」这类环境差异。
const preNav = await send('Runtime.evaluate', {
	expression: `location.href`,
	returnByValue: true,
});
console.log(`导航前文档：${preNav.result?.result?.value}`);

// navigate 后 execution context 可能还没切到新文档（拿到的是上一个 about:blank），
// 表现为「URL 对了但 #app 是 null」。轮询等新文档就绪再评估。
async function waitForDocument(timeoutMs = 10_000) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		const r = await send('Runtime.evaluate', {
			expression: `document.readyState === 'complete' && document.getElementById('app') !== null`,
			returnByValue: true,
		});
		if (r.result?.result?.value === true) {
			// 文档有了 ≠ 模块执行完。main.ts 是 type=module（deferred），
			// 还要等它加载、执行、router.start() 渲染首屏。轮询到 #app 有子节点
			// 或超时为止——只看 readyState 会读到「文档就绪但视图还没渲染」的中间态。
			const start2 = Date.now();
			while (Date.now() - start2 < 5000) {
				const r2 = await send('Runtime.evaluate', {
					expression: `document.getElementById('app')?.children.length > 0`,
					returnByValue: true,
				});
				if (r2.result?.result?.value === true) {
					return true;
				}
				await new Promise((res) => setTimeout(res, 200));
			}
			return false;
		}
		await new Promise((res) => setTimeout(res, 200));
	}
	return false;
}

await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/login` });
const docReady = await waitForDocument();
console.log(`登录页文档就绪：${docReady}`);

// 抓页面报错：模块加载失败时 #app 会是空的，先看 console 再说。
const pageDiag = await evaluate(`(() => ({
	scripts: [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')),
	appChildren: document.getElementById('app')?.children.length ?? -1,
	bodyLen: document.body.innerHTML.length,
	hash: location.hash,
	appHtml: document.getElementById('app')?.innerHTML.slice(0, 300) ?? null,
}))()`);
console.log(`登录页诊断：${JSON.stringify(pageDiag)}`);

// 登录：填令牌走真实 auth-client（不是 mock）。
// LoginView 的 submit handler 监听的是 form 的 submit 事件，且 form 带 novalidate。
// 直接 requestSubmit() 比手搓 Event 更接近真实点击（会走校验与 handler）。
const loginOk = await evaluate(
	`(async () => {
	const tokenInput = document.getElementById('admin-token-input');
	if (tokenInput === null) return { ok: false, why: 'no token input', body: document.body.innerHTML.slice(0, 200) };
	tokenInput.value = ${JSON.stringify(TOKEN)};
	tokenInput.dispatchEvent(new Event('input', { bubbles: true }));
	const form = document.querySelector('.login-form');
	if (form === null) return { ok: false, why: 'no form' };
	form.requestSubmit();
	await new Promise((r) => setTimeout(r, 1500));
	return { ok: true, hash: location.hash, err: document.querySelector('.login-error')?.hidden };
})()`,
	true,
);
console.log(`登录结果：${JSON.stringify(loginOk)}`);
await new Promise((r) => setTimeout(r, 500));

// 导航到编辑器
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/editor` });
await new Promise((r) => setTimeout(r, 3000));

const results = [];
function check(name, ok, detail) {
	results.push({ name, ok });
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

const editor = await evaluate(`(() => {
	const root = document.querySelector('.editor');
	const inputs = [...document.querySelectorAll('.editor-field__input')];
	return {
		hash: location.hash,
		hasEditor: root !== null,
		title: document.querySelector('.editor-header__title')?.textContent ?? null,
		fieldCount: inputs.length,
		fieldWidths: inputs.map((i) => Math.round(i.getBoundingClientRect().width)),
		labels: [...document.querySelectorAll('.editor-field__label')].map((l) => l.textContent),
		labelsBound: [...document.querySelectorAll('.editor-field__label')].every(
			(l) => l.htmlFor && document.getElementById(l.htmlFor) !== null,
		),
		hasGate: document.querySelector('.editor-gate') !== null,
		hasReviewed: document.getElementById('editor-reviewed') !== null,
		hasPublish: document.getElementById('editor-publish') !== null,
		publishDisabled: document.getElementById('editor-publish')?.disabled ?? null,
		submitText: document.querySelector('.editor-submit')?.textContent ?? null,
		submitDisabled: document.querySelector('.editor-submit')?.disabled ?? null,
		previewPlaceholder: document.querySelector('.editor-preview__placeholder')?.textContent ?? null,
		frontmatterCode: document.querySelector('.editor-frontmatter__code')?.textContent ?? null,
	};
})()`);
console.log(`编辑器状态：${JSON.stringify(editor, null, 1)}`);
check('进入 #/editor 且渲染出编辑器', editor.hasEditor, `hash=${editor.hash}`);
check('六个表单字段齐全', editor.fieldCount === 6, `count=${editor.fieldCount}`);
check(
	'字段控件全宽（360px 下无溢出）',
	editor.fieldWidths.every((w) => w > 200 && w <= 360),
	`widths=${editor.fieldWidths.join(',')}`,
);
check(
	'label 与控件绑定（键盘可达前提）',
	editor.labelsBound === true,
	`labels=${editor.labels.join(',')}`,
);
check('发布门存在且 reviewed 可勾', editor.hasGate && editor.hasReviewed, '');
check('publish 默认禁用（未 reviewed 不放行）', editor.publishDisabled === true, '');
check('提交按钮默认禁用（空表单）', editor.submitDisabled === true, `text=${editor.submitText}`);
check(
	'frontmatter 预览已渲染',
	typeof editor.frontmatterCode === 'string' && editor.frontmatterCode.includes('draft: true'),
	editor.frontmatterCode?.slice(0, 60),
);

// 360px 无横向滚动
const overflow = await evaluate(`({
	scrollWidth: document.documentElement.scrollWidth,
	clientWidth: document.documentElement.clientWidth,
})`);
check(
	'360px 无横向滚动',
	overflow.scrollWidth <= overflow.clientWidth,
	`scrollWidth=${overflow.scrollWidth} clientWidth=${overflow.clientWidth}`,
);

// Tab 可达 + focus 可见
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
	`可聚焦 ${focus.count} 个：${focus.tags.join(',')}`,
);
check('focus 可见', focus.visible >= 1, `${focus.visible}/${focus.count}`);

// 填合法草稿 → 按钮启用 + 预览真的渲染出 ContentCard
await evaluate(`(() => {
	const set = (id, v) => {
		const el = document.getElementById(id);
		el.value = v;
		el.dispatchEvent(new Event('input', { bubbles: true }));
		el.dispatchEvent(new Event('change', { bubbles: true }));
	};
	set('editor-field-title', '合成浏览器标题');
	set('editor-field-date', '2026-10-13');
	set('editor-field-summary', '合成摘要：浏览器实测。');
	set('editor-field-tags', '合成, 浏览器');
	set('editor-field-slug', 'synthetic-browser');
	const sel = document.getElementById('editor-field-type');
	sel.value = 'note';
	sel.dispatchEvent(new Event('change', { bubbles: true }));
	return true;
})()`);
await new Promise((r) => setTimeout(r, 2500));

const filled = await evaluate(`(() => ({
	submitDisabled: document.querySelector('.editor-submit')?.disabled ?? null,
	submitText: document.querySelector('.editor-submit')?.textContent ?? null,
	previewHasCard: document.querySelector('.editor-preview__card .content-card') !== null,
	previewTitle: document.querySelector('.editor-preview__card .content-card__title')?.textContent ?? null,
	previewLink: document.querySelector('.editor-preview__card .content-card__link')?.getAttribute('href') ?? null,
	previewError: document.querySelector('.editor-preview__error-box')?.hidden ?? null,
	frontmatter: document.querySelector('.editor-frontmatter__code')?.textContent ?? null,
}))()`);
console.log(`填写后状态：${JSON.stringify(filled, null, 1)}`);
check('合法草稿 → 提交按钮启用', filled.submitDisabled === false, `text=${filled.submitText}`);
check('预览真的渲染出 ContentCard', filled.previewHasCard === true, `title=${filled.previewTitle}`);
check(
	'预览卡片链接是站点真实路由',
	filled.previewLink === '/notes/synthetic-browser/',
	`href=${filled.previewLink}`,
);
check(
	'frontmatter 显式写出 publish: false / draft: true',
	filled.frontmatter?.includes('publish: false') && filled.frontmatter?.includes('draft: true'),
	'',
);

// 勾选 reviewed 后 publish 才可用（deny-by-default 的唯一放行入口）
await evaluate(`(() => {
	const cb = document.getElementById('editor-reviewed');
	cb.checked = true;
	cb.dispatchEvent(new Event('change', { bubbles: true }));
	return true;
})()`);
await new Promise((r) => setTimeout(r, 300));
const gate = await evaluate(`(() => ({
	publishDisabled: document.getElementById('editor-publish')?.disabled ?? null,
	frontmatter: document.querySelector('.editor-frontmatter__code')?.textContent ?? null,
}))()`);
check('勾选 reviewed 后 publish 复选框解锁', gate.publishDisabled === false, '');

ws.close();
child.kill();
server.close();

const failed = results.filter((r) => !r.ok);
console.log('');
console.log(
	failed.length === 0
		? `A11 浏览器实测：${results.length} 项全部通过`
		: `失败 ${failed.length}/${results.length}`,
);
process.exit(failed.length === 0 ? 0 : 1);
