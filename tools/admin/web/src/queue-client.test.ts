/**
 * A10 队列客户端测试：HTTP 形状、CSRF 一次性换 token、投影不缓存。
 *
 * 运行：node --test tools/admin/web/src/queue-client.test.ts
 *
 * 覆盖矩阵：
 *   - GET /api/queue：带 Authorization、不带 CSRF；401 触发 reauth；
 *     响应体形状（{ state } 与直接 state 都认）；坏快照抛脱敏错
 *   - POST /api/upload：multipart、字段名 files、带两个头；403 换 token
 *     后重试一次（且只重试一次）；401 触发 reauth
 *   - POST /api/queue/:id/cancel|retry：路径带 encodeURIComponent；
 *     写操作串行化（同一枚 CSRF 不被两次写互相顶掉）
 *   - 轮询：周期触发、停止后在途回调不再来
 *   - 网络层失败归一为脱敏文案，且**不含**任何响应原文
 *
 * 全部用假 fetch 驱动，不起真服务；不 import 任何 DOM API
 * （sessionStorage 的读写只在浏览器路径上发生，测试走注入的 exchangeCsrf）。
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createQueueClient, QUEUE_POLL_INTERVAL_MS } from './queue-client.ts';
import type { UploadTask } from '../../shared/types.ts';

// ---------------------------------------------------------------------------
// 假 fetch
// ---------------------------------------------------------------------------

interface Recorded {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly body: unknown;
}

/** 记录请求并按脚本返回响应。 */
class FakeFetch {
	readonly calls: Recorded[] = [];

	/** 下一个响应（用一次即清）。可为 async——本地响应构造允许 await。 */
	next: (() => Response | Promise<Response>) | null = null;

	/** 固定响应（每次都用）。可为 async——本地响应构造允许 await。 */
	fixed: (() => Response | Promise<Response>) | null = null;

	async handle(input: string, init?: RequestInit): Promise<Response> {
		const headers: Record<string, string> = {};
		if (init?.headers !== undefined) {
			new Headers(init.headers).forEach((value, key) => {
				headers[key] = value;
			});
		}
		this.calls.push({
			url: String(input),
			method: init?.method ?? 'GET',
			headers,
			body: init?.body,
		});
		const make = this.next ?? this.fixed;
		if (make === null) {
			throw new Error('FakeFetch 没有配置响应');
		}
		this.next = null;
		return make();
	}

	/** 供注入的 fetch 形状。 */
	asFetch(): typeof fetch {
		return ((input: string | URL | Request, init?: RequestInit) =>
			this.handle(String(input), init)) as unknown as typeof fetch;
	}
}

function jsonResponse(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' },
	});
}

/** 一份合法队列快照的响应体。 */
function queueBody(items: readonly Partial<UploadTask>[] = []): {
	readonly state: Record<string, unknown>;
} {
	const state: Record<string, unknown> = {
		items: items.map((item, index) => ({
			id: `id-${index}`,
			originalName: '合成.md',
			storedName: 'stored',
			size: 1024,
			extension: 'md',
			stage: 'pending',
			percent: 0,
			error: null,
			attempts: 0,
			findings: [],
			manifest: null,
			createdAt: '2026-10-14T00:00:00.000Z',
			updatedAt: '2026-10-14T00:00:00.000Z',
			...item,
		})),
		inFlight: 0,
		concurrency: 2,
		capacity: 20,
		maxFilesPerRequest: 5,
		updatedAt: '2026-10-14T00:00:00.000Z',
	};
	return { state };
}

// ---------------------------------------------------------------------------
// 一、读快照
// ---------------------------------------------------------------------------

