// A04 验收脚本：headless 验证路由守卫、令牌存储、错误归一化。
// 用最小 DOM 桩跑真实模块（非重写的复刻）——扩展名省略的 import 由
// resolve hook 解析成 .ts，模拟浏览器 bundler 的行为。
// 运行：node --experimental-strip-types --import ./resolve-ts-hook.mjs verify-guard.mjs

import assert from 'node:assert/strict';

// ---------- DOM 桩 ----------
class ClassList {
	constructor() {
		this._set = new Set();
	}
	add(...names) {
		names.forEach((n) => this._set.add(n));
	}
	remove(...names) {
		names.forEach((n) => this._set.delete(n));
	}
	contains(n) {
		return this._set.has(n);
	}
}

class StubElement {
	constructor(tag) {
		this.tagName = String(tag).toUpperCase();
		this.children = [];
		this.attributes = {};
		this._text = '';
		this.hidden = false;
		this.disabled = false;
		this.className = '';
		this.classList = new ClassList();
		this.style = {};
		this.listeners = {};
		this.parentNode = null;
		this.value = '';
	}
	get textContent() {
		// 真实 DOM 的 textContent 聚合所有后代文本；桩保持同语义，
		// 否则「父元素读不到子节点写入的文案」会造出假失败。
		if (this._text !== '') {
			return this._text;
		}
		return this.children.map((c) => c.textContent).join('');
	}
	set textContent(v) {
		this._text = String(v);
		this.children = [];
	}
	set innerHTML(v) {
		throw new Error('验收桩禁止 innerHTML：视图必须走 textContent');
	}
	setAttribute(name, value) {
		this.attributes[name] = String(value);
		// 反映 hidden/contenteditable 等布尔属性到属性上，让断言能按属性判定。
		if (name === 'hidden') {
			this.hidden = true;
		}
	}
	removeAttribute(name) {
		delete this.attributes[name];
		if (name === 'hidden') {
			this.hidden = false;
		}
	}
	getAttribute(name) {
		return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
	}
	append(...nodes) {
		nodes.forEach((n) => {
			n.parentNode = this;
			this.children.push(n);
		});
	}
	replaceChildren(...nodes) {
		this.children.forEach((c) => (c.parentNode = null));
		this.children = [];
		nodes.forEach((n) => {
			n.parentNode = this;
			this.children.push(n);
		});
	}
	addEventListener(type, fn) {
		(this.listeners[type] ??= []).push(fn);
	}
	removeEventListener(type, fn) {
		this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn);
	}
	dispatch(type, event) {
		(this.listeners[type] ?? []).forEach((f) => f(event));
	}
	focus() {
		this.focused = true;
	}
	// 查询辅助：深度优先找后代
	find(pred) {
		for (const c of this.children) {
			if (pred(c)) return c;
			const deep = c.find?.(pred);
			if (deep) return deep;
		}
		return null;
	}
	descendants() {
		const out = [];
		const walk = (n) => n.children.forEach((c) => (out.push(c), walk(c)));
		walk(this);
		return out;
	}
}

class StubStorage {
	constructor(label) {
		this.label = label;
		this.map = new Map();
	}
	getItem(k) {
		return this.map.has(k) ? this.map.get(k) : null;
	}
	setItem(k, v) {
		this.map.set(k, String(v));
	}
	removeItem(k) {
		this.map.delete(k);
	}
	get length() {
		return this.map.size;
	}
	key(i) {
		return [...this.map.keys()][i];
	}
}

function makeEnv({ hash }) {
	const app = new StubElement('div');
	const doc = {
		getElementById: (id) => (id === 'app' ? app : null),
		createElement: (t) => new StubElement(t),
		createTextNode: (t) => {
			const n = new StubElement('#text');
			n.textContent = t;
			return n;
		},
		body: new StubElement('body'),
	};
	const win = {
		location: { hash, assign: () => {} },
		addEventListener: () => {},
		removeEventListener: () => {},
	};
	globalThis.document = doc;
	globalThis.window = win;
	globalThis.sessionStorage = new StubStorage('session');
	globalThis.localStorage = new StubStorage('local');
	// token-store 走 window.sessionStorage，必须指向同一个桩对象。
	win.sessionStorage = globalThis.sessionStorage;
	win.localStorage = globalThis.localStorage;
	return { app, win, doc };
}

// ---------- 被测模块（真实源码） ----------
const tokenStore = await import('./src/token-store.ts');
const routerMod = await import('./src/router.ts');
const apiError = await import('./src/api-error.ts');
const loginView = await import('./src/LoginView.ts');
const queueView = await import('./src/QueueView.ts');

