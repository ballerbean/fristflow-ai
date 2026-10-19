/**
 * index.ts 单测（A03 交付物 3；A06 扩展中间件链；A14 接入业务路由后的集成覆盖）。
 *
 * 三组：
 *   A. **真实 HTTP 集成**：绑 127.0.0.1:0（随机空闲端口），用 fetch 打通
 *      「登录握手 / 无令牌 401 / 未知路径 404 / 业务路由真实可达 / 锁定」。
 *   B. **假请求单测**：handleRequest 直接驱动，精确命中「非环回 → 403」这条
 *      真实 socket 测不到的支路（本地连接恒为环回）。
 *   C. **A06 三道闸集成**（真实 HTTP）：登录响应下发 CSRF token、写操作必须
 *      携带、跨源被拒、限流 429。这里用**真实 fetch** 而不是假请求，
 *      因为三道闸的价值恰在「浏览器形态的请求」上——Origin 头由浏览器自动加，
 *      假请求容易漏掉真实报文里的细节（如头名大小写）。
 *
 * 隔离（A14 起）：`startAdminServer` 默认会落 `.staging/` 与 `data/audit/`。
 * 本文件的 `withServer` 一律注入临时 staging 目录、关队列持久化、审计只进内存、
 * 并把队列阶段处理器覆盖为 no-op——从而把「路由接线」这件事与「A08/A09 的
 * Python 防线与文件系统」隔离开（后两者由各自的 *.test.ts 覆盖）。
 *
 * 时钟：集成用例中锁定断言只检查「第 5 次即锁」，不等待 15 分钟——
 * 断言的是锁定被触发（Retry-After 出现），窗口推进由 auth.test.ts 的注入时钟覆盖。
 *
 * fixture 一律合成数据（AGENTS.md 铁律 4）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AuthGuard } from './auth.ts';
import { AuditLog } from './audit.ts';
import {
	LOGIN_PATH,
	UPLOAD_DRAFT_FIELD,
	handleRequest,
	startAdminServer,
	startupBanner,
	TOKEN_BANNER,
	type AdminWiring,
} from './index.ts';
import { UploadQueue } from './queue.ts';
import type { StageHandler } from './queue.ts';
import type { ManifestDraft, Stage } from '../shared/types.ts';
import { serializeMarkdown } from '../shared/frontmatter.ts';
import type { SecurityGateOptions } from './security.ts';
import type { PipelineDeps } from './pipeline.ts';

/** 形态合法的固定令牌。 */
const TOKEN = 'deadbeef'.repeat(4); // 32 位小写十六进制

/**
 * 测试请求的同源基准。真实浏览器发出的请求必然带 Origin（跨站时由浏览器加，
 * 同站 fetch 也带），本地 fetch 到 127.0.0.1 不会自动加，故显式给出。
 * A06 接入同源强校验后，不带它的请求一律 403——这正是要验的行为。
 */
const ORIGIN = 'http://127.0.0.1:4322';

/** 1×1 透明 PNG（合成样本，供上传路由的「合法文件 → 201」用例）。 */
const SYNTHETIC_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
	'base64',
);

/** 构造一个含单张合成 PNG 的 multipart 表单（字段名 files，与协议一致）。 */
function syntheticUploadForm(): FormData {
	const form = new FormData();
	form.append('files', new Blob([SYNTHETIC_PNG], { type: 'image/png' }), 'synthetic.png');
	return form;
}

/**
 * 启动一个随机端口、指定令牌的测试服务。
 *
 * 一律注入隔离选项：临时 staging、关持久化、审计只进内存、阶段处理器 no-op——
 * 使本文件只验「路由接线」，不触碰真实文件系统与 Python 防线。
 */
async function withServer(
	body: (base: string, token: string) => Promise<void>,
	options: {
		token?: string;
		security?: SecurityGateOptions;
		stageHandlers?: Partial<Record<Stage, StageHandler>>;
		/** 隔离的站点仓库根（发布落盘用）；缺省时落盘会指向真实仓库，仅发布用例需要传。 */
		repoRoot?: string;
		/** Python 防线依赖覆盖（发布用例指向真实 defense.py）。 */
		pipeline?: Partial<PipelineDeps>;
	} = {},
): Promise<void> {
	const captured: string[] = [];
	const staging = await mkdtemp(join(tmpdir(), 'admin-index-'));
	const server = await startAdminServer({
		token: options.token ?? TOKEN,
		port: 0,
		log: (line) => captured.push(line),
		incomingDir: join(staging, 'incoming'),
		queuePersist: false,
		audit: { sink: () => undefined },
		stageHandlers: options.stageHandlers ?? {},
		...(options.security !== undefined ? { security: options.security } : {}),
		...(options.repoRoot !== undefined || options.pipeline !== undefined
			? { pipeline: { repoRoot: options.repoRoot ?? process.cwd(), ...options.pipeline } }
			: {}),
	});
	try {
		await body(`http://127.0.0.1:${server.port}`, server.token);
	} finally {
		await server.close();
		await rm(staging, { recursive: true, force: true });
	}
}

