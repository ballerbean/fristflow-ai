/**
 * B2 测试：admin 知识库导入（vault 候选列表 + 入队）。
 *
 * 运行：node --test tools/admin/server/vault.test.ts
 *
 * 覆盖矩阵（对齐 docs/admin融入主程序与数据填充方案.md §2.2 与看板卡硬约束）：
 *   - vault 根解析：env 注入、缺省、空白（不猜路径）
 *   - 候选列表契约：只认 source/title/date/reason 四键；响应里多出的
 *     body/summary/text 字段在本层被丢弃（契约收窄，渲染不到正文）
 *   - 入队：policy 放行 → 归一 → staging 落盘 → 队列可观测；
 *     policy 拒绝 / 归一失败 → 只拒该篇（逐篇失败不连坐），其余不受影响
 *   - 入队时**不信任前端传来的列表**：policy 在 importOne 里重跑一次
 *     （fake adapter 按 source 内容判放行，证明判定真发生了）
 *
 * fixture 全部为合成数据（AGENTS.md 安全铁律 4）：合成 vault + 假
 * defense adapter（canned JSON），不读真实知识库、不起真 Python 管线。
 */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import {
	VAULT_ROOT_ENV,
	importCandidates,
	listCandidates,
	parseCandidates,
	resolveVaultRoot,
	type VaultDeps,
} from './vault.ts';
import { UploadQueue } from './queue.ts';

// ============================================================================
// 测试基建
// ============================================================================

let root: string;
let vault: string;
let incoming: string;
let adapter: string;

/** 合成 vault 里的一篇「公开候选」正文（front matter 四字段 → 站点六字段的映射对象）。 */
const CANDIDATE_SOURCE = '10_Skill/合成候选笔记.md';

/** 假 defense.py：按 --step 返回 canned JSON。policy 按 source 是否含「私有」判放行。 */
const FAKE_ADAPTER = `
import json, sys

step = sys.argv[sys.argv.index('--step') + 1] if '--step' in sys.argv else ''
payload = json.load(sys.stdin)

if step == 'policy':
    allowed = '私有' not in payload.get('source', '')
    print(json.dumps({'allowed': allowed, 'reason': '假适配器判定'}, ensure_ascii=False))
elif step == 'normalize':
    if payload.get('source', '').find('坏字段') >= 0:
        print(json.dumps({'ok': False, 'kind': 'mapping', 'reason': '假适配器：字段映射失败'}, ensure_ascii=False))
    else:
        route = payload.get('route', '')
        print(json.dumps({
            'ok': True,
            'markdown': '---\\ntitle: 合成候选笔记\\n---\\n\\n合成正文。',
            'title': '合成候选笔记',
            'date': '2026-10-01',
            'summary': '合成摘要。',
            'tags': ['合成'],
            'slug': route.rstrip('/').rsplit('/', 1)[-1],
            'collection': 'notes',
            'images': [],
        }, ensure_ascii=False))
elif step == 'candidates':
    print(json.dumps({'candidates': [
        {'source': '10_Skill/合成候选笔记.md', 'title': '合成候选笔记', 'date': '2026-10-01', 'reason': '假适配器放行'},
    ]}, ensure_ascii=False))
else:
    print(json.dumps({'error': '未知步骤'}, ensure_ascii=False))
`;

before(async () => {
	root = await mkdtemp(join(tmpdir(), 'b2-vault-'));
	vault = join(root, 'vault');
	incoming = join(root, 'incoming');
	adapter = join(root, 'fake-defense.py');
	await mkdir(join(vault, '10_Skill'), { recursive: true });
	await mkdir(incoming, { recursive: true });
	await writeFile(
		join(vault, ...CANDIDATE_SOURCE.split('/')),
		'---\ncreated: 2026-10-01\n---\n\n# 合成候选笔记\n\n合成正文。\n',
		'utf8',
	);
	await writeFile(
		join(vault, '10_Skill', '私有合成笔记.md'),
		'---\ncreated: 2026-10-01\n---\n\n# 私有合成笔记\n',
		'utf8',
	);
	await writeFile(
		join(vault, '10_Skill', '坏字段合成笔记.md'),
		'---\ncreated: 2026-10-01\n---\n\n# 坏字段合成笔记\n',
		'utf8',
	);
	await writeFile(adapter, FAKE_ADAPTER, 'utf8');
});

