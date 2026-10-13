/**
 * 一键撤回指定条目（A12 交付物 3）。
 *
 * 威胁定位：
 *     TM-007（撤稿不彻底）——内容已公开，撤下只能控制未来部署。
 *     TM-001（critical）——私有内容泄露且不可撤回。
 * 设计依据：docs/admin-架构设计.md §3.3「published 是终态，撤回是独立通道」；
 *           docs/上线检查清单.md 第三节最后一条。
 *
 * 撤回通道为什么独立于队列状态机
 *     `published` 在架构设计里是**终态、无任何合法出边**。已发布内容已经写进
 *     git 可见目录，回退必须走「移除文件 + git 提交 + 重新部署」，而不是把队列
 *     状态改回 `ready`——后者只会让状态机撒谎（文件还在磁盘上）。
 *
 * 撤回做什么
 *     移除 `src/content/<collection>/<slug>.md`
 *     移除 `public/img/<slug>/`（该条目专属图片目录）
 *     报告这两个路径的 git 状态
 *
 * 撤回**不**做什么（这点比做什么更重要）
 *     不改写 git 历史。内容一旦提交过，就留在历史里；`git filter-repo` 是
 *     另一次需要重新建模的操作（见上线检查清单第 2 条），不在本工具范围内。
 *     不删 staging 里别人的产物、不删 dist（那是构建产物，重新构建即更新）。
 *
 * 撤回后如何验证（canary）
 *     撤回只保证「源目录里没有了」，不保证「已部署的产物里没有了」——
 *     dist/ 还是撤回前那次构建的产物。因此本工具在移除后立刻用 canary
 *     合成标记检索 dist/ 与 staging/：
 *       命中 → 退出码 2，提示「重建并重新部署后才算撤干净」；
 *       未命中 → 退出码 0。
 *     这正面回应上线检查清单最后一条：**撤下只能控制未来部署**。
 *
 * 路径安全
 *     collection 走白名单（与 src/content.config.ts 对齐，见 COLLECTIONS）；
 *     slug 走字符白名单，拒绝 `..`、路径分隔符、盘符、空名、超长名。
 *     两者任一不符即拒绝执行——撤回工具自己绝不能成为删错文件的路径。
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** 内容集合白名单：与 src/lib/content-types.ts 的 COLLECTIONS 一一对应。 */
export const COLLECTIONS = ['notes', 'work', 'life', 'resume'] as const;

export type Collection = (typeof COLLECTIONS)[number];

/** slug 字符白名单：小写字母/数字/连字符/下划线/点，点不允许开头（防隐藏文件）。 */
const SLUG_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;

/** slug 最大长度。 */
export const MAX_SLUG_LENGTH = 100;

/** canary 检索的目录（相对仓库根）。 */
export const CANARY_SEARCH_DIRS = ['dist', 'staging', '.staging', 'dist-staging'] as const;

/** 退出码：0 撤回干净；2 撤回完成但产物仍含 canary（需重建部署）；1 用法/目标错误。 */
export const EXIT_CLEAN = 0;
export const EXIT_STALE_ARTIFACT = 2;
export const EXIT_ERROR = 1;

/** 单文件读取上限：超过视为二进制/超大产物，跳过而非读爆内存。 */
const MAX_SCAN_BYTES = 8 * 1024 * 1024;

/** 撤回目标。 */
export interface RollbackTarget {
	/** content = Markdown 条目；images = 该条目专属图片目录。 */
	kind: 'content' | 'images';
	/** 绝对路径。 */
	path: string;
	/** 相对仓库根的路径（用于报告与 git 查询）。 */
	relPath: string;
	/** 执行前是否存在。 */
	existed: boolean;
}

/** 单个目标的移除结果。 */
export interface RemovalResult {
	target: RollbackTarget;
	/** removed = 已删；missing = 本来就不存在（幂等）；error = 删除失败。 */
	status: 'removed' | 'missing' | 'error';
	/** status === 'error' 时的原因。 */
	reason?: string;
}

