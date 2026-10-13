/**
 * rollback.ts 单测（A12 交付物 3）。
 *
 * 覆盖三件事：
 *   1. 撤回只删该条目的 `src/content/<collection>/<slug>.md` 与
 *      `public/img/<slug>/`，不碰其它条目（删错文件比不删更糟）。
 *   2. 路径安全：`..`、分隔符、盘符、超长名一律拒绝执行。
 *   3. canary 验证：撤回后产物里若仍含 canary，退出码为 2 并明确指出
 *      「重建并重新部署后才算撤干净」——对齐上线检查清单最后一条。
 *
 * fixture 一律合成数据（AGENTS.md 铁律 4）：canary 字符串是合成的，
 * 不含任何真实内容。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
	COLLECTIONS,
	EXIT_CLEAN,
	EXIT_ERROR,
	EXIT_STALE_ARTIFACT,
	RollbackInputError,
	exitCodeOf,
	formatReport,
	normalizeCollection,
	normalizeSlug,
	resolveTargets,
	runRollback,
	searchCanary,
} from './rollback.ts';

/** canary 合成标记：不含任何真实内容，可安全写入报告与日志。 */
const CANARY = 'CANARY-7f3a-合成验证-不可外泄';

/** 撤回 CLI 入口。 */
const CLI = 'C:/Fristflow_ai/tools/admin/scripts/rollback.ts';

/** 跑一次 CLI，返回退出码与 stdout（execFileSync 遇非零退出会抛错）。 */
function runCli(args: string[]): { code: number; stdout: string } {
	try {
		return { code: 0, stdout: execFileSync('node', [CLI, ...args], { encoding: 'utf8' }) };
	} catch (error) {
		const failed = error as { status?: number; stdout?: string };
		return { code: failed.status ?? EXIT_ERROR, stdout: failed.stdout ?? '' };
	}
}

/** 造一个最小假仓库：src/content/<col>/<slug>.md + public/img/<slug>/ */
function makeRepo(): { root: string; cleanup: () => void } {
	const root = mkdtempSync(join(tmpdir(), 'my-site-rollback-'));
	const mk = (rel: string, body = 'x'): string => {
		const full = join(root, rel);
		mkdirSync(join(full, '..'), { recursive: true });
		writeFileSync(full, body, 'utf8');
		return full;
	};
	mk('src/content/notes/sample-note-a.md', '# 合成示例 A\n');
	mk('src/content/notes/sample-note-b.md', '# 合成示例 B\n');
	mk('src/content/work/sample-case.md', '# 合成示例 C\n');
	mk('public/img/sample-note-a/photo-1.png', 'binary-ish');
	mk('public/img/sample-note-a/photo-2.png', 'binary-ish');
	mk('public/img/sample-note-b/other.png', 'binary-ish');
	return {
		root,
		cleanup: () => rmSync(root, { recursive: true, force: true }),
	};
}

/** 把仓库纳入 git，使 gitStatusFor 有东西可查。 */
function gitInit(root: string): void {
	execFileSync('git', ['init', '--quiet'], { cwd: root });
	execFileSync('git', ['config', 'user.email', 'synthetic@example.invalid'], { cwd: root });
	execFileSync('git', ['config', 'user.name', 'Synthetic'], { cwd: root });
	execFileSync('git', ['add', '-A'], { cwd: root });
	execFileSync('git', ['commit', '--quiet', '-m', 'synthetic fixture'], { cwd: root });
}

test('撤回移除条目 Markdown 与专属图片目录', () => {
	const repo = makeRepo();
	try {
		const result = runRollback(repo.root, 'notes', 'sample-note-a');
		const content = join(repo.root, 'src/content/notes/sample-note-a.md');
		const images = join(repo.root, 'public/img/sample-note-a');
		assert.equal(existsSync(content), false, '条目 Markdown 应被移除');
		assert.equal(existsSync(images), false, '专属图片目录应被移除');
		assert.equal(result.removals[0]?.status, 'removed');
		assert.equal(result.removals[1]?.status, 'removed');
		assert.equal(exitCodeOf(result), EXIT_CLEAN);
	} finally {
		repo.cleanup();
	}
});