// ============================================================================
// A. 真实 HTTP 集成
// ============================================================================

test('启动横幅把令牌打印到终端（且这是令牌唯一出现的位置）', () => {
	const lines = startupBanner(TOKEN, '127.0.0.1', 4322);
	const joined = lines.join('\n');
	assert.ok(joined.includes(TOKEN_BANNER));
	assert.ok(joined.includes(TOKEN), '横幅必须包含令牌，用户才能粘贴登录');
	assert.ok(joined.includes('127.0.0.1:4322'));
});

test('拒绝绑定非环回地址', async () => {
	await assert.rejects(() => startAdminServer({ host: '0.0.0.0', port: 0 }), /拒绝绑定非环回地址/);
	await assert.rejects(
		() => startAdminServer({ host: '192.168.1.1', port: 0 }),
		/拒绝绑定非环回地址/,
	);
});

test('登录握手：正确令牌 → 200；响应体不含令牌', async () => {
	await withServer(async (base, token) => {
		const res = await fetch(`${base}${LOGIN_PATH}`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${token}` },
		});
		assert.equal(res.status, 200);
		const text = await res.text();
		assert.ok(!text.includes(token), '响应体绝不回显令牌');
	});
});

test('登录握手：缺失 / 错误令牌 → 401，且不回显令牌', async () => {
	await withServer(async (base, token) => {
		const missing = await fetch(`${base}${LOGIN_PATH}`, { method: 'POST' });
		assert.equal(missing.status, 401);
		assert.ok(!(await missing.text()).includes(token));

		const wrong = await fetch(`${base}${LOGIN_PATH}`, {
			method: 'POST',
			headers: { Authorization: 'Bearer 00000000000000000000000000000000' },
		});
		assert.equal(wrong.status, 401);
		const body = await wrong.text();
		assert.ok(!body.includes(token));
		// 错误响应是统一信封，带稳定错误码。
		assert.equal(JSON.parse(body).error.code, 'E_AUTH');
	});
});

test('登录握手：GET → 405', async () => {
	await withServer(async (base, token) => {
		const res = await fetch(`${base}${LOGIN_PATH}`, {
			method: 'GET',
			headers: { Authorization: `Bearer ${token}` },
		});
		assert.equal(res.status, 405);
	});
});

test('无令牌访问 API → 401（先鉴权，后判未实现）', async () => {
	await withServer(async (base) => {
		const res = await fetch(`${base}/api/queue`);
		assert.equal(res.status, 401, '无 token 一律 401，而不是 501/404');
	});
});

test('带令牌访问队列快照 → 200（空队列 JSON，不再是 501）', async () => {
	await withServer(async (base, token) => {
		const res = await fetch(`${base}/api/queue`, {
			headers: { Authorization: `Bearer ${token}`, Origin: ORIGIN },
		});
		assert.equal(res.status, 200, '队列路由已接真实 handler');
		const payload = JSON.parse(await res.text()) as {
			state: { items: unknown[]; capacity: number };
		};
		assert.ok(Array.isArray(payload.state.items), '响应体是 { state } 信封');
		assert.equal(payload.state.items.length, 0, '新起的服务是空队列');
	});
});

test('带令牌访问未知 API 路径 → 404', async () => {
	await withServer(async (base, token) => {
		const res = await fetch(`${base}/api/nope`, {
			headers: { Authorization: `Bearer ${token}`, Origin: ORIGIN },
		});
		assert.equal(res.status, 404);
	});
});

test('非 API 根路径 → 200（A17 静态服务：admin 前端首页）', async () => {
	await withServer(async (base) => {
		const res = await fetch(`${base}/`);
		assert.equal(res.status, 200);
		assert.match(res.headers.get('content-type') ?? '', /text\/html/);
	});
});

test('方法不符：带令牌 + 同源 POST 一个只读路由 → 405（CSRF 先于路由判定）', async () => {
	// 注意：POST 是「写方法」，因此先过 CSRF 闸。这里取一枚真 token 带上，
	// 证明三道闸之后**仍能**到达方法不符判定——405 没有被 CSRF 吃掉。
	await withServer(async (base, token) => {
		const csrf = await loginForCsrf(base, token);
		const res = await fetch(`${base}/api/queue`, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${token}`,
				Origin: ORIGIN,
				'X-CSRF-Token': csrf,
			},
		});
		assert.equal(res.status, 405);
	});
});