let passed = 0;
function ok(name) {
	passed++;
	console.log('  PASS ' + name);
}

const ROUTES = () => [
	{ path: '/login', authed: false, render: loginView.renderLogin },
	{ path: '/queue', authed: true, render: queueView.renderQueue },
];

// ===== 1. 令牌存储：只进 sessionStorage，绝不进 localStorage =====
{
	makeEnv({ hash: '#/login' });
	sessionStorage.map.clear();
	localStorage.map.clear();

	tokenStore.setToken('t0ken-abc');
	assert.equal(tokenStore.getToken(), 't0ken-abc');
	assert.equal(sessionStorage.getItem('admin.token.v1'), 't0ken-abc');
	assert.equal(localStorage.length, 0, 'localStorage 必须为空');
	ok('token 写入 sessionStorage，localStorage 零写入');

	assert.equal(tokenStore.hasToken(), true);
	tokenStore.clearToken();
	assert.equal(tokenStore.getToken(), null);
	assert.equal(sessionStorage.getItem('admin.token.v1'), null);
	assert.equal(tokenStore.hasToken(), false);
	ok('clearToken 清除会话令牌');

	tokenStore.setToken('');
	assert.equal(tokenStore.getToken(), null, '空串按无令牌处理');
	ok('空字符串不落盘');

	// sessionStorage 抛异常（隐私模式）→ 内存兜底，不得崩溃
	const goodSession = globalThis.sessionStorage;
	globalThis.sessionStorage = {
		getItem() {
			throw new Error('SecurityError');
		},
		setItem() {
			throw new Error('SecurityError');
		},
		removeItem() {
			throw new Error('SecurityError');
		},
	};
	tokenStore.setToken('fallback-token');
	assert.equal(tokenStore.getToken(), 'fallback-token', 'storage 禁用时回退内存');
	tokenStore.clearToken();
	assert.equal(tokenStore.getToken(), null, '内存兜底也被清掉');
	globalThis.sessionStorage = goodSession;
	ok('sessionStorage 不可用时内存兜底且可清除');
}

// ===== 2. 路由守卫：未带 token 访问受保护路由 → 跳登录，root 保持空 =====
{
	const { win } = makeEnv({ hash: '#/queue' });
	const root = new StubElement('div');
	const router = routerMod.createRouter(root, ROUTES());
	router.start();

	assert.equal(win.location.hash, '#/login?next=%2Fqueue', '守卫必须带 next 跳登录');
	assert.equal(root.children.length, 0, '守卫命中时 root 不得渲染任何节点');
	ok('未登录访问 /queue → 跳登录页且半页未渲染');

	assert.equal(typeof routerMod.navigate, 'function');
	ok('navigate 出口已导出（视图跳转唯一通道）');
}

// ===== 3. 登录后访问登录页 → 送去默认落地页 =====
{
	const { win } = makeEnv({ hash: '#/login' });
	tokenStore.setToken('valid-token');

	const root = new StubElement('div');
	const router = routerMod.createRouter(root, ROUTES());
	router.start();
	assert.equal(win.location.hash, '#/queue', '已登录访问登录页应跳去默认落地页');
	ok('已登录访问 /login → 跳 /queue');
}

// ===== 4. 带 token 访问受保护路由 → 正常渲染 =====
{
	const { win } = makeEnv({ hash: '#/queue' });
	tokenStore.setToken('valid-token');

	const root = new StubElement('div');
	const router = routerMod.createRouter(root, ROUTES());
	router.start();
	assert.equal(root.children.length, 1, '已登录应渲染队列页');
	assert.equal(win.location.hash, '#/queue', 'hash 不得被改写');
	const title = root.descendants().find((n) => n.textContent === '上传队列');
	assert.ok(title, '应渲染队列页标题');
	ok('已登录访问 /queue → 正常渲染队列页');
}

// ===== 5. 登录页结构与可访问性 =====
{
	makeEnv({ hash: '#/login' });
	const root = new StubElement('div');
	loginView.renderLogin(root, { next: '/queue' });

	const all = root.descendants();
	const label = all.find((n) => n.tagName === 'LABEL');
	const input = all.find((n) => n.tagName === 'INPUT');
	assert.ok(label && input);
	assert.equal(label.getAttribute('for'), input.getAttribute('id'), 'label 必须 for 绑定 input');
	assert.equal(input.getAttribute('type'), 'password', '令牌输入必须是 password 型');
	assert.equal(input.getAttribute('autocomplete'), 'off', '不得让浏览器记住令牌');
	ok('label/input 绑定 + password + autocomplete=off');

	const alert = all.find((n) => n.getAttribute('role') === 'alert');
	assert.ok(alert, '错误区必须存在');
	assert.equal(alert.getAttribute('hidden'), '', '错误区默认隐藏');
	ok('错误区 role=alert 且默认隐藏');

	const button = all.find((n) => n.tagName === 'BUTTON');
	assert.equal(button.getAttribute('type'), 'submit');
	ok('提交按钮 type=submit（表单语义提交）');
}