test('撤回只影响指定条目，不碰其它条目与图片', () => {
	const repo = makeRepo();
	try {
		runRollback(repo.root, 'notes', 'sample-note-a');
		assert.ok(
			existsSync(join(repo.root, 'src/content/notes/sample-note-b.md')),
			'其它条目不得被删',
		);
		assert.ok(existsSync(join(repo.root, 'src/content/work/sample-case.md')), '其它集合不得被删');
		assert.ok(existsSync(join(repo.root, 'public/img/sample-note-b')), '其它条目图片不得被删');
	} finally {
		repo.cleanup();
	}
});

test('集合白名单：未知集合拒绝执行', () => {
	const repo = makeRepo();
	try {
		assert.throws(() => normalizeCollection('secrets'), RollbackInputError);
		assert.throws(() => runRollback(repo.root, 'secrets', 'whatever'), RollbackInputError);
		// 四个集合名与 src/lib/content-types.ts 对齐
		assert.deepEqual([...COLLECTIONS], ['notes', 'work', 'life', 'resume']);
	} finally {
		repo.cleanup();
	}
});

test('slug 路径穿越与非法形态一律拒绝', () => {
	const repo = makeRepo();
	try {
		for (const bad of [
			'../../.git/config',
			'..',
			'.',
			'a/b',
			'a\\b',
			'C:windows',
			'',
			'.hidden',
			`${'x'.repeat(101)}`,
		]) {
			assert.throws(
				() => normalizeSlug(bad),
				RollbackInputError,
				`slug ${JSON.stringify(bad)} 应被拒绝`,
			);
			assert.throws(() => runRollback(repo.root, 'notes', bad), RollbackInputError);
		}
		// 仓库完好：没有任何文件被删
		assert.ok(existsSync(join(repo.root, 'src/content/notes/sample-note-a.md')));
		assert.ok(existsSync(join(repo.root, 'public/img/sample-note-a/photo-1.png')));
	} finally {
		repo.cleanup();
	}
});

test('合法 slug 形态被接受', () => {
	for (const good of ['sample-note-a', 'Sample_Note.B', 'a1-b2_c3.d4']) {
		assert.equal(normalizeSlug(good), good);
	}
});

test('目标不存在时幂等：记为 missing，退出码仍为 0', () => {
	const repo = makeRepo();
	try {
		const result = runRollback(repo.root, 'notes', 'never-existed');
		assert.equal(result.removals[0]?.status, 'missing');
		assert.equal(result.removals[1]?.status, 'missing');
		assert.equal(exitCodeOf(result), EXIT_CLEAN, '重复撤回应是幂等操作');
	} finally {
		repo.cleanup();
	}
});

test('重复撤回同一条目幂等（第一次删干净，第二次全部 missing）', () => {
	const repo = makeRepo();
	try {
		runRollback(repo.root, 'notes', 'sample-note-a');
		const second = runRollback(repo.root, 'notes', 'sample-note-a');
		assert.ok(second.removals.every((r) => r.status === 'missing'));
		assert.equal(exitCodeOf(second), EXIT_CLEAN);
	} finally {
		repo.cleanup();
	}
});

test('撤回后报告 git 状态（只含受影响路径）', () => {
	const repo = makeRepo();
	try {
		gitInit(repo.root);
		const result = runRollback(repo.root, 'notes', 'sample-note-a');
		assert.ok(result.gitStatusLines.length >= 1, '应有删除标记');
		for (const line of result.gitStatusLines) {
			assert.match(line, /sample-note-a/, '只应报告受影响路径');
		}
	} finally {
		repo.cleanup();
	}
});

