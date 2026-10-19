/**
 * Workers 侧对等测试（M1a）——用 getPlatformProxy 起**真实本地 KV + D1**，直接驱动
 * handleFetch（无需起 workerd 打包整包，也不必连真 Cloudflare）。
 *
 * 覆盖（交付物 7）：
 *   - 判序：无令牌 401 先于路由；
 *   - KV 锁定期：错 5 次锁 15 分钟（注入时钟），到期解锁；
 *   - 限流 429（login 级 5/分钟）；
 *   - CSRF + 同源：写操作缺 token / 跨源 → 403；
 *   - 状态机非法迁移 E_STATE；
 *   - 审计落行（upload / publish）；
 *   - 六态推进 + 发布写 D1 articles。
 *
 * 隔离：每个用例前清空 D1 表与 KV 锁定期键；限流/会话按唯一 IP 隔离，避免相互污染。
 * fixture 一律合成数据（AGENTS.md 铁律 4）。
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

import { getPlatformProxy } from 'wrangler';

import { handleFetch } from './index.ts';
import { AuthGuard } from './auth.ts';
import { UploadQueue } from './queue.ts';
import type { Env } from './env.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = resolve(HERE, 'wrangler.toml');
const MIGRATIONS_PATH = resolve(HERE, '../../migrations/0001_init.sql');

/** 形态合法的固定令牌（32 位小写十六进制）。 */
const TOKEN = 'deadbeef'.repeat(4);

/** admin 的同源基准（与 security.ts 默认白名单 localhost:8787 一致）。 */
const ORIGIN = 'http://127.0.0.1:8787';

// --- getPlatformProxy 类型（最小，仅测试用） ---
interface ProxyShape {
	env: { SESSIONS: Env['SESSIONS']; DB: Env['DB'] };
	dispose(): Promise<void>;
}

let proxy: ProxyShape;
let ipSeq = 0;

/** 每个请求一个唯一客户端 IP，隔离限流计数。 */
function nextIp(): string {
	ipSeq += 1;
	return `10.0.${Math.floor(ipSeq / 250) % 250}.${ipSeq % 250}`;
}

/** 应用 migrations/0001_init.sql（去行注释后按 ; 拆分，逐条 run；IF NOT EXISTS 幂等）。 */
async function applyMigrations(db: Env['DB']): Promise<void> {
	const raw = readFileSync(MIGRATIONS_PATH, 'utf8');
	const noComments = raw
		.split('\n')
		.filter((line) => !line.trim().startsWith('--'))
		.join('\n');
	for (const stmt of noComments
		.split(';')
		.map((s) => s.trim())
		.filter((s) => s.length > 0)) {
		await db.prepare(stmt).run();
	}
}

/** 清空 D1 表 + KV 锁定期键，隔离用例。 */
async function reset(): Promise<void> {
	const db = proxy.env.DB;
	for (const table of ['queue_items', 'articles', 'article_tags', 'audit', 'revisions']) {
		await db.prepare(`DELETE FROM ${table}`).run();
	}
	await proxy.env.SESSIONS.delete('auth:v1');
}

/** 构造测试 env：真实 KV/D1 + 桩 ASSETS + 可注入令牌/时钟。 */
function makeEnv(overrides: Partial<Env> = {}): Env {
	return {
		SESSIONS: proxy.env.SESSIONS,
		DB: proxy.env.DB,
		// 防线 service binding 的测试桩：返回「零命中 + 恒等转换」的最小形状。
		// 真防线的对等证据在 defense.test.py（字节对等）与 smoke.mjs（真 Worker 冒烟）。
		DEFENSE: {
			fetch: async () =>
				new Response(
					JSON.stringify({
						allowed: true,
						reason: 'test-stub',
						findings: [],
						count: 0,
						text: '',
						errors: [],
						ok: true,
					}),
					{
						headers: { 'content-type': 'application/json' },
					},
				),
		},
		ASSETS: { fetch: async () => new Response('', { status: 404 }) },
		ADMIN_TOKEN: TOKEN,
		...overrides,
	};
}

/** 可控时钟（毫秒）。 */
function clock(start = 1_000_000): { now: () => number; advance: (ms: number) => void } {
	let t = start;
	return { now: () => t, advance: (ms: number) => (t += ms) };
}