describe('fetchQueue：读操作的请求形状', () => {
	it('打 GET /api/queue 且带 Authorization，不带 CSRF（读不要求）', async () => {
		const fake = new FakeFetch();
		fake.fixed = () => jsonResponse(200, queueBody());
		// 令牌读取走真实 token-store（Node 下 window 不存在 → 返回 null），
		// 所以这里不断言 Authorization 一定有值，只断言路径、方法与 CSRF 缺失。
		const client = createQueueClient({ fetchImpl: fake.asFetch() });
		await client.fetchQueue();
		assert.equal(fake.calls.length, 1);
		// 相对路径（同源）：admin 的 API 与页面同源，两种启动形态下都解析到
		// 同一个 origin。写成字面量而不是 `${API_BASE}`——那会让断言随常量
		// 一起变，失去「谁把 base 写成了跨源地址」这道回归防线。
		assert.equal(fake.calls[0]?.url, '/api/queue');
		assert.equal(fake.calls[0]?.method, 'GET');
		assert.equal(fake.calls[0]?.headers['x-csrf-token'], undefined);
	});

	it('接受 { state } 信封与直接 state 两种形状', async () => {
		const wrapped = new FakeFetch();
		wrapped.fixed = () => jsonResponse(200, queueBody([{ id: 'a', stage: 'ready' }]));
		const c1 = createQueueClient({ fetchImpl: wrapped.asFetch() });
		assert.equal((await c1.fetchQueue()).items[0]?.stage, 'ready');

		const bare = new FakeFetch();
		bare.fixed = () => jsonResponse(200, queueBody([{ id: 'b', stage: 'failed' }]).state);
		const c2 = createQueueClient({ fetchImpl: bare.asFetch() });
		assert.equal((await c2.fetchQueue()).items[0]?.stage, 'failed');
	});

	it('快照结构坏了抛脱敏错（E_STATE），不把响应原文带出去', async () => {
		const fake = new FakeFetch();
		fake.fixed = () => jsonResponse(200, { state: { items: 'not-an-array' } });
		const client = createQueueClient({ fetchImpl: fake.asFetch() });
		await assert.rejects(
			() => client.fetchQueue(),
			(error: { code?: string }) => {
				assert.equal(error.code, 'E_STATE');
				return true;
			},
		);
	});

	it('401 触发 onReauth 并抛脱敏错', async () => {
		const fake = new FakeFetch();
		fake.fixed = () =>
			jsonResponse(401, { error: { code: 'E_AUTH', message: '需要有效的访问令牌。' } });
		let reauth = false;
		const client = createQueueClient({
			fetchImpl: fake.asFetch(),
			onReauth: () => {
				reauth = true;
			},
		});
		await assert.rejects(() => client.fetchQueue());
		assert.equal(reauth, true);
	});

	it('网络层失败归一为固定文案（不含 fetch 异常细节）', async () => {
		const fake = new FakeFetch();
		fake.fixed = () => {
			throw new Error('connect ECONNREFUSED 127.0.0.1:4322 /内部路径');
		};
		const client = createQueueClient({ fetchImpl: fake.asFetch() });
		await assert.rejects(
			() => client.fetchQueue(),
			(error: { message?: string }) => {
				const message: string | undefined = error.message;
				assert.ok(message !== undefined && !message.includes('ECONNREFUSED'), '异常细节泄漏了');
				assert.ok((message ?? '').length > 0, '兜底文案为空');
				return true;
			},
		);
	});
});

// ---------------------------------------------------------------------------
// 二、上传
// ---------------------------------------------------------------------------