test('canary 未命中 → 退出码 0', () => {
	const repo = makeRepo();
	try {
		mkdirSync(join(repo.root, 'dist', 'notes'), { recursive: true });
		writeFileSync(join(repo.root, 'dist', 'notes', 'index.html'), '<html>干净产物</html>', 'utf8');
		const result = runRollback(repo.root, 'notes', 'sample-note-a', CANARY);
		assert.equal(result.canaryChecked, true);
		assert.deepEqual(result.canaryHits, []);
		assert.equal(exitCodeOf(result), EXIT_CLEAN);
		assert.match(formatReport(result), /均未命中/);
	} finally {
		repo.cleanup();
	}
});

test('canary 命中 → 退出码 2，并指出需重建部署（撤下只控制未来部署）', () => {
	const repo = makeRepo();
	try {
		// 撤回前的构建产物里残留 canary
		mkdirSync(join(repo.root, 'dist', 'notes', 'sample-note-a'), { recursive: true });
		writeFileSync(
			join(repo.root, 'dist', 'notes', 'sample-note-a', 'index.html'),
			`<html>${CANARY}</html>`,
			'utf8',
		);
		mkdirSync(join(repo.root, 'staging', 'notes', 'sample-note-a'), { recursive: true });
		writeFileSync(
			join(repo.root, 'staging', 'notes', 'sample-note-a', 'index.md'),
			`# 残留\n${CANARY}\n`,
			'utf8',
		);
		const result = runRollback(repo.root, 'notes', 'sample-note-a', CANARY);

		assert.equal(result.removals[0]?.status, 'removed', '源文件仍应已移除');
		assert.equal(result.canaryHits.length, 2, 'dist 与 staging 各一处');
		assert.ok(result.canaryHits.some((h) => h.startsWith('dist/')));
		assert.ok(result.canaryHits.some((h) => h.startsWith('staging/')));
		assert.equal(exitCodeOf(result), EXIT_STALE_ARTIFACT);

		const report = formatReport(result);
		assert.match(report, /重新构建并部署/);
		assert.match(report, /只能控制未来部署/);
	} finally {
		repo.cleanup();
	}
});

test('canary 检索跳过二进制与超大文件，不因读取失败而报命中', () => {
	const repo = makeRepo();
	try {
		mkdirSync(join(repo.root, 'dist'), { recursive: true });
		// 二进制文件（非 UTF-8）——应被跳过而非崩溃
		writeFileSync(join(repo.root, 'dist', 'blob.bin'), Buffer.from([0xff, 0xfe, 0x00, 0x01]));
		// 超大文本——跳过
		writeFileSync(join(repo.root, 'dist', 'huge.txt'), 'y'.repeat(9 * 1024 * 1024));
		// 含 canary 的文本——应命中
		writeFileSync(join(repo.root, 'dist', 'hit.txt'), CANARY, 'utf8');

		const hits = searchCanary(repo.root, ['dist'], CANARY);
		assert.deepEqual(hits, ['dist/hit.txt']);
	} finally {
		repo.cleanup();
	}
});

test('不检索的目录不存在时静默跳过', () => {
	const repo = makeRepo();
	try {
		assert.deepEqual(
			searchCanary(repo.root, ['dist', 'staging', '.staging', 'dist-staging'], CANARY),
			[],
		);
	} finally {
		repo.cleanup();
	}
});

test('resolveTargets 指向 src/content 与 public/img，且为纯计算', () => {
	const repo = makeRepo();
	try {
		const targets = resolveTargets(repo.root, 'work', 'sample-case');
		assert.equal(targets.length, 2);
		assert.equal(targets[0]?.relPath, 'src/content/work/sample-case.md');
		assert.equal(targets[1]?.relPath, 'public/img/sample-case');
		assert.equal(targets[0]?.kind, 'content');
		assert.equal(targets[1]?.kind, 'images');
	} finally {
		repo.cleanup();
	}
});