test('方法不符：写方法不带 CSRF token → 403（安全闸先于方法判定）', async () => {
	// 与上一条互补：证明「写方法 + 无 token」拿到的不是 405 而是 403。
	// 判序即语义——安全闸在路由方法判定之前，方法信息不先于安全信息泄露。
	await withServer(async (base, token) => {
		const res = await fetch(`${base}/api/queue`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${token}`, Origin: ORIGIN },
		});
		assert.equal(res.status, 403);
		assert.equal(JSON.parse(await res.text()).error.code, 'E_CSRF');
	});
});

test('连续 5 次登录失败后锁定：第 5 次即带 Retry-After，正确令牌也被拒', async () => {
	// 把 login 级配额抬到 10：否则第 5 次尝试会先撞上限流（同为 5 次/分钟）
	// 而测不到 AuthGuard 的锁定语义。本用例要验的是「失败锁定」，
	// 「登录限流」由本节末尾的 A06 集成用例单独覆盖。
	await withServer(
		async (base, token) => {
			const bad = {
				method: 'POST',
				headers: { Authorization: 'Bearer 00000000000000000000000000000000', Origin: ORIGIN },
			};
			let last: Response | null = null;
			for (let i = 0; i < 5; i += 1) {
				last = await fetch(`${base}${LOGIN_PATH}`, bad);
				assert.equal(last.status, 401);
			}
			// 第 5 次失败已触发锁定：应带 Retry-After。
			assert.ok(last !== null);
			assert.ok(last.headers.get('retry-after') !== null, '锁定响应应带 Retry-After');

			// 锁定期内即便令牌正确也 401。
			const correct = await fetch(`${base}${LOGIN_PATH}`, {
				method: 'POST',
				headers: { Authorization: `Bearer ${token}`, Origin: ORIGIN },
			});
			assert.equal(correct.status, 401, '锁定期间正确令牌也被拒');
		},
		{ security: { rateLimits: { login: { limit: 10, windowMs: 60_000 } } } },
	);
});

// ============================================================================
// B. 假请求单测：精确命中非环回 403
// ============================================================================

/** 最小可用的 ServerResponse 桩：只记录状态与响应体。 */
class FakeResponse {
	status = 0;
	headers: Record<string, string> = {};
	body = '';
	headersSent = false;
	writeHead(status: number, headers?: Record<string, string>): this {
		this.status = status;
		this.headers = headers ?? {};
		this.headersSent = true;
		return this;
	}
	end(chunk?: string): void {
		if (typeof chunk === 'string') this.body += chunk;
	}
}

/** 构造一个带指定 socket 远端地址的假请求。 */
function fakeRequest(remoteAddress: string, method = 'GET', url = '/api/queue'): IncomingMessage {
	return {
		method,
		url,
		headers: {},
		socket: { remoteAddress },
	} as unknown as IncomingMessage;
}

/** 假请求单测用的最小 wiring：空队列、内存审计、no-op 阶段处理器、临时 staging。 */
function minimalWiring(): AdminWiring {
	const incomingDir = join(tmpdir(), 'admin-index-fake-incoming');
	const queue = new UploadQueue({ incomingDir, persist: false, handlers: {} });
	return {
		incomingDir,
		audit: new AuditLog({ sink: () => undefined }),
		pipeline: { repoRoot: process.cwd(), sourceRoot: incomingDir },
		queue,
		pump: () => undefined,
		// B2：vault 功能未配置（与 ADMIN_VAULT_ROOT 缺省的生产形态一致）。
		vault: null,
	};
}

test('非环回来源 → 403，且不回显来源地址', () => {
	const guard = new AuthGuard({ token: TOKEN });
	const res = new FakeResponse();
	handleRequest(fakeRequest('10.0.0.1'), res as unknown as ServerResponse, guard);
	assert.equal(res.status, 403);
	assert.ok(!res.body.includes('10.0.0.1'), '不得回显来源地址');
});

test('环回来源但无令牌 → 401', () => {
	const guard = new AuthGuard({ token: TOKEN });
	const res = new FakeResponse();
	handleRequest(fakeRequest('127.0.0.1'), res as unknown as ServerResponse, guard);
	assert.equal(res.status, 401);
});

test('环回来源 + 正确令牌 + 已登记路由 → 200（真实 handler）', () => {
	const guard = new AuthGuard({ token: TOKEN });
	const res = new FakeResponse();
	const req = {
		method: 'GET',
		url: '/api/queue',
		headers: { authorization: `Bearer ${TOKEN}` },
		socket: { remoteAddress: '::1' },
	} as unknown as IncomingMessage;
	// 直接驱动需要一个 wiring（真实 handler 依赖队列）；用空队列的最小装配。
	const wiring = minimalWiring();
	handleRequest(req, res as unknown as ServerResponse, guard, undefined, wiring);
	assert.equal(res.status, 200, '队列路由已接真实 handler，不再是 501');
});

// ============================================================================
// C. A06 三道闸集成（真实 HTTP）
// ============================================================================

/**
 * 登录并返回 CSRF token。
 *
 * `Origin` 必须显式带：本地 fetch 到 127.0.0.1 **不会**自动加 Origin 头
 * （那是浏览器对跨站请求才加的保护），因此这里显式给出，
 * 模拟「浏览器页面发出的同源请求」这一真实形状。
 */
async function loginForCsrf(base: string, token: string): Promise<string> {
	const res = await fetch(`${base}${LOGIN_PATH}`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${token}`, Origin: ORIGIN },
	});
	assert.equal(res.status, 200, '登录应成功');
	// 先读原文再解析：Response 的 body 只能消费一次，clone 在 json() 之后会抛错。
	const raw = await res.text();
	const payload = JSON.parse(raw) as { ok: boolean; csrfToken?: string };
	assert.equal(payload.ok, true);
	assert.equal(typeof payload.csrfToken, 'string', '登录响应必须下发 CSRF token');
	// 令牌本体长度固定（CSRF_TOKEN_BYTES*2 个十六进制字符）
	assert.match(payload.csrfToken!, /^[0-9a-f]{64}$/);
	// 登录令牌不出现在响应体里（只出现 CSRF token）
	assert.ok(!raw.includes(token), '响应体绝不回显登录令牌');
	return payload.csrfToken!;
}

test('A06 集成：登录下发一次性 CSRF token，写操作携带即过闸', async () => {
	await withServer(async (base, token) => {
		const csrf = await loginForCsrf(base, token);

		// 写操作带 token → 过三道闸，到达真实上传 handler（201 + 受理项）
		const res = await fetch(`${base}/api/upload`, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${token}`,
				Origin: 'http://127.0.0.1:4322',
				'X-CSRF-Token': csrf,
			},
			body: syntheticUploadForm(),
		});
		assert.equal(res.status, 201, '过闸后应到达业务层（受理上传）');
		const payload = JSON.parse(await res.text()) as { ok: boolean; accepted: unknown[] };
		assert.equal(payload.ok, true);
		assert.equal(payload.accepted.length, 1, '合成 PNG 应被受理入队');
	});
});

test('A06 集成：写操作缺 CSRF token → 403 E_CSRF，且不回显 token', async () => {
	await withServer(async (base, token) => {
		await loginForCsrf(base, token);
		const res = await fetch(`${base}/api/upload`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${token}`, Origin: 'http://127.0.0.1:4322' },
		});
		assert.equal(res.status, 403);
		const body = await res.text();
		assert.equal(JSON.parse(body).error.code, 'E_CSRF');
		assert.ok(!body.includes(token));
	});
});