after(async () => {
	await rm(root, { recursive: true, force: true });
});

/** 默认 deps：合成 vault + 假 adapter + 持久化关闭的队列。 */
function makeDeps(overrides: Partial<VaultDeps> = {}): VaultDeps {
	return {
		repoRoot: root,
		python: 'python',
		adapter,
		vaultRoot: vault,
		incomingDir: incoming,
		queue: new UploadQueue({ incomingDir: incoming, persist: false }),
		...overrides,
	};
}

/** 每个入队用例一个全新的 incoming 目录：staging 断言（落盘/零残留）不串味。 */
async function makeIsolatedDeps(): Promise<VaultDeps> {
	const fresh = await mkdtemp(join(root, 'incoming-'));
	return makeDeps({
		incomingDir: fresh,
		queue: new UploadQueue({ incomingDir: fresh, persist: false }),
	});
}

/** 目录下的文件名清单（断言 staging 落盘与零残留）。 */
async function fileNames(dir: string): Promise<string[]> {
	try {
		return await readdir(dir);
	} catch {
		return [];
	}
}

// ============================================================================
// 一、vault 根解析（B2-1：不猜路径）
// ============================================================================

describe('vault 根解析', () => {
	it('env 有值 → 返回去空白后的路径', () => {
		assert.equal(resolveVaultRoot({ [VAULT_ROOT_ENV]: '  C:/合成库  ' }), 'C:/合成库');
	});

	it('env 缺省/空白/非字符串 → null（调用方据此返回「功能未配置」）', () => {
		assert.equal(resolveVaultRoot({}), null);
		assert.equal(resolveVaultRoot({ [VAULT_ROOT_ENV]: '   ' }), null);
		assert.equal(resolveVaultRoot({ [VAULT_ROOT_ENV]: undefined }), null);
	});
});

// ============================================================================
// 二、候选列表契约（B2-2：只返元数据；本层只认四个键）
// ============================================================================

describe('候选列表', () => {
	it('正常响应 → 解析为候选数组', async () => {
		const candidates = await listCandidates(makeDeps());
		assert.equal(candidates.length, 1);
		assert.equal(candidates[0]?.source, CANDIDATE_SOURCE);
		assert.equal(candidates[0]?.title, '合成候选笔记');
		assert.equal(candidates[0]?.date, '2026-10-01');
	});

	it('parseCandidates 丢掉落榜键：响应多出 body/summary/text 也不进结果', () => {
		// 契约收窄的直接证明：哪怕防线（或被做坏的适配器）返了正文字段，
		// parseCandidates 只认四键，正文到不了前端。
		const parsed = parseCandidates({
			candidates: [
				{
					source: '10_Skill/合成.md',
					title: '合成',
					date: '2026-10-01',
					reason: '放行',
					body: '私有正文片段（合成）',
					summary: '私有摘要（合成）',
					text: '私有文本（合成）',
				},
			],
		});
		assert.equal(parsed.length, 1);
		const keys = Object.keys(parsed[0] ?? {}).sort();
		assert.deepEqual(keys, ['date', 'reason', 'source', 'title']);
	});

	it('parseCandidates 对畸形行抛错（防线输出被破坏，不静默跳过）', () => {
		// 与 parseImages 同取向：适配器返回的候选缺 source/title 不是「用户
		// 数据脏」，而是「防线契约被破坏」——静默跳过会让一份残缺列表看起来
		// 正常（「库里只有 3 篇可发」），比整页失败更难发现。
		assert.throws(
			() => parseCandidates({ candidates: [{ title: '缺 source' }, { source: 'x' }] }),
			/候选条目缺少字符串字段/,
		);
	});

	it('parseCandidates 对非对象/缺 candidates 键抛错（不返回空数组冒充正常）', () => {
		assert.throws(() => parseCandidates(null), /候选列表步骤返回的不是对象/);
		assert.throws(() => parseCandidates({}), /候选列表步骤返回缺少 candidates 数组/);
		assert.throws(
			() => parseCandidates({ candidates: 'not-array' }),
			/候选列表步骤返回缺少 candidates 数组/,
		);
	});
});

// ============================================================================
// 三、入队（B2-3/4：判定 → 归一 → staging → 队列；逐篇失败不连坐）
// ============================================================================