/** 一次撤回的完整结果。 */
export interface RollbackResult {
	collection: Collection;
	slug: string;
	targets: RollbackTarget[];
	removals: RemovalResult[];
	/** 受影响路径的 `git status --porcelain` 输出行。 */
	gitStatusLines: string[];
	/** canary 检索结果：命中的文件（相对仓库根）。 */
	canaryHits: string[];
	/** 是否执行了 canary 检索（未提供 canary 时为 false）。 */
	canaryChecked: boolean;
}

/** 入参非法。 */
export class RollbackInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'RollbackInputError';
	}
}

/** 校验并归一化 collection；非法抛 RollbackInputError。 */
export function normalizeCollection(collection: string): Collection {
	if (!COLLECTIONS.includes(collection as Collection)) {
		throw new RollbackInputError(
			`未知内容集合：${JSON.stringify(collection)}（只能是 ${COLLECTIONS.join(' / ')}）`,
		);
	}
	return collection as Collection;
}

/** 校验 slug；非法（含 `..`、分隔符、盘符、空名、超长）抛 RollbackInputError。 */
export function normalizeSlug(slug: string): string {
	if (typeof slug !== 'string' || slug.length === 0) {
		throw new RollbackInputError('slug 不能为空');
	}
	if (slug.length > MAX_SLUG_LENGTH) {
		throw new RollbackInputError(`slug 超长（> ${MAX_SLUG_LENGTH}）：${slug.slice(0, 20)}…`);
	}
	if (!SLUG_PATTERN.test(slug)) {
		throw new RollbackInputError(
			`slug 形态非法：${JSON.stringify(slug)}（只允许字母/数字/连字符/下划线/点，且不能以点开头）`,
		);
	}
	return slug;
}

/** 解析撤回目标（纯计算，不触碰文件系统之外的任何东西）。 */
export function resolveTargets(
	repoRoot: string,
	collection: string,
	slug: string,
): RollbackTarget[] {
	const col = normalizeCollection(collection);
	const name = normalizeSlug(slug);
	const root = resolve(repoRoot);

	const contentPath = join(root, 'src', 'content', col, `${name}.md`);
	const imagesPath = join(root, 'public', 'img', name);

	const targets: RollbackTarget[] = [
		{
			kind: 'content',
			path: contentPath,
			relPath: relative(root, contentPath).split(sep).join('/'),
			existed: existsSync(contentPath),
		},
		{
			kind: 'images',
			path: imagesPath,
			relPath: relative(root, imagesPath).split(sep).join('/'),
			existed: existsSync(imagesPath),
		},
	];
	return targets;
}

/** 执行移除。幂等：目标不存在记为 missing，不视为失败。 */
export function removeTargets(targets: RollbackTarget[]): RemovalResult[] {
	const results: RemovalResult[] = [];
	for (const target of targets) {
		if (!target.existed) {
			results.push({ target, status: 'missing' });
			continue;
		}
		try {
			rmSync(target.path, { recursive: true, force: true });
			results.push({ target, status: 'removed' });
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			results.push({ target, status: 'error', reason });
		}
	}
	return results;
}

/**
 * 查询受影响路径的 git 状态。
 *
 * 只查这两个路径，不跑全仓库 `git status`——撤回报告需要精确说明
 * 「这次撤回动了什么」，全仓库状态会把并发会话的改动混进来造成误读。
 * git 不可用或路径不在仓库内时返回空数组（不阻断撤回本身）。
 */
export function gitStatusFor(repoRoot: string, relPaths: string[]): string[] {
	if (relPaths.length === 0) return [];
	try {
		const output = execFileSync('git', ['status', '--porcelain', '--', ...relPaths], {
			cwd: repoRoot,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
		});
		return output
			.split('\n')
			.map((line) => line.trimEnd())
			.filter((line) => line.length > 0);
	} catch {
		return [];
	}
}