test('A06 集成：CSRF token 一次性——复用即 403', async () => {
	await withServer(async (base, token) => {
		const csrf = await loginForCsrf(base, token);
		const headers = {
			Authorization: `Bearer ${token}`,
			Origin: 'http://127.0.0.1:4322',
			'X-CSRF-Token': csrf,
		};
		const first = await fetch(`${base}/api/upload`, {
			method: 'POST',
			headers,
			body: syntheticUploadForm(),
		});
		assert.equal(first.status, 201, '第一次应过闸');
		const second = await fetch(`${base}/api/upload`, {
			method: 'POST',
			headers,
			body: syntheticUploadForm(),
		});
		assert.equal(second.status, 403, '复用同一枚 token 必须被拒');
	});
});

test('A06 集成：读操作不要求 CSRF token', async () => {
	await withServer(async (base, token) => {
		await loginForCsrf(base, token);
		const res = await fetch(`${base}/api/queue`, {
			headers: { Authorization: `Bearer ${token}`, Origin: 'http://127.0.0.1:4322' },
		});
		assert.equal(res.status, 200, '读操作过闸后到达真实队列 handler');
	});
});

test('A06 集成：跨源写操作 → 403，且不消耗已签发的 CSRF token', async () => {
	await withServer(async (base, token) => {
		const csrf = await loginForCsrf(base, token);
		const cross = await fetch(`${base}/api/upload`, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${token}`,
				Origin: 'http://evil.example.com:4322',
				'X-CSRF-Token': csrf,
			},
			body: syntheticUploadForm(),
		});
		assert.equal(cross.status, 403, '跨源必须被拒');
		// token 未被消耗：同源重放同一枚仍可用
		const sameSite = await fetch(`${base}/api/upload`, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${token}`,
				Origin: 'http://127.0.0.1:4322',
				'X-CSRF-Token': csrf,
			},
			body: syntheticUploadForm(),
		});
		assert.equal(sameSite.status, 201, '同源拒绝不得连坐消耗合法 token');
	});
});

