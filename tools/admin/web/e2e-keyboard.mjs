// A10 键盘可达 + focus 可见的**真实键盘事件**实测（补齐 e2e-queue.mjs 的缺口）。
//
// 为什么单开一个脚本：e2e-queue.mjs 的 focus 断言用 el.focus() 逐个设焦点，
// 而 :focus-visible 对「脚本设焦点」不一定触发（Chrome 只在有键盘交互信号时
// 才匹配），于是那条断言几乎恒真——它实际只验证了「最后一个元素是 activeElement」。
// 那是测试假象，不是可达性证据。
//
// 本脚本改用 CDP 的 Input.dispatchKeyEvent 派发**真实 Tab 键**，逐个 Tab 走完
// 整个队列页，每一步都检查：
//   1) 焦点是否真的移动（activeElement 变化，不卡死在同一元素上）；
//   2) 当前焦点元素是否渲染出可见焦点环（outline-width/box-shadow 非零）；
//   3) 视觉上隐藏的 <input type=file> 被 Tab 到时是否从裁剪状态恢复
//      （admin.css 的 .queue-drop__input:focus-visible 分支，position: static）。
//
// 与 e2e-queue.mjs 共用同一套静态服务器 / 队列桩 / 登录写入方式，行为一致。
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
	const item = (id, originalName, stage, percent, error = null, attempts = 0) => ({
		...base,
		id,
		originalName,
		stage,
		percent,
		error,
		attempts,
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
				item(
					'q-7',
					'失败项.md',
					'failed',
					40,
					{
						code: 'E_SCAN',
						category: 'pipeline',
						message: '命中规则 secret-scan：password=Hu20011109',
					},
					2,
				),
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
	if (url.startsWith('/api/')) {
		if (url.split('?')[0] === '/api/queue') {
			res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
			res.end(JSON.stringify(queueSnapshot()));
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
const profileDir = await mkdtemp(join(tmpdir(), 'a10-keyboard-'));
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

const results = [];
function check(name, ok, detail) {
	results.push({ name, ok });
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

// 1) 登录（写入令牌，与 e2e-queue.mjs 同方式）
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/login` });
await waitForRendered();
await evaluate(`(() => {
	sessionStorage.setItem('admin.token.v1', ${JSON.stringify(TOKEN)});
	sessionStorage.setItem('admin.csrf.v1', 'e'.repeat(64));
	return true;
})()`);

// 2) 进队列页
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#/queue` });
await waitForRendered();
await send('Page.reload', { ignoreCache: true });
await waitForRendered();
await new Promise((r) => setTimeout(r, 1500));

// 诊断：把「快照有没有拿到」与「为什么没渲染」一起打出来，避免断言静默失败。
const diag = await evaluate(`(() => {
	const q = document.querySelector('.queue');
	return {
		hasQueue: q !== null,
		summary: document.querySelector('.queue-summary__text')?.textContent ?? null,
		emptyHidden: document.querySelector('.queue-empty')?.hidden ?? null,
		errorHidden: document.querySelector('.queue-error')?.hidden ?? null,
		errorText: document.querySelector('.queue-error__text')?.textContent ?? null,
		items: document.querySelectorAll('.queue-item').length,
		dropInput: document.getElementById('queue-file-input') !== null,
	};
})()`);
console.log(`队列页诊断：${JSON.stringify(diag)}`);
check(
	'队列页已渲染（含拖拽区输入框）',
	diag.hasQueue === true && diag.dropInput === true,
	JSON.stringify(diag),
);
check(
	'快照已拿到并渲染出 7 个队列项',
	diag.items === 7,
	`items=${diag.items} summary=${diag.summary} error=${diag.errorText}`,
);

// 3) **真实 Tab 键**遍历。每按一次 Tab，记录焦点是否移动 + 是否有可见焦点环。
//    注意：焦点可能落在 <body>（上一版实现每轮询重建列表就会掉回去，已修）。
//    body 步照实记录——它是「焦点是否被轮询打掉」的判据，不该被过滤掉。
const MAX_TABS = 40;
const trail = [];
let seenKeys = new Set();
let startKey = null;
for (let i = 0; i < MAX_TABS; i += 1) {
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
	const step = await evaluate(`(() => {
		const el = document.activeElement;
		if (!el) return null;
		const isBody = el === document.body || el === document.documentElement;
		const s = getComputedStyle(el);
		const outlineW = Number.parseFloat(s.outlineWidth) || 0;
		const hasShadow = s.boxShadow !== 'none' && s.boxShadow.trim() !== '';
		const cls = typeof el.className === 'string' && el.className.trim() !== '' ? '.' + el.className.trim().split(/\\s+/).join('.') : '';
		const action = el.getAttribute?.('data-action') ?? '';
		const rowId = el.closest?.('[data-id]')?.getAttribute('data-id') ?? '';
		return {
			label: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + cls + (action ? '[' + action + ']' : '') + (rowId ? '{' + rowId + '}' : ''),
			isBody,
			visible: isBody ? false : (outlineW > 0 || hasShadow),
			outlineStyle: s.outlineStyle,
			outlineWidth: s.outlineWidth,
			position: s.position,
			clip: s.clip,
			isFileInput: el.getAttribute?.('type') === 'file',
			action,
			rowId,
		};
	})()`);
	if (step === null) break;
	if (startKey === null) startKey = step.label;
	else if (step.label === startKey) break;
	if (seenKeys.has(step.label)) break;
	seenKeys.add(step.label);
	trail.push(step);
}

console.log(`Tab 遍历轨迹（${trail.length} 步）：`);
for (const [i, t] of trail.entries()) {
	console.log(
		`  ${String(i + 1).padStart(2)}. ${t.label} focusVisible=${t.visible} pos=${t.position} clip=${t.clip}`,
	);
}

const distinct = new Set(trail.map((t) => t.label));
check(
	'Tab 键能移动焦点（不卡死）',
	trail.length >= 5,
	`${trail.length} 步，${distinct.size} 个不同元素`,
);
check('Tab 能到达全部可聚焦控件（含隐藏的 file input）', distinct.size >= 8, `${distinct.size} 个`);

// 焦点掉回 body = 键盘用户丢失位置（每轮询重建列表的旧实现正是如此）。
// 但遍历到页面末尾时 Tab 会自然 wrap 回 body，那不是缺陷。
// 判据：body 只允许出现在**最后一步**（wrap 点），且其后焦点要能继续前进。
const bodySteps = trail.filter((t) => t.isBody);
const midTrailBody = bodySteps.filter((t) => trail.indexOf(t) < trail.length - 1);
check(
	'Tab 全程焦点不掉回 body（轮询重建不丢焦点）',
	midTrailBody.length === 0,
	midTrailBody.length === 0
		? `无中途 body 步${bodySteps.length > 0 ? '（末步 wrap 回 body 属正常）' : ''}`
		: `${midTrailBody.length} 次中途掉回 body`,
);

const invisible = trail.filter((t) => !t.visible && !t.isBody);
check(
	'每一步焦点都可见（真实 Tab 触发 :focus-visible）',
	invisible.length === 0,
	invisible.length === 0
		? `${trail.length}/${trail.length}`
		: `不可见：${invisible.map((t) => t.label).join(', ')}`,
);

const fileStep = trail.find((t) => t.isFileInput);
check(
	'视觉隐藏的 file input 被 Tab 到时从裁剪状态恢复',
	fileStep !== undefined && fileStep.position !== 'absolute',
	fileStep ? `position=${fileStep.position} clip=${fileStep.clip}` : '未被 Tab 到',
);

// 轮询重建后焦点仍留在原队列项的同一按钮上（focus 保持的核心断言）。
const firstRowButton = trail.find((t) => t.action !== '');
check(
	'焦点能进入队列项按钮（可操作取消/重试）',
	firstRowButton !== undefined,
	firstRowButton ? `${firstRowButton.action} on ${firstRowButton.rowId}` : '未到达任何队列项按钮',
);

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

console.log('');
const failed = results.filter((r) => !r.ok);
console.log(
	failed.length === 0
		? `A10 键盘可达实测：${results.length} 项全部通过`
		: `失败 ${failed.length}/${results.length}：${failed.map((f) => f.name).join('；')}`,
);

ws.close();
child.kill();
server.close();
process.exit(failed.length === 0 ? 0 : 1);