/**
 * 在目录树中检索 canary 字符串，返回命中的文件（相对 repoRoot）。
 *
 * 只读文本：读取失败（二进制/权限）或超过 MAX_SCAN_BYTES 的文件跳过。
 * canary 是**合成标记**（如 `CANARY-7f3a-合成验证`），不是真实内容——
 * 因此检索结果不含任何私有信息，可以安全地写进报告与日志。
 */
export function searchCanary(repoRoot: string, dirs: readonly string[], canary: string): string[] {
	const root = resolve(repoRoot);
	const hits: string[] = [];
	for (const dir of dirs) {
		const base = join(root, dir);
		if (!existsSync(base)) continue;
		_walk(base, (filePath) => {
			try {
				if (statSync(filePath).size > MAX_SCAN_BYTES) return;
				const text = readFileSync(filePath, 'utf8');
				if (text.includes(canary)) {
					hits.push(relative(root, filePath).split(sep).join('/'));
				}
			} catch {
				// 二进制或不可读文件跳过：检索失败不等于命中
			}
		});
	}
	return hits.sort();
}

function _walk(dir: string, visit: (filePath: string) => void): void {
	let entries: string[];
	try {
		entries = readdirSync(dir);
	} catch {
		return;
	}
	for (const entry of entries) {
		const full = join(dir, entry);
		let isDir: boolean;
		try {
			isDir = statSync(full).isDirectory();
		} catch {
			continue;
		}
		if (isDir) _walk(full, visit);
		else visit(full);
	}
}

/** 执行一次完整撤回（不包含 canary 检索，见 runRollback）。 */
export function rollback(
	repoRoot: string,
	collection: string,
	slug: string,
): {
	targets: RollbackTarget[];
	removals: RemovalResult[];
	gitStatusLines: string[];
} {
	const targets = resolveTargets(repoRoot, collection, slug);
	const removals = removeTargets(targets);
	const gitStatusLines = gitStatusFor(
		repoRoot,
		targets.map((t) => t.relPath),
	);
	return { targets, removals, gitStatusLines };
}

/** 完整撤回 + canary 检索。 */
export function runRollback(
	repoRoot: string,
	collection: string,
	slug: string,
	canary?: string,
): RollbackResult {
	const { targets, removals, gitStatusLines } = rollback(repoRoot, collection, slug);
	const canaryHits =
		canary !== undefined && canary.length > 0
			? searchCanary(repoRoot, CANARY_SEARCH_DIRS, canary)
			: [];
	return {
		collection: normalizeCollection(collection),
		slug: normalizeSlug(slug),
		targets,
		removals,
		gitStatusLines,
		canaryHits,
		canaryChecked: canary !== undefined && canary.length > 0,
	};
}

/** 把撤回结果格式化为人类可读报告（只含路径与计数，不含任何内容）。 */
export function formatReport(result: RollbackResult): string {
	const lines: string[] = [];
	lines.push(`撤回目标：${result.collection}/${result.slug}`);
	lines.push('');
	for (const removal of result.removals) {
		const label = removal.target.kind === 'content' ? '条目' : '图片目录';
		const status =
			removal.status === 'removed'
				? '已移除'
				: removal.status === 'missing'
					? '不存在（无需移除）'
					: `移除失败：${removal.reason ?? '未知原因'}`;
		lines.push(`  [${label}] ${removal.target.relPath} —— ${status}`);
	}

	if (result.gitStatusLines.length > 0) {
		lines.push('');
		lines.push('git 状态（受影响路径）：');
		for (const line of result.gitStatusLines) lines.push(`  ${line}`);
	}

	lines.push('');
	lines.push('注意：已公开过的内容，撤下只能控制未来部署。');
	lines.push('      git 历史、搜索引擎缓存与第三方存档可能仍存在；');
	lines.push('      本工具不改写 git 历史，也不替代部署平台的版本回滚。');

	if (result.canaryChecked) {
		lines.push('');
		if (result.canaryHits.length === 0) {
			lines.push('canary 检索：dist/ 与 staging/ 均未命中，产物已不含该内容。');
		} else {
			lines.push(`canary 检索：仍有 ${result.canaryHits.length} 个产物文件含该内容——`);
			for (const hit of result.canaryHits) lines.push(`  ${hit}`);
			lines.push('      这些是撤回前的构建产物。请重新构建并部署后再检索一次。');
		}
	}
	return lines.join('\n');
}

