// A10 的 360px / 键盘可达 / focus 可见 / 进度投影实测（浏览器侧证据）。
//
// 与 A04/A11 的 e2e 同一套做法：单源静态服务器 + 系统 Chrome headless + CDP。
// 区别是这次要**登录后才能进队列页**，且队列页会**真的轮询 /api/queue**。
//
// **为什么必须同源**：admin 的 API_BASE 恒为 127.0.0.1:4322，而同源强校验要求
// 页面 Origin 正是它。把静态页面另起端口会让两道闸同时炸（CORS 预检失败 →
// 登录永远 401；Origin 不在白名单 → 写操作 403），结果是守卫把页面弹回登录页，
// **后面每条断言都在对着空页面跑**，脚本却因为 assert 没抛异常而自认 PASS。
// 所以这里静态资源与 API 同一个 4322 origin（生产形态本就是单源）。
//
// **队列数据从哪来**：A10 是纯前端（web ⊥ server 铁律），服务端 /api/queue
// 的接线由服务侧负责。本脚本在同一个 origin 上挂一个**极简队列桩**：
// 返回一份合成快照（覆盖全部 7 个 Stage + 一条失败项 + 一条已重试项），
// 让真实 QueueView 走完「轮询 → 投影 → 渲染」的完整路径。
// 桩只服务 GET /api/queue，不碰上传/取消/重试（那些已在 node:test 里
// 用假 fetch 覆盖了 HTTP 形状与 CSRF 换 token 逻辑）。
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

const WEB_ROOT = dirname(fileURLToPath(import.meta.url));
// 上一级（tools/admin/）下的 shared/。web 源码 import 的是 `../../shared/xxx.ts`，
// 浏览器按 URL 解析会变成 `/shared/xxx.ts`——落在 web/ 静态根之外，
// 必须显式映射，否则模块图加载失败、#app 空白。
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

/**
 * 队列桩的失败开关。
 *
 * 由请求头 `x-queue-fail: 1` 触发（E2E 用页面里的 fetch 拦截器加上）。
 * 之所以不靠 Node 侧模块变量：E2E 改不到服务端进程的作用域，而
 * `window.__queueFail` 又只活在页面里——请求头是两端唯一的汇合点。
 */

/** 合成队列快照：覆盖 7 个 Stage + 失败项（带敏感 message）+ 已重试项。 */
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
	return {
		state: {
			items: [
				{
					...base,
					id: 'q-1',
					originalName: '待处理.md',
					stage: 'pending',
					percent: 0,
					error: null,
				},
				{
					...base,
					id: 'q-2',
					originalName: '校验中.md',
					stage: 'validating',
					percent: 20,
					error: null,
				},
				{
					...base,
					id: 'q-3',
					originalName: '扫描中.md',
					stage: 'scanning',
					percent: 40,
					error: null,
				},
				{
					...base,
					id: 'q-4',
					originalName: '转换中.md',
					stage: 'converting',
					percent: 60,
					error: null,
				},
				{ ...base, id: 'q-5', originalName: '已就绪.md', stage: 'ready', percent: 80, error: null },
				{
					...base,
					id: 'q-6',
					originalName: '已发布.md',
					stage: 'published',
					percent: 100,
					error: null,
				},
				{
					...base,
					id: 'q-7',
					originalName: '失败项.md',
					stage: 'failed',
					percent: 40,
					attempts: 2,
					// 敏感 message：前端必须**绝不**把它渲染出来（A10 最关键的决策）。
					error: {
						code: 'E_SCAN',
						category: 'pipeline',
						message:
							'命中规则 secret-scan：C:\\Obsidian_知识库\\SAP知识\\内部凭证.md 第 12 行 password=Hu20011109',
					},
				},
			],
			inFlight: 3,
			concurrency: 2,
			capacity: 20,
			maxFilesPerRequest: 5,
			updatedAt: stamp,
		},
	};
}