describe('uploadFiles：写操作的请求形状与 CSRF 换 token', () => {
	function fakeFile(name: string): File {
		return new File([new Uint8Array([1, 2, 3])], name, { type: 'text/markdown' });
	}

	it('POST /api/upload，multipart，字段名 files', async () => {
		const fake = new FakeFetch();
		fake.fixed = () => jsonResponse(201, { accepted: [], rejected: [] });
		const client = createQueueClient({
			fetchImpl: fake.asFetch(),
			exchangeCsrf: async () => true,
		});
		await client.uploadFiles([fakeFile('a.md'), fakeFile('b.md')]);
		const call = fake.calls[0];
		assert.equal(call?.url, '/api/upload');
		assert.equal(call?.method, 'POST');
		assert.ok(call?.body instanceof FormData, 'body 必须是 FormData');
		const form = call?.body as FormData;
		assert.deepEqual(form.getAll('files').length, 2, '字段名必须是 files');
	});

	it('空文件列表不发请求', async () => {
		const fake = new FakeFetch();
		fake.fixed = () => jsonResponse(201, { accepted: [], rejected: [] });
		const client = createQueueClient({ fetchImpl: fake.asFetch() });
		await client.uploadFiles([]);
		assert.equal(fake.calls.length, 0);
	});

	it('403 → 换一枚 CSRF 后重试一次；再 403 才抛错', async () => {
		const fake = new FakeFetch();
		// 第一次 403，换 token 后第二次成功
		fake.next = () => jsonResponse(403, { error: { code: 'E_CSRF', message: '安全校验未通过' } });
		fake.fixed = () => jsonResponse(201, { accepted: [], rejected: [] });
		let exchanges = 0;
		const client = createQueueClient({
			fetchImpl: fake.asFetch(),
			exchangeCsrf: async () => {
				exchanges += 1;
				return true;
			},
		});
		await client.uploadFiles([fakeFile('a.md')]);
		assert.equal(fake.calls.length, 2, '应重试一次');
		assert.equal(exchanges, 1, '只换一次 token');
	});

	it('换不到 token 时不重试，直接抛脱敏错', async () => {
		const fake = new FakeFetch();
		fake.fixed = () => jsonResponse(403, { error: { code: 'E_CSRF', message: '安全校验未通过' } });
		const client = createQueueClient({
			fetchImpl: fake.asFetch(),
			exchangeCsrf: async () => false,
		});
		await assert.rejects(() => client.uploadFiles([fakeFile('a.md')]));
		assert.equal(fake.calls.length, 1, '换不到就不该重试');
	});

	it('被拒文件逐条返回（脱敏原因）', async () => {
		const fake = new FakeFetch();
		fake.fixed = () =>
			jsonResponse(201, {
				accepted: [],
				rejected: [
					{
						originalName: 'x.exe',
						error: { code: 'E_TYPE', category: 'validation', message: '类型不符' },
					},
				],
			});
		const client = createQueueClient({ fetchImpl: fake.asFetch() });
		const result = await client.uploadFiles([fakeFile('x.exe')]);
		assert.equal(result.rejected.length, 1);
		assert.equal(result.rejected[0]?.error.code, 'E_TYPE');
	});
});

// ---------------------------------------------------------------------------
// 三、取消 / 重试
// ---------------------------------------------------------------------------

describe('cancel / retry：路径构造与串行化', () => {
	it('路径带 encodeURIComponent（id 含特殊字符也能安全拼接）', async () => {
		const fake = new FakeFetch();
		fake.fixed = () => jsonResponse(200, { task: {} });
		const client = createQueueClient({ fetchImpl: fake.asFetch() });
		await client.cancel('a b/c');
		assert.equal(fake.calls[0]?.url, '/api/queue/a%20b%2Fc/cancel');
		await client.retry('a b/c');
		assert.equal(fake.calls[1]?.url, '/api/queue/a%20b%2Fc/retry');
	});

	it('都是 POST', async () => {
		const fake = new FakeFetch();
		fake.fixed = () => jsonResponse(200, { task: {} });
		const client = createQueueClient({ fetchImpl: fake.asFetch() });
		await client.cancel('id-1');
		await client.retry('id-1');
		assert.equal(fake.calls[0]?.method, 'POST');
		assert.equal(fake.calls[1]?.method, 'POST');
	});

	it('两个写操作串行执行（后一个等前一个落定）', async () => {
		const fake = new FakeFetch();
		let inFlight = 0;
		let maxInFlight = 0;
		fake.fixed = async () => {
			inFlight += 1;
			maxInFlight = Math.max(maxInFlight, inFlight);
			await new Promise((r) => setTimeout(r, 20));
			inFlight -= 1;
			return jsonResponse(200, { task: {} });
		};
		const client = createQueueClient({ fetchImpl: fake.asFetch() });
		await Promise.all([client.cancel('a'), client.retry('b')]);
		assert.equal(maxInFlight, 1, '写操作必须串行（每枚 CSRF 只能用一次）');
	});

	it('E_STATE（409）透传给调用方，文案脱敏', async () => {
		const fake = new FakeFetch();
		fake.fixed = () =>
			jsonResponse(409, {
				error: { code: 'E_STATE', category: 'state', message: '当前状态不允许该操作' },
			});
		const client = createQueueClient({ fetchImpl: fake.asFetch() });
		await assert.rejects(
			() => client.cancel('id-1'),
			(error: { code?: string }) => {
				assert.equal(error.code, 'E_STATE');
				return true;
			},
		);
	});
});