/** 依据撤回结果推导退出码。 */
export function exitCodeOf(result: RollbackResult): number {
	if (result.removals.some((r) => r.status === 'error')) return EXIT_ERROR;
	if (result.canaryChecked && result.canaryHits.length > 0) return EXIT_STALE_ARTIFACT;
	return EXIT_CLEAN;
}

// =========================================================================
// CLI
// =========================================================================

function _parseArgs(argv: string[]): {
	collection: string;
	slug: string;
	repoRoot: string;
	canary?: string;
} {
	const args = [...argv];
	let collection: string | undefined;
	let slug: string | undefined;
	let repoRoot = '.';
	let canary: string | undefined;

	for (let i = 0; i < args.length; i += 1) {
		const arg = args[i];
		const next = args[i + 1];

		// --help/-h 提前处理：不走 switch，避免 case 落到 default
		// （process.exit 的类型是 never，但 ESLint 的 no-fallthrough 不认）。
		if (arg === '--help' || arg === '-h') {
			printUsage();
			process.exit(EXIT_CLEAN);
		}

		switch (arg) {
			case '--collection':
			case '-c':
				collection = next;
				i += 1;
				break;
			case '--slug':
			case '-s':
				slug = next;
				i += 1;
				break;
			case '--repo-root':
				repoRoot = next ?? repoRoot;
				i += 1;
				break;
			case '--canary':
				canary = next;
				i += 1;
				break;
			default:
				if (arg?.startsWith('-')) {
					throw new RollbackInputError(`未知参数：${arg}`);
				}
				break;
		}
	}

	if (collection === undefined || slug === undefined) {
		printUsage();
		throw new RollbackInputError('缺少必需参数 --collection / --slug');
	}
	return { collection, slug, repoRoot, canary };
}

function printUsage(): void {
	process.stdout.write(
		[
			'用法：rollback.ts --collection <notes|work|life|resume> --slug <slug> [选项]',
			'',
			'选项：',
			'  --repo-root <路径>   仓库根目录（默认当前目录）',
			'  --canary <字符串>    合成验证标记；提供时撤回后检索 dist/ 与 staging/',
			'',
			'退出码：0 撤回干净；2 撤回完成但产物仍含 canary（需重建部署）；1 用法/目标错误',
		].join('\n') + '\n',
	);
}

/** CLI 入口。仅在作为脚本直接运行时执行。 */
export function main(argv: string[] = process.argv.slice(2)): number {
	let parsed: ReturnType<typeof _parseArgs>;
	try {
		parsed = _parseArgs(argv);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		process.stderr.write(`撤回失败：${message}\n`);
		return EXIT_ERROR;
	}

	let result: RollbackResult;
	try {
		result = runRollback(parsed.repoRoot, parsed.collection, parsed.slug, parsed.canary);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		process.stderr.write(`撤回失败：${message}\n`);
		return EXIT_ERROR;
	}

	process.stdout.write(formatReport(result) + '\n');
	return exitCodeOf(result);
}

// 作为脚本直接运行时才执行（被 import 时不触发）。
// 判定用 pathToFileURL：import.meta.url 在 Windows 上形如 file:///C:/...，
// 手拼 file:// 前缀会在盘符前多一个斜杠而永不相等。
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	process.exit(main());
}