// ===== 6. 登录失败：脱敏错误 + 不回显令牌 + 输入框清空 =====
{
	makeEnv({ hash: '#/login' });
	sessionStorage.map.clear();
	localStorage.map.clear();

	const root = new StubElement('div');
	loginView.renderLogin(root, { next: '/queue' });
	const input = root.descendants().find((n) => n.tagName === 'INPUT');
	const alert = root.descendants().find((n) => n.getAttribute('role') === 'alert');
	const form = root.descendants().find((n) => n.tagName === 'FORM');
	const submitButton = root.descendants().find((n) => n.tagName === 'BUTTON');

	input.value = 'SECRET-TOKEN-12345';

	globalThis.fetch = async () => ({
		ok: false,
		status: 401,
		json: async () => ({ code: 'E_AUTH', message: '令牌无效或已过期。' }),
	});

	form.dispatch('submit', { preventDefault() {} });
	await new Promise((r) => setTimeout(r, 30));

	assert.equal(alert.hidden, false, '失败应展示错误区');
	assert.equal(alert.textContent, '令牌无效或已过期。', '应显示服务端脱敏文案');
	assert.equal(input.value, '', '失败后输入框必须清空（不回显令牌）');
	assert.equal(sessionStorage.length, 0, '失败不得写入令牌');
	assert.equal(localStorage.length, 0, '失败不得写入令牌');
	assert.ok(!alert.textContent.includes('SECRET'), '错误文案不得含令牌');
	ok('登录失败 → 脱敏错误 + 输入框清空 + 不落令牌');

	assert.equal(submitButton.disabled, false, '失败后按钮应恢复可点');
	assert.equal(submitButton.textContent, '进入管理端');
	ok('失败后提交按钮恢复可用');
}

// ===== 7. 登录成功：写入 sessionStorage 并跳 next =====
{
	const { win } = makeEnv({ hash: '#/login?next=%2Fqueue' });
	sessionStorage.map.clear();
	localStorage.map.clear();

	const root = new StubElement('div');
	loginView.renderLogin(root, { next: '/queue' });
	const input = root.descendants().find((n) => n.tagName === 'INPUT');
	const form = root.descendants().find((n) => n.tagName === 'FORM');
	input.value = 'GOOD-TOKEN';

	globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

	form.dispatch('submit', { preventDefault() {} });
	await new Promise((r) => setTimeout(r, 30));

	assert.equal(sessionStorage.getItem('admin.token.v1'), 'GOOD-TOKEN', '成功应写入 sessionStorage');
	assert.equal(localStorage.length, 0, 'localStorage 仍须为空');
	assert.equal(win.location.hash, '#/queue', '成功后跳 next');
	ok('登录成功 → 令牌入 sessionStorage + 跳 next');
}

// ===== 8. next 参数净化：外部 URL 不得成为跳转目标 =====
{
	const { win } = makeEnv({ hash: '#/login?next=https%3A%2F%2Fevil.example%2Fsteal' });
	sessionStorage.map.clear();

	const root = new StubElement('div');
	const router = routerMod.createRouter(root, ROUTES());
	router.start();
	assert.ok(!win.location.hash.includes('evil.example'), '恶意 next 不得被回显进 hash');
	ok('开放式重定向防护：非站内 next 被丢弃');
}

// ===== 9. 错误归一化 =====
{
	const e1 = apiError.toApiError({ code: 'E_SCAN', message: '扫描命中 1 处规则。' });
	assert.equal(e1.code, 'E_SCAN');
	assert.equal(e1.message, '扫描命中 1 处规则。');

	const e2 = apiError.toApiError({ code: 'NOT_A_CODE', message: 'x' });
	assert.equal(e2.code, 'E_UNKNOWN', '未知错误码归一');

	const e3 = apiError.toApiError(null);
	assert.equal(e3.code, 'E_UNKNOWN');
	assert.ok(e3.message.length > 0, '兜底文案非空');

	const e4 = apiError.toApiError({ code: 'E_AUTH' });
	assert.equal(e4.message, apiError.MALFORMED_ERROR_MESSAGE, '缺 message 用兜底');
	ok('错误归一化：已知码透传 / 未知归一 / 缺字段兜底');
}

console.log('\nA04 headless 验收：' + passed + ' 项全部通过');