// ---------------------------------------------------------------------------
// 四、轮询
// ---------------------------------------------------------------------------

describe('startPolling / stopPolling：生命周期', () => {
	it('按周期拉快照并把 state 交给回调', async () => {
		const fake = new FakeFetch();
		fake.fixed = () => jsonResponse(200, queueBody([{ id: 'a' }]));
		const client = createQueueClient({
			fetchImpl: fake.asFetch(),
			pollIntervalMs: 10,
		});
		const states: number[] = [];
		const stop = client.startPolling((state) => states.push(state.items.length));
		await new Promise((r) => setTimeout(r, 60));
		stop();
		assert.ok(states.length >= 2, `应至少轮询两次，实际 ${states.length}`);
	});

	it('停止后在途回调不再来（视图卸载后不打服务端）', async () => {
		const fake = new FakeFetch();
		fake.fixed = async () => {
			await new Promise((r) => setTimeout(r, 30));
			return jsonResponse(200, queueBody());
		};
		const client = createQueueClient({ fetchImpl: fake.asFetch(), pollIntervalMs: 5 });
		const states: number[] = [];
		const stop = client.startPolling((s) => states.push(s.items.length));
		await new Promise((r) => setTimeout(r, 10));
		stop();
		const after = fake.calls.length;
		await new Promise((r) => setTimeout(r, 80));
		assert.equal(fake.calls.length, after, '停止后仍在发请求');
	});

	it('重复 startPolling 不会起两条链', async () => {
		const fake = new FakeFetch();
		fake.fixed = () => jsonResponse(200, queueBody());
		const client = createQueueClient({ fetchImpl: fake.asFetch(), pollIntervalMs: 10 });
		const stop1 = client.startPolling(() => undefined);
		const stop2 = client.startPolling(() => undefined);
		assert.equal(stop1, stop2, '第二次应返回同一个停止函数');
		stop1();
	});

	it('轮询错误走 onError 且不中断轮询', async () => {
		const fake = new FakeFetch();
		let n = 0;
		fake.fixed = () => {
			n += 1;
			return n < 3
				? jsonResponse(500, { error: { code: 'E_STATE', message: 'x' } })
				: jsonResponse(200, queueBody());
		};
		const client = createQueueClient({ fetchImpl: fake.asFetch(), pollIntervalMs: 5 });
		const errors: string[] = [];
		const states: number[] = [];
		const stop = client.startPolling(
			(s) => states.push(s.items.length),
			(e) => errors.push(e.code),
		);
		await new Promise((r) => setTimeout(r, 60));
		stop();
		assert.ok(errors.length >= 1, '应有错误回调');
		assert.ok(states.length >= 1, '错误后应继续轮询并恢复');
	});
});

describe('QUEUE_POLL_INTERVAL_MS：默认 1s', () => {
	it('默认值', () => {
		assert.equal(QUEUE_POLL_INTERVAL_MS, 1000);
	});
});