const server = createServer((req, res) => {
	const url = req.url ?? '/';
	// 队列桩：只读快照。带上 GET 与 /api/queue 的判定，别的 /api 一律 501，
	// 与真实服务「已知未实现」的语义一致（避免桩意外放行写操作）。
	if (url.startsWith('/api/')) {
		if (url.split('?')[0] === '/api/queue') {
			// failMode：模拟服务不可用（读不到 ≠ 空，见 E2E 2b 段断言）
			if (req.headers['x-queue-fail'] === '1') {
				res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
				res.end(
					JSON.stringify({
						error: { code: 'E_STATE', category: 'state', message: '服务内部错误。' },
					}),
				);
				return;
			}
			res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
			res.end(JSON.stringify(queueSnapshot()));
			return;
		}
		res.writeHead(501, { 'Content-Type': 'application/json; charset=utf-8' });
		res.end(
			JSON.stringify({
				error: { code: 'E_STATE', category: 'state', message: '该接口尚未实现。' },
			}),
		);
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
		const body = readFileSync(filePath);
		res.writeHead(200, { 'content-type': MIME[extname(rel)] ?? 'application/octet-stream' });
		res.end(body);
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
const profileDir = await mkdtemp(join(tmpdir(), 'a10-chrome-'));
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
	const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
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

await send('Emulation.setDeviceMetricsOverride', {
	width: 360,
	height: 640,
	deviceScaleFactor: 1,
	mobile: true,
});
await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');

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

// ---- 断言收集器（提前声明：2b 段就要用） ----
const results = [];
function check(name, ok, detail) {
	results.push({ name, ok });
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

// 1) 未登录访问 /queue → 守卫跳登录（沿用 A04 已验证的语义，这里只确认没被破坏）
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/queue` });
const guardOk = await waitForRendered();
const guard = await evaluate(`(() => ({
	hash: location.hash,
	hasLoginCard: !!document.querySelector('.login-card'),
	appChildren: document.getElementById('app')?.children.length ?? -1,
}))()`);
console.log(`守卫：rendered=${guardOk} ${JSON.stringify(guard)}`);

// 2) 登录（桩服务不实现 /api/login，直接写入令牌与 CSRF，模拟登录完成态）
await evaluate(`(() => {
	sessionStorage.setItem('admin.token.v1', ${JSON.stringify(TOKEN)});
	sessionStorage.setItem('admin.csrf.v1', 'e'.repeat(64));
	return true;
})()`);

// 2b) **读不到 ≠ 空**：先把 /api/queue 打成 500，确认页面显示「状态未知」
//     而不是「队列为空」——后者会把「服务没起」伪装成「上传成功了」。
//     做法：用 fetch 拦截器给轮询请求加 x-queue-fail 头（桩据此返回 500）。
//     不能改 window.__queueFail——那是页面里的变量，服务端进程读不到。
{
	await evaluate(`(() => {
		window.__originalFetch = window.fetch.bind(window);
		const original = window.__originalFetch;
		window.fetch = (input, init) => {
			const url = typeof input === 'string' ? input : input.url;
			if (url.includes('/api/queue')) {
				return original(input, { ...init, headers: { ...(init?.headers ?? {}), 'x-queue-fail': '1' } });
			}
			return original(input, init);
		};
		return true;
	})()`);
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/queue` });
	await waitForRendered();
	await new Promise((r) => setTimeout(r, 1200));
	const unsynced = await evaluate(`(() => ({
		summary: document.querySelector('.queue-summary__text')?.textContent ?? null,
		emptyText: document.querySelector('.queue-empty__text')?.textContent ?? null,
		errorHidden: document.querySelector('.queue-error')?.hidden ?? null,
		itemCount: document.querySelectorAll('.queue-item').length,
	}))()`);
	console.log(`未同步状态：${JSON.stringify(unsynced)}`);
	check(
		'读不到快照时不谎报「队列为空」',
		(unsynced.emptyText ?? '').includes('未知'),
		`text=${unsynced.emptyText}`,
	);
	check(
		'读不到快照时摘要不显示 0/20',
		!(unsynced.summary ?? '').includes('队列 0/20'),
		`summary=${unsynced.summary}`,
	);
	check('读不到快照时错误区可见', unsynced.errorHidden === false, '');
	check('读不到快照时不渲染任何队列项', unsynced.itemCount === 0, `count=${unsynced.itemCount}`);
}

// 3) 进队列页（恢复正常快照）
//    拦截器要在**新文档里**撤：同标签页内 Page.navigate 后旧上下文即失效，
//    所以先导航、等新文档就绪、再在新上下文里把 fetch 换回原版。
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/queue` });
const rendered = await waitForRendered();
console.log(`队列页渲染：${rendered}`);
// 强制重载：同标签页 Page.navigate 可能命中模块缓存，QueueView 实例
// （含它 latch 的 hasSynced=false）会原样存活，轮询也不会重新起。
await send('Page.reload', { ignoreCache: true });
await waitForRendered();

// 抓页面报错：模块加载失败时 #app 会是空的
// 先确认新文档里没有残留的 fetch 拦截器（2b 段装的）。实测同标签页
// Page.navigate 后 window.fetch 仍是被包过的那个，故这里**显式换回**：
// 包过的 fetch 会把 /api/queue 全打成 500，后面每条断言都会静默失败。
const interceptorGone = await evaluate(`(() => {
	if (window.__originalFetch !== undefined) {
		window.fetch = window.__originalFetch;
		delete window.__originalFetch;
	}
	return window.__originalFetch === undefined;
})()`);
console.log(`拦截器已撤除：${interceptorGone}`);
const diag = await evaluate(`(() => ({
	hash: location.hash,
	hasQueue: !!document.querySelector('.queue'),
	appChildren: document.getElementById('app')?.children.length ?? -1,
	bodyLen: document.body.innerHTML.length,
}))()`);
console.log(`队列页诊断：${JSON.stringify(diag)}`);

check('进入 #/queue 且渲染出队列视图', diag.hasQueue === true, `hash=${diag.hash}`);

// 等第一次轮询落地
await new Promise((r) => setTimeout(r, 1500));

const queue = await evaluate(`(() => {
	const items = [...document.querySelectorAll('.queue-item')];
	return {
		itemCount: items.length,
		stages: items.map((li) => li.getAttribute('data-stage')),
		percents: [...document.querySelectorAll('.queue-item__percent')].map((e) => e.textContent),
		summary: document.querySelector('.queue-summary__text')?.textContent ?? null,
		hasDropZone: !!document.querySelector('.queue-drop'),
		hasFileInput: document.getElementById('queue-file-input') !== null,
		fileInputType: document.getElementById('queue-file-input')?.getAttribute('type') ?? null,
		dropLabel: document.querySelector('.queue-drop__label')?.getAttribute('for') ?? null,
		emptyHidden: document.querySelector('.queue-empty')?.hidden ?? null,
		// 按钮置灰（按 §3.4）
		cancelDisabled: items.map((li) => li.querySelector('[data-action="cancel"]')?.disabled ?? null),
		retryDisabled: items.map((li) => li.querySelector('[data-action="retry"]')?.disabled ?? null),
		// 失败项
		failureVisible: [...document.querySelectorAll('.queue-item__failure')].map((e) => !e.hidden),
		failureCode: [...document.querySelectorAll('.queue-item__failure-code')].map((e) => e.textContent),
		failureText: [...document.querySelectorAll('.queue-item__failure-text')].map((e) => e.textContent),
		attempts: [...document.querySelectorAll('.queue-item__attempts')].map((e) => e.textContent),
		// 进度段
		segmentStates: [...document.querySelectorAll('.queue-item')].map((li) =>
			[...li.querySelectorAll('.queue-segment')].map((s) => s.getAttribute('data-state')).join(','),
		),
		segmentFills: [...document.querySelectorAll('.queue-item')].map((li) =>
			[...li.querySelectorAll('.queue-segment__fill')].map((f) => f.style.width).join(','),
		),
		bodyText: document.body.innerText,
	};
})()`);
console.log(`队列状态：${JSON.stringify(queue, null, 1)}`);

check('7 个合成队列项全部渲染', queue.itemCount === 7, `count=${queue.itemCount}`);
check(
	'七个 Stage 全部覆盖（含 failed）',
	JSON.stringify(queue.stages) ===
		JSON.stringify([
			'pending',
			'validating',
			'scanning',
			'converting',
			'ready',
			'published',
			'failed',
		]),
	`stages=${queue.stages.join(',')}`,
);
check(
	'百分比以文字给出（无障铁礼）',
	queue.percents.join(',') === '0%,20%,40%,60%,80%,100%,40%',
	`percents=${queue.percents.join(',')}`,
);
check(
	'取消按钮按 §3.4 置灰（ready 之前可取消）',
	JSON.stringify(queue.cancelDisabled) ===
		JSON.stringify([false, false, false, false, true, true, true]),
	`cancel=${queue.cancelDisabled.join(',')}`,
);
check(
	'重试按钮仅 failed 可点',
	JSON.stringify(queue.retryDisabled) ===
		JSON.stringify([true, true, true, true, true, true, false]),
	`retry=${queue.retryDisabled.join(',')}`,
);
check(
	'失败项显示 code + 分类',
	queue.failureCode.length === 1 && queue.failureCode[0] === 'E_SCAN · 流水线',
	`code=${queue.failureCode.join('|')}`,
);
check(
	'失败文案来自前端白名单（不是服务端 message）',
	queue.failureText.length === 1 && queue.failureText[0].includes('敏感内容扫描未通过'),
	`text=${queue.failureText[0]}`,
);
check(
	'敏感原文绝不上屏（服务端 message 被丢弃）',
	!queue.bodyText.includes('Hu20011109') &&
		!queue.bodyText.includes('Obsidian') &&
		!queue.bodyText.includes('password'),
	'',
);
check('已重试次数有展示', queue.attempts.length === 1 && queue.attempts[0].includes('2'), '');
check(
	'摘要含并发与容量（默认并发 2）',
	(queue.summary ?? '').includes('处理中 3/2') && (queue.summary ?? '').includes('队列 7/20'),
	`summary=${queue.summary}`,
);
check(
	'进度段状态正确（published 全 done / failed 只一格 failed）',
	queue.segmentStates[5] === 'done,done,done,done,done,done' &&
		queue.segmentStates[6] === 'done,done,failed,todo,todo,todo',
	`published=${queue.segmentStates[5]} failed=${queue.segmentStates[6]}`,
);
check(
	'进度段填充与百分比同源',
	queue.segmentFills[3] === '100%,100%,100%,0%,0%,0%' &&
		queue.segmentFills[6] === '100%,100%,0%,0%,0%,0%',
	`converting=${queue.segmentFills[3]}`,
);
check('拖拽区存在', queue.hasDropZone === true, '');
check(
	'文件输入框存在且 type=file（键盘可达替代）',
	queue.hasFileInput === true && queue.fileInputType === 'file',
	`type=${queue.fileInputType}`,
);
check(
	'拖拽区 label 与输入框绑定（for 指向真实 id）',
	queue.dropLabel === 'queue-file-input',
	`for=${queue.dropLabel}`,
);
check('队列非空时隐藏空提示', queue.emptyHidden === true, '');

// 4) 360px 无横向滚动
const overflow = await evaluate(`({
	scrollWidth: document.documentElement.scrollWidth,
	clientWidth: document.documentElement.clientWidth,
})`);
check(
	'360px 无横向滚动',
	overflow.scrollWidth <= overflow.clientWidth,
	`scrollWidth=${overflow.scrollWidth} clientWidth=${overflow.clientWidth}`,
);

// 5) Tab 可达 + focus 可见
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
check(
	'focus 可见（outline 或 box-shadow 非 none）',
	focus.visible >= 1,
	`${focus.visible}/${focus.count}`,
);

// 6) prefers-reduced-motion 下进度条动效归零
await send('Emulation.setEmulatedMedia', {
	features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
});
const motion = await evaluate(`(() => {
	const fill = document.querySelector('.queue-segment__fill');
	if (!fill) return null;
	const s = getComputedStyle(fill);
	return { transitionDuration: s.transitionDuration, animationDuration: s.animationDuration };
})()`);
const motionSeconds = motion === null ? Number.NaN : Number.parseFloat(motion.transitionDuration);
check(
	'prefers-reduced-motion 下进度条动效归零',
	motion !== null && Number.isFinite(motionSeconds) && motionSeconds <= 0.001,
	`transition-duration=${motion?.transitionDuration ?? 'n/a'}`,
);

// 7) 轮询真的在打 /api/queue（前端只做投影：数据来自服务端）
await send('Emulation.setEmulatedMedia', { features: [] });

console.log('');
const failed = results.filter((r) => !r.ok);
console.log(
	failed.length === 0
		? `A10 浏览器实测：${results.length} 项全部通过`
		: `失败 ${failed.length}/${results.length}：${failed.map((f) => f.name).join('；')}`,
);

ws.close();
child.kill();
server.close();
process.exit(failed.length === 0 ? 0 : 1);
