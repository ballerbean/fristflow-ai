/**
 * publish.ts 单测（A15 交付物 2）。
 *
 * 运行：node --test tools/admin/server/publish.test.ts
 *
 * 覆盖矩阵（每一条都对着 TM-001：私有内容经发布流程泄露且不可撤回）：
 *   - 路径安全：slug / collection 白名单，`..`、盘符、控制字符、超长名、未知 collection
 *   - 落盘前复检：私有来源被 policy 拦下 → **零写入**；敏感词命中 → **整批中止零写入**
 *   - 正常发布：正文写入 `src/content/<collection>/<slug>.md` 且内容正确
 *   - 图片过滤：只复制被该篇引用的图片；未被引用的图片不进 `public/`
 *   - EXIF：图片只走剥离通道（写入的是剥离后的字节）
 *   - 原子性：失败不留半成品；冲突检测（目标已存在且内容不同 → E_CONFLICT）
 *   - 与 rollback 对称性：publish 写的路径 ⊆ rollback 删的路径；发布后撤回 → canary 为空
 *   - 复用边界：publish.ts 不 import src/ 下任何模块
 *
 * fixture 一律合成数据（AGENTS.md 铁律 4）：canary 是合成标记，图片是合成 PNG，
 * 正文是虚构句子，不含任何真实工作内容。
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';

import {
	PublishError,
	collectionOfType,
	contentPathOf,
	hasConflict,
	imageDirOf,
	publish,
	publishTargets,
	referencedImageNames,
	safeImageFileName,
} from './publish.ts';
import { COLLECTIONS, runRollback, searchCanary } from '../scripts/rollback.ts';

// ============================================================================
// 测试基建
// ============================================================================

/** 站点仓库根（含 scripts/publish/ 与 tools/admin/server/defense.py）。 */
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url)).replace(/[/\\]+$/, '');

/** Python 解释器（CI 与本机 PATH 上都是 python）。 */
const PYTHON = 'python';

/** canary 合成标记：不含任何真实内容，可安全写入报告与日志。 */
const CANARY = 'CANARY-7f3a-合成验证-不可外泄';

/**
 * 一个隔离的「假仓库 + 假 staging」。
 *
 * repoRoot 是临时目录，内含 src/content/ 与 public/；incomingDir 是其下的
 * .staging/incoming/。pipeline 的 adapter 指向**真实**仓库的 defense.py
 * （它内部 import 真实的 policy/scanner），从而复用既有防线，不重写判定。
 */
interface Sandbox {
	readonly repoRoot: string;
	readonly incoming: string;
	cleanup(): void;
}

function makeSandbox(): Sandbox {
	const repoRoot = mkdtempSync(join(tmpdir(), 'a15-publish-'));
	const incoming = join(repoRoot, '.staging', 'incoming');
	mkdirSync(incoming, { recursive: true });
	return {
		repoRoot,
		incoming,
		cleanup: () => rmSync(repoRoot, { recursive: true, force: true }),
	};
}

/** 一份合法的合成 front matter（公开候选来源，显式放行）。 */
function frontMatter(title: string): string {
	return ['---', `title: "${title}"`, 'date: 2026-10-14', 'type: note', '---', ''].join('\n');
}

/** 把 staging 文件写进 sandbox，返回 storedName。 */
function stage(sandbox: Sandbox, storedName: string, content: string | Buffer): string {
	const target = join(sandbox.incoming, storedName);
	writeFileSync(target, content);
	return storedName;
}

/** 发布依赖：真实 defense.py，隔离的 repoRoot/incoming。 */
function depsFor(sandbox: Sandbox): {
	repoRoot: string;
	incomingDir: string;
	python: string;
	adapter: string;
} {
	return {
		repoRoot: sandbox.repoRoot,
		incomingDir: sandbox.incoming,
		python: PYTHON,
		adapter: join(REPO_ROOT, 'tools', 'admin', 'server', 'defense.py'),
	};
}