/** 登录换取 csrfToken。 */
async function login(env: Env, ip: string): Promise<string> {
	const res = await handleFetch(
		new Request('https://worker/api/login', {
			method: 'POST',
			headers: { authorization: `Bearer ${TOKEN}`, 'CF-Connecting-IP': ip },
		}),
		env,
	);
	assert.equal(res.status, 200);
	const body = (await res.json()) as { csrfToken: string };
	return body.csrfToken;
}

/** 带齐 鉴权 + 同源 + CSRF 的写请求。 */
function writeRequest(url: string, csrf: string, ip: string, init: RequestInit = {}): Request {
	return new Request(url, {
		...init,
		headers: {
			authorization: `Bearer ${TOKEN}`,
			origin: ORIGIN,
			'x-csrf-token': csrf,
			'CF-Connecting-IP': ip,
			...(init.headers as Record<string, string> | undefined),
		},
	});
}

/** 构造含单张合成 md 的 multipart 表单（可带 draft JSON 字段）。 */
function uploadForm(
	fileName: string,
	text: string,
	draft?: unknown,
): { body: Blob; contentType: string } {
	const boundary = '----M1aTestBoundary';
	const parts: Buffer[] = [];
	if (draft !== undefined) {
		parts.push(
			Buffer.from(
				`--${boundary}\r\nContent-Disposition: form-data; name="draft"\r\n\r\n${JSON.stringify(draft)}\r\n`,
			),
		);
	}
	parts.push(
		Buffer.from(
			`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${fileName}"\r\nContent-Type: text/markdown\r\n\r\n`,
		),
		Buffer.from(text, 'utf8'),
		Buffer.from(`\r\n--${boundary}--\r\n`),
	);
	// 包成 Blob：Node Buffer/Uint8Array 的泛型缓冲类型与 DOM BodyInit 联盟有摩擦，
	// Blob 是稳定 BodyInit，multipart 字节原样进请求体。
	return {
		body: new Blob([Buffer.concat(parts)]),
		contentType: `multipart/form-data; boundary=${boundary}`,
	};
}

before(async () => {
	proxy = (await getPlatformProxy({
		configPath: CONFIG_PATH,
		persist: false,
	})) as unknown as ProxyShape;
	await applyMigrations(proxy.env.DB);
	await reset();
});

after(async () => {
	await proxy?.dispose();
});

// ============================================================ 鉴权锁定期（KV + 注入时钟）

test('KV 锁定期：错 5 次锁 15 分钟，注入时钟到期解锁', async () => {
	const c = clock();
	const guard = new AuthGuard(proxy.env.SESSIONS, TOKEN, c.now);

	// 前 4 次错误：invalid，未锁。
	for (let i = 1; i <= 4; i += 1) {
		const r = await guard.verifyHeader('Bearer wrong');
		assert.equal(r.ok, false);
		assert.equal(r.reason, 'invalid', `第 ${i} 次应 invalid`);
	}
	// 第 5 次：即刻锁定。
	const fifth = await guard.verifyHeader('Bearer wrong');
	assert.equal(fifth.ok, false);
	assert.equal(fifth.reason, 'locked');
	assert.ok(fifth.retryAfterMs > 0 && fifth.retryAfterMs <= 15 * 60 * 1000);

	// 锁定期内：即使带正确令牌也 locked（不看令牌）。
	const duringLock = await guard.verifyHeader(`Bearer ${TOKEN}`);
	assert.equal(duringLock.reason, 'locked');

	// 推进时钟过 15 分钟：解锁，正确令牌放行。
	c.advance(15 * 60 * 1000 + 1);
	const afterUnlock = await guard.verifyHeader(`Bearer ${TOKEN}`);
	assert.deepEqual(afterUnlock, { ok: true, reason: 'ok', retryAfterMs: 0 });
});

// ============================================================ 判序：无令牌 401 先于路由

test('判序：无令牌访问已登记路由 → 401（先于路由/404 判定）', async () => {
	const res = await handleFetch(
		new Request('https://worker/api/queue', {
			method: 'GET',
			headers: { 'CF-Connecting-IP': nextIp() },
		}),
		makeEnv(),
	);
	assert.equal(res.status, 401);
	const body = (await res.json()) as { error: { code: string } };
	assert.equal(body.error.code, 'E_AUTH');
});