describe('入队', () => {
	it('放行候选 → 受理：staging 落盘、队列可观测、manifest 已归一', async () => {
		const deps = await makeIsolatedDeps();
		const outcome = await importCandidates(deps, [{ source: CANDIDATE_SOURCE, slug: 'sample-a' }]);
		assert.equal(outcome.rejected.length, 0);
		assert.equal(outcome.accepted.length, 1);
		const task = outcome.accepted[0];
		assert.ok(task !== undefined);
		assert.equal(task.stage, 'pending');
		assert.equal(task.manifest?.slug, 'sample-a');
		assert.equal(task.manifest?.route, '/notes/sample-a');
		assert.equal(task.manifest?.reviewed, true);
		// staging 里有一份正文：originalName 是 <slug>.md，storedName 是
		// UUID 重命名（不带扩展名，与上传通路同一约定）。
		const files = await fileNames(deps.incomingDir);
		assert.equal(files.length, 1);
		assert.match(task.originalName, /^sample-a\.md$/);
		assert.match(task.storedName, /^[0-9a-f-]{36}$/);
		// 队列快照能见到这一项（服务端是唯一真相源）。
		assert.equal(deps.queue.snapshot().items.length, 1);
	});

	it('policy 拒绝 → 只拒该篇（E_POLICY），staging 零残留', async () => {
		const deps = await makeIsolatedDeps();
		const outcome = await importCandidates(deps, [
			{ source: '10_Skill/私有合成笔记.md', slug: 'sample-private' },
		]);
		assert.equal(outcome.accepted.length, 0);
		assert.equal(outcome.rejected.length, 1);
		assert.equal(outcome.rejected[0]?.error.code, 'E_POLICY');
		assert.deepEqual(await fileNames(deps.incomingDir), []);
	});

	it('归一失败 → 只拒该篇（错误码来自适配器的 kind 映射）', async () => {
		const deps = await makeIsolatedDeps();
		const outcome = await importCandidates(deps, [
			{ source: '10_Skill/坏字段合成笔记.md', slug: 'sample-bad' },
		]);
		assert.equal(outcome.accepted.length, 0);
		assert.equal(outcome.rejected.length, 1);
		assert.equal(outcome.rejected[0]?.error.code, 'E_TYPE');
	});

	it('一批里好坏混合 → 好的入队、坏的被拒，互不影响（不连坐）', async () => {
		const deps = await makeIsolatedDeps();
		const outcome = await importCandidates(deps, [
			{ source: CANDIDATE_SOURCE, slug: 'sample-a' },
			{ source: '10_Skill/私有合成笔记.md', slug: 'sample-private' },
		]);
		assert.equal(outcome.accepted.length, 1);
		assert.equal(outcome.rejected.length, 1);
		assert.equal(outcome.rejected[0]?.error.code, 'E_POLICY');
	});

	it('本地校验先于子进程：slug 形态非法直接拒（E_TYPE）', async () => {
		const deps = await makeIsolatedDeps();
		const outcome = await importCandidates(deps, [{ source: CANDIDATE_SOURCE, slug: 'Bad_Slug' }]);
		assert.equal(outcome.accepted.length, 0);
		assert.equal(outcome.rejected[0]?.error.code, 'E_TYPE');
	});

	it('路径穿越在本地校验就被拒（E_TYPE，不起子进程）', async () => {
		const deps = await makeIsolatedDeps();
		const outcome = await importCandidates(deps, [{ source: '../库外.md', slug: 'sample-escape' }]);
		assert.equal(outcome.accepted.length, 0);
		assert.equal(outcome.rejected[0]?.error.code, 'E_TYPE');
	});

	it('空请求 → 空结果（不抛错）', async () => {
		const outcome = await importCandidates(await makeIsolatedDeps(), []);
		assert.deepEqual(outcome, { accepted: [], rejected: [] });
	});

	it('超过单次上限 → VaultInputError（请求级拒绝）', async () => {
		const deps = await makeIsolatedDeps();
		const requests = Array.from({ length: 6 }, (_unused, i) => ({
			source: CANDIDATE_SOURCE,
			slug: `sample-${i}`,
		}));
		await assert.rejects(() => importCandidates(deps, requests), /单次最多导入/);
	});
});
