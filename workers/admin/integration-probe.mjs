// M1b 内容路由联调（主会话收尾用）——getPlatformProxy 起真 Miniflare 环境，
// 直接驱动 workers/admin 的 handleFetch；DEFENSE 绑定优先用 Miniflare 的
// service binding（defense dev 在 8799 运行时自动接上），接不上则退化为
// 本地 HTTP shim（仍然是真 Pyodide worker，只是换了一层传输）。
//
// 用法：node workers/admin/integration-probe.mjs
import { getPlatformProxy } from 'wrangler';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/[/\\]+$/, '');
const TOKEN = 'c20e3c65048696c1e5d465676b72bfd7';

const { env, dispose } = await getPlatformProxy({
	configPath: `${HERE}wrangler.toml`,
	persist: false,
});

// —— schema + 种子行（真 Miniflare D1）——
// 逐语句执行（按分号切）：Miniflare 的 DB.exec 对多语句串里的纯注释块报错，
// 而 wrangler d1 migrations apply 走的是另一条代码路径——这里不求等价，
// 只求在探测脚本里把同一份 DDL 可靠地建起来。
const schema = readFileSync(`${REPO}/migrations/0001_init.sql`, 'utf8')
	.split('\n')
	.filter((line) => !line.trim().startsWith('--'))
	.join('\n');
for (const statement of schema.split(';')) {
	if (statement.trim().length === 0) continue;
	await env.DB.prepare(statement).run();
}
await env.DB.prepare(
	`INSERT INTO articles (id, collection, title, date, type, summary, body, publish, draft, cover_key, source, created_at, updated_at)
	 VALUES ('smoke-a', 'notes', '联调合成文章', '2026-10-01', 'note', '合成摘要。', '合成正文，见 [[另一篇]]。', 1, 0, NULL, NULL, '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')`,
).run();
await env.DB.prepare(
	`INSERT INTO articles (id, collection, title, date, type, summary, body, publish, draft, cover_key, source, created_at, updated_at)
	 VALUES ('smoke-private', 'notes', '联调私有篇', '2026-10-01', 'note', '合成摘要。', '私有合成正文。', 0, 0, NULL, NULL, '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')`,
).run();
console.log('① schema + 种子行就绪');

// —— DEFENSE：优先 service binding，退化本地 HTTP shim ——
let defense;
if (env.DEFENSE && typeof env.DEFENSE.fetch === 'function') {
	defense = env.DEFENSE;
	console.log('② DEFENSE = Miniflare service binding');
} else {
	const base = 'http://127.0.0.1:8799';
	defense = {
		fetch: async (input, init) => {
			const path = String(input).replace(/^https?:\/\/[^/]+/, '');
			return fetch(`${base}${path}`, {
				...init,
				headers: { ...(init?.headers ?? {}), 'content-type': 'application/json' },
			});
		},
	};
	console.log('② DEFENSE = 本地 HTTP shim → 8799（真 Pyodide worker）');
}

const worker = await import('./index.ts').catch(async () => {
	// --experimental-strip-types 由外层 node 标志提供；直接 import ESM TS 需要标志
	throw new Error('请用 node --experimental-strip-types 运行');
});

const fullEnv = { ...env, DEFENSE: defense, ADMIN_TOKEN: TOKEN };

async function freshCsrf() {
	const r = await call('POST', '/api/login', undefined, { auth: true });
	return r.body?.csrfToken ?? null;
}

async function call(method, path, body, { auth = true, csrf = null } = {}) {
	const headers = { Origin: 'http://127.0.0.1:8787' };
	if (auth) headers.Authorization = `Bearer ${TOKEN}`;
	if (csrf) headers['X-CSRF-Token'] = csrf;
	const res = await worker.handleFetch(
		new Request(`http://127.0.0.1:8787${path}`, {
			method,
			headers,
			...(body !== undefined ? { body: JSON.stringify(body) } : {}),
		}),
		fullEnv,
	);
	const text = await res.text();
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch {
		parsed = text;
	}
	return { status: res.status, body: parsed };
}

// —— 序列 ——
const login = await call('POST', '/api/login', undefined, { auth: true });
const csrf = login.body?.csrfToken;
console.log('③ 登录:', login.status, csrf ? 'CSRF 已签发' : '无 CSRF');

const list = await call('GET', '/api/content');
console.log(
	'④ 内容列表:',
	list.status,
	JSON.stringify(list.body?.items?.map((i) => [i.id, i.publish]) ?? list.body),
);

const updatedAt = list.body.items.find((i) => i.id === 'smoke-a').updatedAt;
const clean = await call(
	'POST',
	'/api/content/update',
	{
		id: 'smoke-a',
		title: '联调合成文章（改）',
		date: '2026-10-01',
		type: 'note',
		summary: '改后摘要。',
		tags: ['联调'],
		body: '改后正文，不再引用任何双链。',
		publish: true,
		draft: false,
		expectedUpdatedAt: updatedAt,
	},
	{ csrf: await freshCsrf() },
);
console.log('⑤ 干净更新:', clean.status, JSON.stringify(clean.body));

const dirty = await call(
	'POST',
	'/api/content/update',
	{
		id: 'smoke-a',
		title: 'x',
		date: '2026-10-01',
		type: 'note',
		summary: 'x',
		tags: [],
		body: '访问 svc.internal 与 10.1.2.3（合成脏样本）',
		publish: true,
		draft: false,
		expectedUpdatedAt: clean.body.updatedAt,
	},
	{ csrf: await freshCsrf() },
);
console.log('⑥ 敏感更新(应 422 E_SCAN):', dirty.status, JSON.stringify(dirty.body));

const stale = await call(
	'POST',
	'/api/content/update',
	{
		id: 'smoke-a',
		title: 'x',
		date: '2026-10-01',
		type: 'note',
		summary: 'x',
		tags: [],
		body: '干净正文。',
		publish: true,
		draft: false,
		expectedUpdatedAt: '2020-01-01T00:00:00Z',
	},
	{ csrf: await freshCsrf() },
);
console.log('⑦ 过期 updatedAt(应 409 E_CONFLICT):', stale.status, JSON.stringify(stale.body));

const washout = await call(
	'POST',
	'/api/content/update',
	{
		id: 'smoke-private',
		title: 'x',
		date: '2026-10-01',
		type: 'note',
		summary: 'x',
		tags: [],
		body: '干净正文。',
		publish: true,
		draft: false,
	},
	{ csrf: await freshCsrf() },
);
console.log('⑧ 未知来源洗白(应 403 E_POLICY):', washout.status, JSON.stringify(washout.body));

const importDisabled = await call('POST', '/api/content/import', { requests: [] }, { csrf });
console.log('⑨ 远程导入(应禁用):', importDisabled.status, JSON.stringify(importDisabled.body));

const revs = await env.DB.prepare('SELECT COUNT(*) AS n FROM revisions').first();
console.log('⑩ revisions 行数(应 ≥1):', revs.n);

await dispose();