test('判序：错令牌 → 401，响应体不回显令牌', async () => {
	const res = await handleFetch(
		new Request('https://worker/api/queue', {
			headers: { authorization: '<SECRET_40d7d76b>', 'CF-Connecting-IP': nextIp() },
		}),
		makeEnv(),
	);
	assert.equal(res.status, 401);
	const text = await res.text();
	assert.ok(!text.includes('cafebabe'), '响应体不得回显候选令牌');
});

// ============================================================ 限流 429（login 级）

test('限流：login 级 5 次/分钟，第 6 次 429 + Retry-After', async () => {
	await reset();
	const env = makeEnv();
	const ip = nextIp();
	for (let i = 1; i <= 5; i += 1) {
		const res = await handleFetch(
			new Request('https://worker/api/login', {
				method: 'POST',
				headers: { authorization: `Bearer ${TOKEN}`, 'CF-Connecting-IP': ip },
			}),
			env,
		);
		assert.equal(res.status, 200, `第 ${i} 次应 200`);
	}
	const sixth = await handleFetch(
		new Request('https://worker/api/login', {
			method: 'POST',
			headers: { authorization: `Bearer ${TOKEN}`, 'CF-Connecting-IP': ip },
		}),
		env,
	);
	assert.equal(sixth.status, 429);
	assert.ok(sixth.headers.get('Retry-After') !== null, '429 应带 Retry-After');
	const body = (await sixth.json()) as { error: { code: string } };
	assert.equal(body.error.code, 'E_QUEUE_FULL');
});

// ============================================================ CSRF + 同源

test('CSRF + 同源：写操作缺 token → 403，跨源 → 403，齐备 → 201', async () => {
	await reset();
	const env = makeEnv();
	const ip = nextIp();
	const csrf = await login(env, ip);
	const form = uploadForm('note.md', '# 标题\n\n正文。');

	// 缺 CSRF → 403。
	const noCsrf = await handleFetch(
		new Request('https://worker/api/upload', {
			method: 'POST',
			headers: {
				authorization: `Bearer ${TOKEN}`,
				origin: ORIGIN,
				'CF-Connecting-IP': ip,
				'content-type': form.contentType,
			},
			body: form.body,
		}),
		env,
	);
	assert.equal(noCsrf.status, 403);

	// 跨源（带 CSRF 但 Origin 不在白名单）→ 403。
	const crossOrigin = await handleFetch(
		new Request('https://worker/api/upload', {
			method: 'POST',
			headers: {
				authorization: `Bearer ${TOKEN}`,
				origin: 'http://evil.example',
				'x-csrf-token': csrf,
				'CF-Connecting-IP': ip,
				'content-type': form.contentType,
			},
			body: form.body,
		}),
		env,
	);
	assert.equal(crossOrigin.status, 403);

	// 齐备（同源 + CSRF）→ 201。注意 CSRF 一次性，上面两次失败未消耗它。
	const ok = await handleFetch(
		writeRequest('https://worker/api/upload', csrf, ip, {
			method: 'POST',
			headers: { 'content-type': form.contentType },
			body: form.body,
		}),
		env,
	);
	assert.equal(ok.status, 201);
});

// ============================================================ 状态机非法迁移 E_STATE

test('状态机：非法迁移 / 取消 ready / 重试非 failed → E_STATE', async () => {
	await reset();
	const queue = new UploadQueue(proxy.env.DB, () => new Date(1_000_000));
	const [item] = await queue.enqueue([
		{ originalName: 'n.md', storedName: 's', size: 3, extension: 'md', body: 'x' },
	]);
	assert.ok(item);

	// 直接把状态推到 ready（跳过中间态走合法迁移序列）。
	await queue.transition(item.id, 'pending', 'validating');
	await queue.transition(item.id, 'validating', 'scanning');
	await queue.transition(item.id, 'scanning', 'converting');
	await queue.transition(item.id, 'converting', 'ready');

	// 非法：ready → converting（逆流/跳步，不在合法表）。
	await assert.rejects(
		() => queue.transition(item.id, 'ready', 'converting'),
		/e_?STATE|非法状态迁移/i,
	);
	// 取消 ready → 拒（仅 ready 之前可取消）。
	await assert.rejects(() => queue.cancel(item.id), /不可取消/i);
	// 重试非 failed → 拒。
	await assert.rejects(() => queue.retry(item.id), /不可重试/i);

	// 合法出口仍可用：ready → published。
	const published = await queue.transition(item.id, 'ready', 'published');
	assert.equal(published.stage, 'published');
});