test('未提供 canary 时不检索产物（canaryChecked = false）', () => {
	const repo = makeRepo();
	try {
		const result = runRollback(repo.root, 'notes', 'sample-note-a');
		assert.equal(result.canaryChecked, false);
		assert.deepEqual(result.canaryHits, []);
		assert.equal(exitCodeOf(result), EXIT_CLEAN);
	} finally {
		repo.cleanup();
	}
});

test('CLI 缺参返回退出码 1 并打印用法', () => {
	// execFileSync 遇到非零退出会抛错，stdout/status 挂在 error 上。
	// 用返回值三元而非「先初始化再在 catch 里赋值」：后者的初始值永远用不到，
	// ESLint 的 no-useless-assignment 会正确地指出这是死代码。
	const outcome = runCli([]);
	assert.equal(outcome.code, EXIT_ERROR);
	assert.match(outcome.stdout, /用法/);
});

test('CLI 端到端：撤回 + canary 命中 → 进程退出码 2', () => {
	const repo = makeRepo();
	try {
		mkdirSync(join(repo.root, 'dist', 'notes', 'sample-note-a'), { recursive: true });
		writeFileSync(join(repo.root, 'dist', 'notes', 'sample-note-a', 'index.html'), CANARY, 'utf8');
		const outcome = runCli([
			'--repo-root',
			repo.root,
			'--collection',
			'notes',
			'--slug',
			'sample-note-a',
			'--canary',
			CANARY,
		]);
		assert.equal(outcome.code, EXIT_STALE_ARTIFACT);
		assert.match(outcome.stdout, /重新构建并部署/);
		assert.equal(existsSync(join(repo.root, 'src/content/notes/sample-note-a.md')), false);
	} finally {
		repo.cleanup();
	}
});

test('CLI 端到端：干净撤回 → 进程退出码 0', () => {
	const repo = makeRepo();
	try {
		const outcome = runCli(['--repo-root', repo.root, '-c', 'work', '-s', 'sample-case']);
		assert.equal(outcome.code, EXIT_CLEAN);
		assert.match(outcome.stdout, /撤回目标：work\/sample-case/);
		assert.match(outcome.stdout, /已移除/);
		assert.equal(existsSync(join(repo.root, 'src/content/work/sample-case.md')), false);
	} finally {
		repo.cleanup();
	}
});

test('CLI 端到端：未知集合 / 非法 slug → 进程退出码 1，且不删任何文件', () => {
	const repo = makeRepo();
	try {
		const badCollection = runCli(['--repo-root', repo.root, '-c', 'secrets', '-s', 'x']);
		assert.equal(badCollection.code, EXIT_ERROR);
		const badSlug = runCli(['--repo-root', repo.root, '-c', 'notes', '-s', '../etc/passwd']);
		assert.equal(badSlug.code, EXIT_ERROR);
		assert.ok(existsSync(join(repo.root, 'src/content/notes/sample-note-a.md')));
		assert.ok(existsSync(join(repo.root, 'src/content/work/sample-case.md')));
	} finally {
		repo.cleanup();
	}
});

test('移除失败时退出码为 1（不假装成功）', () => {
	const repo = makeRepo();
	try {
		const targets = resolveTargets(repo.root, 'notes', 'sample-note-a');
		const contentTarget = targets[0];
		assert.ok(contentTarget !== undefined);
		const fake = {
			collection: 'notes' as const,
			slug: 'sample-note-a',
			targets,
			removals: [{ target: contentTarget, status: 'error' as const, reason: '权限不足' }],
			gitStatusLines: [],
			canaryHits: [],
			canaryChecked: false,
		};
		assert.equal(exitCodeOf(fake), EXIT_ERROR);
		assert.match(formatReport(fake), /移除失败：权限不足/);
	} finally {
		repo.cleanup();
	}
});