test('A06 集成：Origin 与 Referer 都缺失 → 403', async () => {
	await withServer(async (base, token) => {
		await loginForCsrf(base, token);
		const res = await fetch(`${base}/api/queue`, {
			headers: { Authorization: `Bearer ${token}` },
		});
		assert.equal(res.status, 403, '两个来源头都缺失即拒绝（deny-by-default）');
	});
});

test('A06 集成：localhost:4322 同源放行', async () => {
	await withServer(async (base, token) => {
		const csrf = await loginForCsrf(base, token);
		const res = await fetch(`${base}/api/upload`, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${token}`,
				Origin: 'http://localhost:4322',
				'X-CSRF-Token': csrf,
			},
			body: syntheticUploadForm(),
		});
		assert.equal(res.status, 201, 'localhost 源同样合法');
	});
});

test('A06 集成：写级限流超频 → 429 + Retry-After', async () => {
	// 把写级配额压到 3，避免为测限流打 61 个真实请求。
	// 每次都重新登录取一枚新 CSRF token：token 是一次性的，
	// 复用会让第 2 次请求撞 CSRF 闸（403）而不是限流闸（429）——
	// 那测的就不是本用例的目标了。
	const staging = await mkdtemp(join(tmpdir(), 'admin-index-rl-'));
	const server = await startAdminServer({
		token: TOKEN,
		port: 0,
		log: () => undefined,
		incomingDir: join(staging, 'incoming'),
		queuePersist: false,
		audit: { sink: () => undefined },
		stageHandlers: {},
		security: { rateLimits: { write: { limit: 3, windowMs: 60_000 } } },
	});
	try {
		const base = `http://127.0.0.1:${server.port}`;
		const statuses: number[] = [];
		for (let i = 0; i < 4; i += 1) {
			const csrf = await loginForCsrf(base, TOKEN);
			const res = await fetch(`${base}/api/upload`, {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${TOKEN}`,
					Origin: ORIGIN,
					'X-CSRF-Token': csrf,
				},
				body: syntheticUploadForm(),
			});
			statuses.push(res.status);
			if (res.status === 429) {
				assert.ok(res.headers.get('retry-after') !== null, '429 必须带 Retry-After');
			}
		}
		assert.deepEqual(statuses, [201, 201, 201, 429], '前 3 次过闸，第 4 次被限流');
	} finally {
		await server.close();
		await rm(staging, { recursive: true, force: true });
	}
});

test('A06 集成：登录握手走 login 级限流（超频 → 429）', async () => {
	const staging = await mkdtemp(join(tmpdir(), 'admin-index-login-'));
	const server = await startAdminServer({
		token: TOKEN,
		port: 0,
		log: () => undefined,
		incomingDir: join(staging, 'incoming'),
		queuePersist: false,
		audit: { sink: () => undefined },
		stageHandlers: {},
		security: { rateLimits: { login: { limit: 2, windowMs: 60_000 } } },
	});
	try {
		const base = `http://127.0.0.1:${server.port}`;
		const statuses: number[] = [];
		for (let i = 0; i < 3; i += 1) {
			const res = await fetch(`${base}${LOGIN_PATH}`, {
				method: 'POST',
				headers: { Authorization: `Bearer ${TOKEN}`, Origin: 'http://127.0.0.1:4322' },
			});
			statuses.push(res.status);
		}
		assert.deepEqual(statuses, [200, 200, 429], '第 3 次登录应被限流');
	} finally {
		await server.close();
		await rm(staging, { recursive: true, force: true });
	}
});

// ============================================================================
// D. A14 业务路由集成（真实 HTTP）：五条业务路由落到各自模块
// ============================================================================

/** 登录换 CSRF 后发一次 multipart 上传。 */
async function authedUpload(base: string, token: string, form: FormData): Promise<Response> {
	const csrf = await loginForCsrf(base, token);
	return fetch(`${base}/api/upload`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${token}`, Origin: ORIGIN, 'X-CSRF-Token': csrf },
		body: form,
	});
}

/** 登录换 CSRF 后发一次 JSON 写请求。 */
async function authedJson(
	base: string,
	token: string,
	path: string,
	payload: unknown,
): Promise<Response> {
	const csrf = await loginForCsrf(base, token);
	return fetch(`${base}${path}`, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${token}`,
			Origin: ORIGIN,
			'X-CSRF-Token': csrf,
			'Content-Type': 'application/json',
		},
		body: JSON.stringify(payload),
	});
}

/** 拉一次队列快照。 */
async function readQueue(
	base: string,
	token: string,
): Promise<{ items: { id: string; stage: string }[] }> {
	const res = await fetch(`${base}/api/queue`, {
		headers: { Authorization: `Bearer ${token}`, Origin: ORIGIN },
	});
	const payload = (await res.json()) as { state: { items: { id: string; stage: string }[] } };
	return payload.state;
}

/** 轮询直到某队列项到达目标 stage；超时返回 null。 */
async function waitForStage(
	base: string,
	token: string,
	id: string,
	stage: string,
	attempts = 200,
): Promise<{ id: string; stage: string } | null> {
	for (let i = 0; i < attempts; i += 1) {
		const state = await readQueue(base, token);
		const item = state.items.find((entry) => entry.id === id);
		if (item?.stage === stage) return item;
		await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
	}
	return null;
}

test('A14：上传合法文件 → 201 入队，GET /api/queue 看得到', async () => {
	await withServer(async (base, token) => {
		const res = await authedUpload(base, token, syntheticUploadForm());
		assert.equal(res.status, 201);
		const payload = (await res.json()) as { accepted: { id: string }[] };
		assert.equal(payload.accepted.length, 1);
		const state = await readQueue(base, token);
		assert.ok(
			state.items.some((item) => item.id === payload.accepted[0]?.id),
			'入队项应出现在快照里',
		);
	});
});

test('A14：上传非白名单扩展名 → 400 E_TYPE（非 501）', async () => {
	await withServer(async (base, token) => {
		const form = new FormData();
		form.append('files', new Blob([Buffer.from('MZ')]), 'evil.exe');
		const res = await authedUpload(base, token, form);
		assert.equal(res.status, 400, '扩展名闸在落盘前拒绝');
		assert.equal(JSON.parse(await res.text()).error.code, 'E_TYPE');
	});
});

test('A14：POST /api/queue/:id/cancel → 200，项从队列消失', async () => {
	// 注入一个永不 resolve 的 validating 处理器：把项**钉在** processing 态，
	// 消除「no-op 处理器下项会瞬间跑到 ready、从而不可取消」的竞态。
	const pinned: StageHandler = () => new Promise<never>(() => undefined);
	await withServer(
		async (base, token) => {
			const up = await authedUpload(base, token, syntheticUploadForm());
			const { accepted } = (await up.json()) as { accepted: { id: string }[] };
			const id = accepted[0]?.id;
			assert.ok(id !== undefined);

			const cancel = await authedJson(base, token, `/api/queue/${id}/cancel`, {});
			assert.equal(cancel.status, 200, 'cancel 落到队列模块');
			const state = await readQueue(base, token);
			assert.ok(!state.items.some((item) => item.id === id), '取消后项应被移除');
		},
		{ stageHandlers: { validating: pinned } },
	);
});

test('A14：对非 failed 项 retry → 409 E_STATE', async () => {
	await withServer(async (base, token) => {
		const up = await authedUpload(base, token, syntheticUploadForm());
		const { accepted } = (await up.json()) as { accepted: { id: string }[] };
		const id = accepted[0]?.id;
		assert.ok(id !== undefined);

		const retry = await authedJson(base, token, `/api/queue/${id}/retry`, {});
		assert.equal(retry.status, 409, '仅 failed 可重试');
		assert.equal(JSON.parse(await retry.text()).error.code, 'E_STATE');
	});
});

// ============================================================================
// D2. 发布端点真实落盘（TM-001 最后链路）：隔离站点仓 + 真实 defense.py
// ============================================================================

/** 站点仓库根（含 tools/admin/server/defense.py）。 */
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url)).replace(/[/\\]+$/, '');

/** 真实 defense.py 的绝对路径（publish 的 preflight 复用它跑 policy/scan）。 */
const REAL_DEFENSE = join(REPO_ROOT, 'tools', 'admin', 'server', 'defense.py');

/** 一个隔离的「假站点仓」：publish 只往它的 src/ 与 public/ 写。 */
function makeSandboxRepo(): string {
	return mkdtempSync(join(tmpdir(), 'admin-publish-repo-'));
}

/** 发布用例的 pipeline 覆盖：repoRoot 指向隔离仓，adapter 指向真实 defense.py。 */
function publishPipeline(repoRoot: string): Partial<PipelineDeps> {
	return { repoRoot, python: 'python', adapter: REAL_DEFENSE };
}

/** 一份合法的合成草稿（合成数据，铁律 4）。 */
function validDraft(over: Partial<ManifestDraft> = {}): ManifestDraft {
	return {
		title: '合成发布标题',
		date: '2026-01-01',
		type: 'note',
		summary: '合成摘要，仅用于测试。',
		tags: ['合成'],
		publish: true,
		draft: false,
		reviewed: true,
		slug: 'synthetic-publish',
		route: '/notes/synthetic-publish',
		source: '10_Skill/合成学习笔记.md',
		...over,
	};
}

/** 构造「编辑器序列化后的 md + draft 文本字段」的 multipart 表单。 */
function uploadFormWithDraft(
	draft: ManifestDraft,
	body = '# 合成标题\n\n合成正文，全部虚构。\n',
): FormData {
	const form = new FormData();
	// 上传的 .md 就是编辑器经 serializeMarkdown 产出的字节（决策 3）。
	const md = serializeMarkdown(draft, body);
	form.append('files', new Blob([md], { type: 'text/markdown' }), `${draft.slug}.md`);
	form.append(UPLOAD_DRAFT_FIELD, JSON.stringify(draft));
	return form;
}

/** 拉一次完整队列快照（含 manifest 字段）。 */
async function readFullQueue(
	base: string,
	token: string,
): Promise<{ items: { id: string; stage: string; manifest: unknown }[] }> {
	const res = await fetch(`${base}/api/queue`, {
		headers: { Authorization: `Bearer ${token}`, Origin: ORIGIN },
	});
	return (
		(await res.json()) as { state: { items: { id: string; stage: string; manifest: unknown }[] } }
	).state;
}

test('D2：上传带 draft → 队列项 manifest 非 null，含 type/slug/source', async () => {
	const repo = makeSandboxRepo();
	try {
		await withServer(
			async (base, token) => {
				const draft = validDraft();
				const up = await authedUpload(base, token, uploadFormWithDraft(draft));
				assert.equal(up.status, 201);
				const { accepted } = (await up.json()) as { accepted: { id: string }[] };
				const id = accepted[0]?.id;
				assert.ok(id !== undefined);

				const state = await readFullQueue(base, token);
				const item = state.items.find((entry) => entry.id === id);
				assert.ok(item !== undefined);
				assert.notEqual(item.manifest, null, 'manifest 非 null（上传时携带）');
				const manifest = item.manifest as { type: string; slug: string; source: string };
				assert.equal(manifest.type, 'note');
				assert.equal(manifest.slug, draft.slug);
				assert.equal(manifest.source, draft.source);
			},
			{ repoRoot: repo, pipeline: publishPipeline(repo) },
		);
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});

test('D2：POST /api/publish 真实落盘 → 200，隔离仓 src/content/notes/<slug>.md 存在', async () => {
	const repo = makeSandboxRepo();
	try {
		await withServer(
			async (base, token) => {
				const draft = validDraft();
				const up = await authedUpload(base, token, uploadFormWithDraft(draft));
				const { accepted } = (await up.json()) as { accepted: { id: string }[] };
				const id = accepted[0]?.id;
				assert.ok(id !== undefined);

				const ready = await waitForStage(base, token, id, 'ready');
				assert.ok(ready !== null, '空处理器下项应自动推进到 ready');

				const publish = await authedJson(base, token, '/api/publish', { ids: [id] });
				assert.equal(publish.status, 200);
				const payload = (await publish.json()) as { published: string[]; failed: unknown[] };
				assert.deepEqual(payload.published, [id], '真实落盘成功');
				assert.equal(payload.failed.length, 0);

				// 隔离仓里真实存在落盘文件（未污染真实仓库）。
				const target = join(repo, 'src', 'content', 'notes', `${draft.slug}.md`);
				assert.equal(existsSync(target), true, '落盘文件应存在');

				const state = await readQueue(base, token);
				assert.equal(state.items.find((item) => item.id === id)?.stage, 'published');
			},
			{ repoRoot: repo, pipeline: publishPipeline(repo) },
		);
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});

test('D2：私有来源 → E_POLICY，隔离仓 src/content 零写入', async () => {
	const repo = makeSandboxRepo();
	try {
		await withServer(
			async (base, token) => {
				// 私有来源（7_项目/）+ 未 reviewed（publish:false）：deny-by-default 拦下。
				const draft = validDraft({
					slug: 'synthetic-private',
					route: '/notes/synthetic-private',
					source: '7_项目/合成私有案例.md',
					reviewed: false,
					publish: false,
					draft: true,
				});
				const up = await authedUpload(base, token, uploadFormWithDraft(draft));
				const { accepted } = (await up.json()) as { accepted: { id: string }[] };
				const id = accepted[0]?.id;
				assert.ok(id !== undefined);

				const ready = await waitForStage(base, token, id, 'ready');
				assert.ok(ready !== null);

				const publish = await authedJson(base, token, '/api/publish', { ids: [id] });
				assert.equal(publish.status, 200);
				const payload = (await publish.json()) as {
					published: string[];
					failed: { id: string; error: { code: string } }[];
				};
				assert.deepEqual(payload.published, [], '私有来源不得发布');
				assert.equal(payload.failed[0]?.error.code, 'E_POLICY');

				// 零写入：notes 目录下不该有该文件（甚至目录都不该被创建）。
				assert.equal(
					existsSync(join(repo, 'src', 'content', 'notes', `${draft.slug}.md`)),
					false,
					'私有来源必须零写入',
				);
			},
			{ repoRoot: repo, pipeline: publishPipeline(repo) },
		);
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});

test('D2：无 source 的上传 → 发布被拒（deny-by-default，E_POLICY）', async () => {
	const repo = makeSandboxRepo();
	try {
		await withServer(
			async (base, token) => {
				// 不带 source 的草稿：即便 reviewed/publish=true，也因来源未知被拒。
				const draft = validDraft({
					source: undefined,
					slug: 'synthetic-nosource',
					route: '/notes/synthetic-nosource',
				});
				const up = await authedUpload(base, token, uploadFormWithDraft(draft));
				const { accepted } = (await up.json()) as { accepted: { id: string }[] };
				const id = accepted[0]?.id;
				assert.ok(id !== undefined);

				const ready = await waitForStage(base, token, id, 'ready');
				assert.ok(ready !== null);

				const publish = await authedJson(base, token, '/api/publish', { ids: [id] });
				assert.equal(publish.status, 200);
				const payload = (await publish.json()) as {
					published: string[];
					failed: { id: string; error: { code: string } }[];
				};
				assert.deepEqual(payload.published, [], '无 source 不得发布（不猜、不兜底）');
				assert.equal(payload.failed[0]?.error.code, 'E_POLICY');
				assert.equal(
					existsSync(join(repo, 'src', 'content', 'notes', 'synthetic-nosource.md')),
					false,
				);
			},
			{ repoRoot: repo, pipeline: publishPipeline(repo) },
		);
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});

test('A14：POST /api/publish 对非 ready 项逐项失败（E_STATE），不中断整批', async () => {
	await withServer(async (base, token) => {
		// 不存在的 id → 逐项 E_STATE，200 信封里给出 failed。
		const publish = await authedJson(base, token, '/api/publish', { ids: ['ghost-id'] });
		assert.equal(publish.status, 200);
		const payload = (await publish.json()) as {
			published: string[];
			failed: { id: string; error: { code: string } }[];
		};
		assert.deepEqual(payload.published, []);
		assert.equal(payload.failed.length, 1);
		assert.equal(payload.failed[0]?.error.code, 'E_STATE');
	});
});

test('A14：POST /api/publish 缺 ids → 400（信封校验）', async () => {
	await withServer(async (base, token) => {
		const res = await authedJson(base, token, '/api/publish', { ids: [] });
		assert.equal(res.status, 400);
		assert.equal(JSON.parse(await res.text()).error.code, 'E_STATE');
	});
});