// ============================================================ 审计落行 + 六态推进 + 发布写 D1

test('上传 → 六态推进到 ready → 发布写 articles + 审计行', async () => {
	await reset();
	const env = makeEnv();
	const ip = nextIp();
	const csrf = await login(env, ip);

	const draft = {
		title: '合成笔记',
		date: '2026-10-01',
		type: 'note',
		summary: '一篇用于测试的合成摘要。',
		tags: ['test'],
		publish: true,
		draft: false,
		reviewed: true,
		slug: 'synthetic-note',
		route: '/notes/synthetic-note',
		source: '10_Skill/合成笔记.md',
	};
	const form = uploadForm(
		'note.md',
		'---\ntitle: "合成笔记"\ndate: 2026-10-01\ntype: note\nsummary: "x"\ntags: ["test"]\npublish: false\ndraft: true\n---\n\n# 合成笔记\n\n正文。',
		draft,
	);

	const uploaded = await handleFetch(
		writeRequest('https://worker/api/upload', csrf, ip, {
			method: 'POST',
			headers: { 'content-type': form.contentType },
			body: form.body,
		}),
		env,
	);
	assert.equal(uploaded.status, 201);
	const uploadBody = (await uploaded.json()) as { accepted: { id: string; stage: string }[] };
	assert.equal(uploadBody.accepted.length, 1);
	const itemId = uploadBody.accepted[0].id;

	// 上传后即时推进（写入时推进）：经 GET /api/queue 看快照，应已到 ready
	// （validating/scanning/converting 均 no-op/占位放行）。
	const csrfQ = await login(env, nextIp());
	const snap = await handleFetch(
		new Request('https://worker/api/queue', {
			headers: { authorization: `Bearer ${TOKEN}`, origin: ORIGIN, 'CF-Connecting-IP': nextIp() },
		}),
		env,
	);
	const snapBody = (await snap.json()) as { state: { items: { id: string; stage: string }[] } };
	const snapItem = snapBody.state.items.find((it) => it.id === itemId);
	assert.equal(snapItem?.stage, 'ready');
	void csrfQ;

	// 审计：upload success 行已落。
	const auditRows = await env.DB.prepare(
		"SELECT operation, outcome FROM audit WHERE operation = 'upload'",
	).all<{ operation: string; outcome: string }>();
	assert.ok(
		(auditRows.results ?? []).some((r) => r.outcome === 'success'),
		'应有 upload success 审计行',
	);

	// 发布。
	const csrf2 = await login(env, nextIp());
	const pub = await handleFetch(
		writeRequest('https://worker/api/publish', csrf2, ip, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ids: [uploadBody.accepted[0].id] }),
		}),
		env,
	);
	assert.equal(pub.status, 200);
	const pubBody = (await pub.json()) as { published: string[]; failed: unknown[] };
	assert.deepEqual(pubBody.published, [uploadBody.accepted[0].id]);
	assert.equal(pubBody.failed.length, 0);

	// D1 articles 落行（id = slug，publish=1，body 已剥 frontmatter）。
	const article = await env.DB.prepare(
		'SELECT id, collection, publish, body FROM articles WHERE id = ?',
	)
		.bind('synthetic-note')
		.first<{ id: string; collection: string; publish: number; body: string }>();
	assert.ok(article, 'articles 应落行');
	assert.equal(article.collection, 'notes');
	assert.equal(article.publish, 1);
	assert.ok(!article.body.includes('title:'), 'body 不应含 frontmatter');

	// 队列项已转 published。
	const task = await new UploadQueue(env.DB, () => new Date()).get(uploadBody.accepted[0].id);
	assert.equal(task?.stage, 'published');

	// 审计：publish success 行已落。
	const pubAudit = await env.DB.prepare(
		"SELECT operation FROM audit WHERE operation = 'publish'",
	).all<{ operation: string }>();
	assert.ok((pubAudit.results ?? []).length >= 1, '应有 publish 审计行');
});