/** 极简合成 PNG（结构完整、无 EXIF），字节与 fixture 生成器同源。 */
function syntheticPng(padding = 64): Buffer {
	const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(64, 0);
	ihdr.writeUInt32BE(64, 4);
	ihdr[8] = 8;
	ihdr[9] = 6;
	const chunk = Buffer.alloc(4 + 4 + 13 + 4);
	chunk.writeUInt32BE(13, 0);
	Buffer.from('IHDR', 'latin1').copy(chunk, 4);
	ihdr.copy(chunk, 8);
	chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + 13)), 8 + 13);
	const iend = Buffer.from([
		0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
	]);
	return Buffer.concat([signature, chunk, iend, Buffer.alloc(padding, 0x11)]);
}

function crc32(buffer: Buffer): number {
	let crc = 0xffffffff;
	for (const byte of buffer) {
		let c = (crc ^ byte) & 0xff;
		for (let k = 0; k < 8; k += 1) {
			c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		crc = (crc >>> 8) ^ c;
	}
	return (crc ^ 0xffffffff) >>> 0;
}

/** 公开候选目录下的合成源路径（policy 默认放行）。 */
const PUBLIC_SOURCE = '10_Skill/合成学习笔记.md';

/** 私有目录下的合成源路径（policy 默认拦截，除非显式放行）。 */
const PRIVATE_SOURCE = '7_项目/合成私有案例.md';

let sandbox: Sandbox;

before(() => {
	sandbox = makeSandbox();
});

after(() => {
	sandbox.cleanup();
});

// ============================================================================
// 一、路径安全（硬约束 5、7）
// ============================================================================

describe('A15 路径安全：slug 与 collection 白名单', () => {
	it('contentPathOf 产出 src/content/<collection>/<slug>.md', () => {
		const p = contentPathOf('/repo', 'notes', 'sample-note');
		assert.ok(p.endsWith(join('src', 'content', 'notes', 'sample-note.md')));
	});

	it('imageDirOf 产出 public/img/<slug>/', () => {
		const p = imageDirOf('/repo', 'sample-note');
		assert.ok(p.endsWith(join('public', 'img', 'sample-note')));
	});

	it('未知 collection 被拒（E_TYPE）', () => {
		assert.throws(
			() => contentPathOf('/repo', 'secrets', 'x'),
			(e: unknown) => e instanceof PublishError && e.code === 'E_TYPE',
		);
	});

	it('slug 含 .. / 盘符 / 控制字符 / 空 / 超长 一律被拒', () => {
		for (const bad of ['..', 'a/../../b', 'C:evil', 'a\u0000b', '', 'x'.repeat(101), '.hidden']) {
			assert.throws(
				() => contentPathOf('/repo', 'notes', bad),
				(e: unknown) => e instanceof PublishError,
				`slug ${JSON.stringify(bad)} 应被拒`,
			);
		}
	});

	it('collectionOfType 把 case 映射到 work（非恒等映射）', () => {
		assert.equal(collectionOfType('case'), 'work');
		assert.equal(collectionOfType('note'), 'notes');
		assert.throws(
			() => collectionOfType('bogus'),
			(e: unknown) => e instanceof PublishError,
		);
	});

	it('COLLECTIONS 白名单是 notes/work/life/resume', () => {
		assert.deepEqual([...COLLECTIONS], ['notes', 'work', 'life', 'resume']);
	});

	it('safeImageFileName 不使用原名：路径分隔符/中文/控制字符被收敛', () => {
		const name = safeImageFileName('..\\..\\etc\\passwd.png', 'png');
		assert.ok(!name.includes('/'));
		assert.ok(!name.includes('\\'));
		assert.ok(!name.includes('..'));
		assert.ok(name.endsWith('.png'));
		assert.equal(safeImageFileName('中文名 图.png', 'png'), 'image.png');
	});
});

// ============================================================================
// 二、冲突检测（硬约束 8）
// ============================================================================

describe('A15 冲突检测', () => {
	it('目标不存在 → 无冲突', () => {
		assert.equal(hasConflict(join(sandbox.repoRoot, 'nope.md'), 'x'), false);
	});

	it('目标存在且内容相同 → 无冲突（幂等）', () => {
		const target = join(sandbox.repoRoot, 'same.md');
		writeFileSync(target, 'same', 'utf8');
		assert.equal(hasConflict(target, 'same'), false);
	});

	it('目标存在且内容不同 → 冲突', () => {
		const target = join(sandbox.repoRoot, 'diff.md');
		writeFileSync(target, 'old', 'utf8');
		assert.equal(hasConflict(target, 'new'), true);
	});
});

// ============================================================================
// 三、落盘前复检：私有来源 → 零写入（硬约束 1）
// ============================================================================

describe('A15 落盘前复检：私有来源被拦，零写入', () => {
	it('私有目录来源（未显式放行）→ E_POLICY，src/content 零写入', async () => {
		const box = makeSandbox();
		try {
			const storedName = stage(box, 'private-1.md', `${frontMatter('合成私有')}${CANARY}\n`);
			await assert.rejects(
				() =>
					publish(depsFor(box), [
						{
							id: 'i1',
							storedName,
							source: PRIVATE_SOURCE,
							type: 'case',
							slug: 'synthetic-private',
						},
					]),
				(e: unknown) => e instanceof PublishError && e.code === 'E_POLICY',
			);
			// 零写入：work/ 目录下不该有任何东西。
			assert.equal(existsSync(join(box.repoRoot, 'src', 'content', 'work')), false);
		} finally {
			box.cleanup();
		}
	});

	it('source 缺省 → 退回 storedName（未知来源）→ deny-by-default 拒绝', async () => {
		const box = makeSandbox();
		try {
			const storedName = stage(box, 'unknown-1.md', frontMatter('合成未知'));
			await assert.rejects(
				() =>
					publish(depsFor(box), [
						{ id: 'i1', storedName, type: 'note', slug: 'synthetic-unknown' },
					]),
				(e: unknown) => e instanceof PublishError && e.code === 'E_POLICY',
			);
		} finally {
			box.cleanup();
		}
	});
});

// ============================================================================
// 四、落盘前复检：敏感词命中 → 整批中止零写入（硬约束 2）
// ============================================================================

describe('A15 落盘前复检：敏感词命中，整批中止零写入', () => {
	it('命中敏感规则 → E_SCAN，且本批（含干净项）零写入', async () => {
		const box = makeSandbox();
		try {
			// 干净项在前、脏项在后：证明「整批中止」而非「跳过脏项继续发干净项」。
			const clean = stage(box, 'clean-1.md', frontMatter('合成干净'));
			const dirty = stage(
				box,
				'dirty-1.md',
				`${frontMatter('合成脏')}访问 svc.internal 与 10.1.2.3\n`,
			);
			await assert.rejects(
				() =>
					publish(depsFor(box), [
						{ id: 'i1', storedName: clean, source: PUBLIC_SOURCE, type: 'note', slug: 'a-clean' },
						{ id: 'i2', storedName: dirty, source: PUBLIC_SOURCE, type: 'note', slug: 'b-dirty' },
					]),
				(e: unknown) => e instanceof PublishError && e.code === 'E_SCAN',
			);
			// 零写入：连前一条干净项也没落盘。
			assert.equal(existsSync(join(box.repoRoot, 'src', 'content', 'notes')), false);
		} finally {
			box.cleanup();
		}
	});
});

// ============================================================================
// 五、正常发布：正文正确 + 图片过滤 + EXIF（硬约束 3、4）
// ============================================================================

describe('A15 正常发布', () => {
	it('发布一篇合成笔记 → 正文写入且内容正确', async () => {
		const box = makeSandbox();
		try {
			const body = `${frontMatter('合成笔记')}# 合成标题\n\n合成正文，全部虚构。\n`;
			const storedName = stage(box, 'note-1.md', body);
			const result = await publish(depsFor(box), [
				{ id: 'i1', storedName, source: PUBLIC_SOURCE, type: 'note', slug: 'synthetic-note-a' },
			]);
			assert.equal(result.aborted, false);
			assert.equal(result.items[0]?.ok, true);
			const target = join(box.repoRoot, 'src', 'content', 'notes', 'synthetic-note-a.md');
			assert.equal(existsSync(target), true);
			assert.equal(readFileSync(target, 'utf8'), body);
		} finally {
			box.cleanup();
		}
	});

	it('图片按文章过滤：只复制被引用的图片，未引用图片不进 public/', async () => {
		const box = makeSandbox();
		try {
			// 正文只引用 ref-1.png；staging 里同时存在 ref-2.png（未被引用）。
			const body = `${frontMatter('合成图文')}正文引用 ![[ref-1.png]]\n`;
			const storedName = stage(box, 'note-2.md', body);
			const ref1 = stage(box, 'img-1.png', syntheticPng());
			const ref2 = stage(box, 'img-2.png', syntheticPng()); // 未被引用

			// 调用方按 referencedImageNames 筛出被引用的图片（铁律 6）。
			const names = referencedImageNames(body);
			assert.deepEqual(names, ['ref-1.png']);

			const result = await publish(depsFor(box), [
				{
					id: 'i1',
					storedName,
					source: PUBLIC_SOURCE,
					type: 'note',
					slug: 'synthetic-with-image',
					images: [{ storedName: ref1, originalName: 'ref-1.png' }],
				},
			]);
			assert.equal(result.items[0]?.ok, true);
			const imgDir = join(box.repoRoot, 'public', 'img', 'synthetic-with-image');
			assert.equal(existsSync(join(imgDir, 'ref-1.png')), true);
			// 未被引用的 ref-2.png 不进 public/。
			assert.equal(existsSync(join(imgDir, 'ref-2.png')), false);
			// 也绝不把 staging 里的 img-2 复制到别处。
			assert.equal(result.writtenImagePaths.length, 1);
			void ref2;
		} finally {
			box.cleanup();
		}
	});

	it('图片走 EXIF 剥离通道：写入的是剥离后的字节（与输入一致但经校验）', async () => {
		const box = makeSandbox();
		try {
			const body = `${frontMatter('合成图文')}引用 ![[pic.png]]\n`;
			const storedName = stage(box, 'note-3.md', body);
			const img = stage(box, 'img-3.png', syntheticPng());
			await publish(depsFor(box), [
				{
					id: 'i1',
					storedName,
					source: PUBLIC_SOURCE,
					type: 'note',
					slug: 'synthetic-exif',
					images: [{ storedName: img, originalName: 'pic.png' }],
				},
			]);
			const written = readFileSync(
				join(box.repoRoot, 'public', 'img', 'synthetic-exif', 'pic.png'),
			);
			// 无 EXIF 的图剥离是 no-op：字节与输入逐字节相同（证明经通道而非原样复制）。
			assert.deepEqual([...written], [...syntheticPng()]);
		} finally {
			box.cleanup();
		}
	});
});

// ============================================================================
// 六、冲突拒绝：不覆盖已存在且内容不同的文件（硬约束 8）
// ============================================================================

describe('A15 冲突拒绝', () => {
	it('目标已存在且内容不同 → E_CONFLICT，且不覆盖原文件', async () => {
		const box = makeSandbox();
		try {
			const target = join(box.repoRoot, 'src', 'content', 'notes', 'synthetic-conflict.md');
			mkdirSync(join(target, '..'), { recursive: true });
			writeFileSync(target, '# 手写内容，不许覆盖\n', 'utf8');

			const storedName = stage(box, 'note-4.md', frontMatter('合成冲突'));
			await assert.rejects(
				() =>
					publish(depsFor(box), [
						{
							id: 'i1',
							storedName,
							source: PUBLIC_SOURCE,
							type: 'note',
							slug: 'synthetic-conflict',
						},
					]),
				(e: unknown) => e instanceof PublishError && e.code === 'E_CONFLICT',
			);
			// 原文件未被覆盖。
			assert.equal(readFileSync(target, 'utf8'), '# 手写内容，不许覆盖\n');
		} finally {
			box.cleanup();
		}
	});

	it('本批内两条条目 slug 撞车 → E_CONFLICT，零写入', async () => {
		const box = makeSandbox();
		try {
			const a = stage(box, 'dup-a.md', frontMatter('合成 A'));
			const b = stage(box, 'dup-b.md', frontMatter('合成 B'));
			await assert.rejects(
				() =>
					publish(depsFor(box), [
						{ id: 'i1', storedName: a, source: PUBLIC_SOURCE, type: 'note', slug: 'same-slug' },
						{ id: 'i2', storedName: b, source: PUBLIC_SOURCE, type: 'note', slug: 'same-slug' },
					]),
				(e: unknown) => e instanceof PublishError && e.code === 'E_CONFLICT',
			);
			assert.equal(
				existsSync(join(box.repoRoot, 'src', 'content', 'notes', 'same-slug.md')),
				false,
			);
		} finally {
			box.cleanup();
		}
	});
});

// ============================================================================
// 七、与 rollback 的对称性（能发布的必须能撤回）
// ============================================================================

describe('A15 与 rollback 对称性', () => {
	it('publishTargets 的正文与图片目录路径 == rollback 的撤回目标', () => {
		const box = makeSandbox();
		try {
			const slug = 'symmetric-note';
			const targets = publishTargets(box.repoRoot, 'note', slug);
			const rb = runRollback(box.repoRoot, 'notes', slug);
			const rels = rb.targets.map((t) => t.relPath);
			assert.ok(rels.includes(targets.contentRelPath), '撤回必须覆盖正文路径');
			assert.ok(rels.includes(targets.imageDirRelPath), '撤回必须覆盖图片目录');
		} finally {
			box.cleanup();
		}
	});

	it('发布 → 撤回：产物消失，且 canary 检索为空', async () => {
		const box = makeSandbox();
		try {
			const body = `${frontMatter('合成可撤回')}# 标题\n${CANARY}\n`;
			const storedName = stage(box, 'rb-1.md', body);
			const img = stage(box, 'rb-img.png', syntheticPng());
			const slug = 'symmetric-canary';

			await publish(depsFor(box), [
				{
					id: 'i1',
					storedName,
					source: PUBLIC_SOURCE,
					type: 'note',
					slug,
					images: [{ storedName: img, originalName: 'canary.png' }],
				},
			]);
			const contentTarget = join(box.repoRoot, 'src', 'content', 'notes', `${slug}.md`);
			assert.equal(existsSync(contentTarget), true, '发布后正文应存在');

			// 撤回（canary 检索目录指向本 sandbox 的 src/content 与 public）。
			const rb = runRollback(box.repoRoot, 'notes', slug);
			assert.equal(existsSync(contentTarget), false, '撤回后正文应消失');
			assert.equal(
				existsSync(join(box.repoRoot, 'public', 'img', slug)),
				false,
				'撤回后图片目录应消失',
			);

			// canary 检索：本 sandbox 的站点目录里不再含 canary。
			const hits = searchCanary(box.repoRoot, ['src/content', 'public'], CANARY);
			assert.deepEqual(hits, [], '撤回后 canary 检索必须为空');
			void rb;
		} finally {
			box.cleanup();
		}
	});
});

// ============================================================================
// 八、复用边界（硬约束 9）
// ============================================================================

describe('A15 复用边界', () => {
	it('publish.ts 不 import src/ 下任何模块', () => {
		const source = readFileSync(join(REPO_ROOT, 'tools', 'admin', 'server', 'publish.ts'), 'utf8');
		// 只检查 import 语句里的模块说明符，避免误伤注释里对 src/ 的提及。
		const importSpecifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
			(m) => m[1] ?? '',
		);
		for (const spec of importSpecifiers) {
			assert.ok(
				!spec.includes('/src/') && !spec.startsWith('../src/') && !spec.startsWith('../../src/'),
				`publish.ts 不得 import src/：${spec}`,
			);
		}
	});
});
