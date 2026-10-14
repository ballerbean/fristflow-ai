/**
 * admin 发布落盘（A15）——把 ready 条目写进 git 跟踪目录。
 *
 * 威胁定位：
 *     TM-001（critical）——私有工作内容经发布流程意外泄露且不可撤回。
 * 本模块是**整个 admin 端唯一触碰 git 跟踪目录的写入点**：
 *     `src/content/<collection>/<slug>.md` 与 `public/img/<slug>/`。
 *     一旦写入即进入 git 历史，不可撤回——因此本模块的每一条分支都对着
 *     「宁可漏发，不可误发」的失效方向设计。
 *
 * 设计依据：docs/admin-架构设计.md §7 数据流第 4 步（ready → 落盘）、
 *           §6.4 复用边界（admin 做落盘编排，判定/扫描/转换交既有 Python）、
 *           §8 错误码表；AGENTS.md 安全铁律 1/2/3/6。
 *
 * 与既有模块的分工（不重写任何判定逻辑）：
 *   - 放行判定 → 复用 `pipeline.runPolicy`（子进程调 `policy.decide`）；
 *   - 敏感扫描 → 复用 `pipeline.runScanner`（子进程调 `scanner.scan_file`）；
 *   - EXIF 剥离 → 复用 `validate.stripExifForPublish`（A08 的**唯一**写 public/ 通道）；
 *   - 路径原语 → 复用 `rollback.ts` 的 `COLLECTIONS` / `normalizeSlug` /
 *     `normalizeCollection`，与撤回端**共用同一套路径推导**，从源头保证
 *     「能发布的必须能撤回」（对称性见文末 §七）。
 *
 * 落盘前为什么必须重跑 policy + scan（硬约束 1、2）
 *     队列里的 ready 是**历史判定结果**：从 validating 到人工点「发布」之间，
 *     源文件可能被外部改动、目录可能被改名、规则集可能已更新。信任历史结果
 *     等于信任一份可能过期的快照。因此本模块在写任何字节之前，对**将要落盘的
 *     实际文件**重跑放行判定与敏感扫描——判定的对象与落盘的对象是同一份字节。
 *
 * 「整批中止」的落点（硬约束 2）
 *     任一文件扫描命中即**整批不写**（一个文件都不落盘），与 sync.py 的
 *     `_convert_allowed` 两阶段取向一致（sync.py:220-260：先全部转换完，
 *     任一失败即抛，此时尚未写任何文件）。分两阶段：先对全部项跑完 policy+scan，
 *     全通过后才开始写盘；写盘阶段本身不再回退，但**每个文件的写入是原子的**
 *     （临时文件 + rename），且冲突检测在写任何字节之前完成。
 */

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

import {
	COLLECTION_BY_TYPE,
	ERROR_CATEGORY_BY_CODE,
	HTTP_STATUS_BY_CODE,
	type ApiError,
	type CollectionName,
	type ContentType,
	type ErrorCode,
} from '../shared/types.ts';
import { runPolicy, runScanner, type PipelinePaths } from './pipeline.ts';
import { COLLECTIONS, normalizeCollection, normalizeSlug } from '../scripts/rollback.ts';
import { stripExifForPublish } from './validate.ts';
import { extensionOf } from './upload.ts';

// ============================================================================
// 一、常量与类型
// ============================================================================

/** 发布侧新增的错误码（已并入 shared/types.ts 的 ErrorCode 枚举）。 */
export const PUBLISH_ERROR_CODES = {
	/** 目标路径已存在且内容不同（硬约束 8）。 */
	E_CONFLICT: 'E_CONFLICT',
	/** 放行判定拒绝（硬约束 1）。 */
	E_POLICY: 'E_POLICY',
	/** 敏感扫描命中，整批中止（硬约束 2）。 */
	E_SCAN: 'E_SCAN',
	/** 入参非法（未知 collection / 非法 slug / 未知扩展名）。 */
	E_TYPE: 'E_TYPE',
} as const;

export type PublishErrorCode = (typeof PUBLISH_ERROR_CODES)[keyof typeof PUBLISH_ERROR_CODES];

/** 允许发布的图片扩展名（EXIF 剥离只对图片有意义；md 是正文、pdf 非图片目录内容）。 */
const PUBLISHABLE_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'webp']);

/** 正文文件名（落盘时用 `<slug>.md`）。 */
const CONTENT_FILE_EXTENSION = 'md';

/**
 * 发布被拒绝时抛出。
 *
 * `message` 脱敏铁律：只描述规则与计数，**绝不回显文件内容、命中片段或原名**
 * （§4.5、§5 防护 7）。`reason` 来自 policy.py，含归一化后的源路径元数据
 * （非正文），可安全进入审计但不进前端（前端只认 code/category）。
 */
export class PublishError extends Error {
	readonly code: PublishErrorCode;
	readonly status: number;
	/** 可选的可读原因（如 policy 的拒绝原因）；不含正文。 */
	readonly reason: string | null;

	constructor(code: PublishErrorCode, message: string, reason: string | null = null) {
		super(message);
		this.name = 'PublishError';
		this.code = code;
		this.status = HTTP_STATUS_BY_CODE[code];
		this.reason = reason;
	}

	/** 转为线上契约的 ApiError 信封（§4.5）。 */
	toApiError(): ApiError {
		const code = this.code as ErrorCode;
		return { code, category: ERROR_CATEGORY_BY_CODE[code], message: this.message };
	}
}

/** 一条待发布的正文条目。 */
export interface PublishItem {
	/** 队列项 id（用于把结果写回 UploadTask / 审计关联）。 */
	readonly id: string;
	/** staging 落盘文件名（UUID），正文在此目录下。 */
	readonly storedName: string;
	/** 主库相对路径，供 policy 判定；缺省时退回 storedName（→ deny-by-default）。 */
	readonly source?: string;
	/** 内容类型；决定 collection 目录（COLLECTION_BY_TYPE 映射）。 */
	readonly type: ContentType;
	/** 条目 slug；同时决定正文文件名与图片目录名。 */
	readonly slug: string;
	/**
	 * 该篇正文引用的图片清单（硬约束 3）。
	 *
	 * **必须由调用方从正文里筛出「被引用的图片」再传入**：未被任何已发布文章
	 * 引用的图片不得出现在这里，否则会把无关图片写进 public/（铁律 6）。
	 * `referencedImageNames` 可从 Markdown 文本提取引用名，供调用方筛选。
	 */
	readonly images?: readonly PublishImage[];
}

/** 一张随条目发布的图片。 */
export interface PublishImage {
	/** staging 落盘文件名（UUID）。 */
	readonly storedName: string;
	/** 原始文件名（仅用于取扩展名，绝不参与路径拼接）。 */
	readonly originalName: string;
}

/** 单条正文的发布结果。 */
export interface PublishItemResult {
	readonly id: string;
	readonly ok: boolean;
	/** 失败时的脱敏错误；成功为 null。 */
	readonly error: ApiError | null;
	/** 成功时落盘的正文相对路径。 */
	readonly contentRelPath: string | null;
	/** 成功时落盘的图片相对路径（该条目专属目录下）。 */
	readonly imageRelPaths: readonly string[];
}

/** 一次发布（整批）的结果。 */
export interface PublishResult {
	/**
	 * 整批是否被中止（policy 拒绝或 scan 命中）——中止时零写入。
	 *
	 * 注：中止是以**抛 PublishError** 表达的（见 publish 的 @throws），
	 * 因此本函数正常返回时 `aborted` 恒为 false；保留该字段是为了让调用方
	 * 有一处显式的「本批未被中止」判据，不必靠「函数没抛」反推。
	 */
	readonly aborted: boolean;
	readonly items: readonly PublishItemResult[];
	/** 落盘的正文相对路径（成功项）。 */
	readonly writtenContentPaths: readonly string[];
	/** 落盘的图片相对路径（成功项，EXIF 已剥离）。 */
	readonly writtenImagePaths: readonly string[];
}

/** 发布需要的外部能力，全部可注入（便于测试替身与隔离文件系统）。 */
export interface PublishDeps extends PipelinePaths {
	/** 站点仓库根目录（`src/` 与 `public/` 在其下）。 */
	readonly repoRoot: string;
	/** 图片原始落盘目录（`.staging/incoming/`），EXIF 剥离通道的输入源。 */
	readonly incomingDir: string;
}

// ============================================================================
// 二、路径解析（复用 rollback.ts 的原语，保证与撤回端对称）
// ============================================================================

/** 由内容类型推出 collection 目录；未知类型抛 PublishError E_TYPE。 */
export function collectionOfType(type: string): CollectionName {
	const collection = COLLECTION_BY_TYPE[type as ContentType];
	if (collection === undefined) {
		throw new PublishError(
			'E_TYPE',
			`未知内容类型：${JSON.stringify(type)}（只能是 ${Object.keys(COLLECTION_BY_TYPE).join(' / ')}）`,
		);
	}
	return collection;
}

/**
 * 归一化 collection，把 rollback 的 `RollbackInputError` 收敛为 `PublishError`。
 *
 * 复用 rollback.ts 的 `normalizeCollection`（与撤回端共用同一份白名单），
 * 但对外统一抛本模块的错误类型——调用方只需处理一种错误契约。
 */
function safeCollection(collection: string): CollectionName {
	try {
		return normalizeCollection(collection);
	} catch {
		throw new PublishError('E_TYPE', '未知内容集合（只允许 notes / work / life / resume）。');
	}
}

/** 归一化 slug，把 rollback 的 `RollbackInputError` 收敛为 `PublishError`。 */
function safeSlug(slug: string): string {
	try {
		return normalizeSlug(slug);
	} catch {
		throw new PublishError(
			'E_TYPE',
			'slug 形态非法（只允许字母/数字/连字符/下划线/点，不能以点开头，且不超过 100 字符）。',
		);
	}
}

/** 正文落盘的绝对路径：`src/content/<collection>/<slug>.md`。 */
export function contentPathOf(repoRoot: string, collection: string, slug: string): string {
	const col = safeCollection(collection);
	const name = safeSlug(slug);
	return join(resolve(repoRoot), 'src', 'content', col, `${name}.${CONTENT_FILE_EXTENSION}`);
}

/** 条目专属图片目录的绝对路径：`public/img/<slug>/`。 */
export function imageDirOf(repoRoot: string, slug: string): string {
	const name = safeSlug(slug);
	return join(resolve(repoRoot), 'public', 'img', name);
}

/** 相对仓库根的 POSIX 路径（用于报告与 git 查询）。 */
function relPosix(repoRoot: string, absolute: string): string {
	return relative(resolve(repoRoot), absolute).split(sep).join('/');
}

/** 校验图片原始文件名（只取扩展名，不参与路径拼接）；非法扩展名抛 E_TYPE。 */
function checkImageExtension(originalName: string): string {
	const extension = extensionOf(originalName);
	if (!PUBLISHABLE_IMAGE_EXTENSIONS.has(extension)) {
		throw new PublishError('E_TYPE', '图片扩展名不在可发布白名单内（png/jpg/webp）');
	}
	return extension;
}

/**
 * 图片在 public/ 下的目标文件名。
 *
 * **不使用用户提供的原名**（硬约束 5）：原名可能含路径分隔符、控制字符、
 * 超长名。这里只保留「净化后的基名 + 扩展名」——基名走字符白名单，
 * 非法字符替换为连字符，超长截断。若净化后为空，退回 `image`。
 */
export function safeImageFileName(originalName: string, extension: string): string {
	// 取基名（去掉目录部分），再按白名单字符收敛。
	const stem = basename(originalName).replace(/\.[^.]*$/, '');
	const cleaned = stem
		// 只保留字母/数字/连字符/下划线；其余（含空格、中文、控制字符）转连字符。
		.replace(/[^A-Za-z0-9_-]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 80);
	const safeStem = cleaned.length > 0 ? cleaned : 'image';
	return `${safeStem}.${extension}`;
}

// ============================================================================
// 三、原子写（硬约束 6）
// ============================================================================

/**
 * 原子写文本：先写同目录临时文件，再 rename 覆盖目标。
 *
 * 与 queue.ts 的快照写（queue.ts:586-604）同一取向：POSIX 与 Windows 的
 * rename 在同一卷内是原子操作，读方要么拿到旧文件、要么拿到新文件，
 * 不会在 `src/content/` 里看到半截 Markdown。失败时清掉自己那份临时文件，
 * 绝不让它污染 git 跟踪目录。
 */
async function atomicWriteText(target: string, text: string): Promise<void> {
	await mkdir(dirname(target), { recursive: true });
	const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
	try {
		await writeFile(tmp, text, 'utf8');
		await rename(tmp, target);
	} catch (error) {
		await rm(tmp, { force: true }).catch(() => undefined);
		throw error;
	}
}

// ============================================================================
// 四、冲突判定（硬约束 8）
// ============================================================================

/**
 * 目标路径是否已存在且内容不同。
 *
 * 语义（硬约束 8）：已存在且内容**相同** → 允许（幂等重发同一篇）；
 * 已存在且内容**不同** → 拒绝并报 E_CONFLICT，要求显式确认——
 * 防止误覆盖手写内容（`src/content/` 是唯一真相源，可能有人工编辑）。
 */
export function hasConflict(target: string, newText: string): boolean {
	if (!existsSync(target)) {
		return false;
	}
	try {
		const existing = readFileSync(target, 'utf8');
		return existing !== newText;
	} catch {
		// 读不到（权限/编码）视为冲突：无法证明「相同」就不覆盖。
		return true;
	}
}

// ============================================================================
// 五、落盘主流程
// ============================================================================

/** 单条待写正文的中间产物（两阶段之间的载体）。 */
interface PreparedItem {
	readonly item: PublishItem;
	readonly collection: CollectionName;
	readonly slug: string;
	readonly contentPath: string;
	readonly contentRelPath: string;
	readonly imageDir: string;
	readonly images: readonly PublishImage[];
	/** 正文文本（staging 里读到的原始 Markdown，未转换——转换归 convert 阶段）。 */
	readonly text: string;
}

/**
 * 对一批条目跑「放行判定 + 敏感扫描」两阶段预检；任一不过即整批中止。
 *
 * 这是硬约束 1/2 的落点：**在写任何字节之前**，对**将要落盘的实际文件**
 * 重跑两道防线。policy 的入参 `source` 由调用方给出（admin 上传件不带主库
 * 目录信息）；缺省时退回 storedName → 未知来源被 deny-by-default 拦下。
 *
 * @returns 通过则返回全部 prepared 项；否则抛 PublishError（整批中止）。
 */
async function preflight(
	deps: PublishDeps,
	items: readonly PublishItem[],
): Promise<PreparedItem[]> {
	const prepared: PreparedItem[] = [];

	for (const item of items) {
		const collection = collectionOfType(item.type);
		const slug = safeSlug(item.slug);
		const stagingPath = join(deps.incomingDir, item.storedName);
		const source = item.source ?? item.storedName;

		// —— 硬约束 1：落盘前再跑一次放行判定 ——
		// 让 policy 读**将要发布的实际文件**的 front matter（defense.py 用
		// sync._parse_front_matter 解析同一份字节），而非调用方另传的映射。
		const policy = await runPolicy(deps, source, undefined, stagingPath);
		if (!policy.allowed) {
			throw new PublishError(
				'E_POLICY',
				'放行判定拒绝：来源不在公开候选目录内或未显式放行，整批中止。',
				policy.reason,
			);
		}

		// —— 硬约束 2：落盘前再跑一次敏感扫描 ——
		const scan = await runScanner(deps, stagingPath);
		if (scan.count > 0) {
			throw new PublishError('E_SCAN', `敏感扫描命中 ${scan.count} 处，整批中止（未写任何文件）。`);
		}

		const text = readFileSync(stagingPath, 'utf8');
		const contentPath = contentPathOf(deps.repoRoot, collection, slug);
		prepared.push({
			item,
			collection,
			slug,
			contentPath,
			contentRelPath: relPosix(deps.repoRoot, contentPath),
			imageDir: imageDirOf(deps.repoRoot, slug),
			images: item.images ?? [],
			text,
		});
	}

	return prepared;
}

/**
 * 冲突预检：写任何字节之前完成（硬约束 8）。
 *
 * 两类冲突都在这里拦下：
 *   ① 本批内两条正文落到同一路径（slug 撞车）——后者会覆盖前者，必须拒；
 *   ② 目标已存在且内容不同——防止误覆盖手写内容。
 *
 * 放在写盘之前是关键：否则会出现「前几条已写、后一条冲突」的半截状态。
 */
function checkContentConflicts(prepared: readonly PreparedItem[]): void {
	const seen = new Set<string>();
	for (const entry of prepared) {
		if (seen.has(entry.contentRelPath)) {
			throw new PublishError(
				'E_CONFLICT',
				`本批存在重复目标：${entry.contentRelPath}（两条条目 slug 撞车）。`,
			);
		}
		seen.add(entry.contentRelPath);
		if (hasConflict(entry.contentPath, entry.text)) {
			throw new PublishError(
				'E_CONFLICT',
				`目标已存在且内容不同：${entry.contentRelPath}（拒绝覆盖，需显式确认）。`,
			);
		}
	}
}

/**
 * 执行一次发布（整批）。
 *
 * 三阶段，顺序即语义：
 *   ① 预检（policy + scan）——任一不过整批中止，零写入；
 *   ② 冲突预检——正文目标冲突整批拒绝，零写入；
 *   ③ 写盘——正文原子写；图片经 EXIF 剥离通道复制到 `<slug>/`。
 *
 * @throws {PublishError} 任一阶段拒绝时抛出；抛出的路径保证**零内容写入**
 *         （阶段 ③ 之前的任何失败都不写字节）。
 */
export async function publish(
	deps: PublishDeps,
	items: readonly PublishItem[],
): Promise<PublishResult> {
	// ① 预检：放行判定 + 敏感扫描（整批中止的落点）。
	const prepared = await preflight(deps, items);

	// ② 冲突预检：写任何字节之前。
	checkContentConflicts(prepared);

	// ③ 写盘。
	const results: PublishItemResult[] = [];
	const writtenContentPaths: string[] = [];
	const writtenImagePaths: string[] = [];

	for (const entry of prepared) {
		try {
			// 图片先写：若图片阶段失败，该条目尚未留下正文文件——
			// 「有正文无图」会让页面出现坏图，比「整条不发」更糟。
			const imageRelPaths: string[] = [];
			if (entry.images.length > 0) {
				await mkdir(entry.imageDir, { recursive: true });
				for (const image of entry.images) {
					const extension = checkImageExtension(image.originalName);
					const targetName = safeImageFileName(image.originalName, extension);
					const target = join(entry.imageDir, targetName);
					// —— 硬约束 4：图片只走 EXIF 剥离通道 ——
					// stripExifForPublish 只写 cleanBytes（剥离后的字节），
					// 原始上传件绝不进入 public/。
					await stripExifForPublish({
						inputPath: join(deps.incomingDir, image.storedName),
						outputPath: target,
						extension: extension as 'png' | 'jpg' | 'webp',
					});
					imageRelPaths.push(relPosix(deps.repoRoot, target));
					writtenImagePaths.push(relPosix(deps.repoRoot, target));
				}
			}

			// 正文原子写（硬约束 6）。
			await atomicWriteText(entry.contentPath, entry.text);
			writtenContentPaths.push(entry.contentRelPath);

			results.push({
				id: entry.item.id,
				ok: true,
				error: null,
				contentRelPath: entry.contentRelPath,
				imageRelPaths,
			});
		} catch (error) {
			const apiErr =
				error instanceof PublishError
					? error.toApiError()
					: ({ code: 'E_STATE', category: 'state', message: '落盘失败。' } as ApiError);
			results.push({
				id: entry.item.id,
				ok: false,
				error: apiErr,
				contentRelPath: null,
				imageRelPaths: [],
			});
		}
	}

	return { aborted: false, items: results, writtenContentPaths, writtenImagePaths };
}

/**
 * 把一张已剥离 EXIF 的图片从 staging 复制到 public/（供「图片已单独发布」的场景）。
 *
 * 与 publish 内的图片处理同一通道：只复制剥离后的字节，绝不复制原图。
 * 单独导出是为了让「先发图片、后发正文」的分步流程也能复用同一防线。
 */
export async function publishImage(
	deps: PublishDeps,
	slug: string,
	image: PublishImage,
): Promise<string> {
	const extension = checkImageExtension(image.originalName);
	const imageDir = imageDirOf(deps.repoRoot, slug);
	await mkdir(imageDir, { recursive: true });
	const target = join(imageDir, safeImageFileName(image.originalName, extension));
	await stripExifForPublish({
		inputPath: join(deps.incomingDir, image.storedName),
		outputPath: target,
		extension: extension as 'png' | 'jpg' | 'webp',
	});
	return relPosix(deps.repoRoot, target);
}

/** 收集正文里引用的图片名（`![[名称]]` 语法）；供调用方构建 PublishItem.images。 */
export function referencedImageNames(markdown: string): string[] {
	const names: string[] = [];
	const pattern = /!\[\[([^[\]]+?)\]\]/g;
	let match: RegExpExecArray | null;
	while ((match = pattern.exec(markdown)) !== null) {
		const name = match[1];
		if (name !== undefined) {
			names.push(name.trim());
		}
	}
	return names;
}

// ============================================================================
// 六、对称性导出（与 rollback.ts 的契约）
// ============================================================================

/**
 * 发布的全部目标路径（正文 + 图片目录），与 rollback.resolveTargets 对称。
 *
 * 用途：调用方可据此断言「publish 会写的路径 ⊆ rollback 会删的路径」——
 * 即「能发布的必须能撤回」。返回的是**目录级**路径（图片以 `<slug>/` 目录计），
 * 与 rollback 的 targets 一一对应。
 */
export function publishTargets(
	repoRoot: string,
	type: ContentType,
	slug: string,
): { contentRelPath: string; imageDirRelPath: string } {
	const collection = collectionOfType(type);
	const contentPath = contentPathOf(repoRoot, collection, slug);
	const imageDir = imageDirOf(repoRoot, slug);
	return {
		contentRelPath: relPosix(repoRoot, contentPath),
		imageDirRelPath: relPosix(repoRoot, imageDir),
	};
}

/** 集合白名单（转出 rollback 的 COLLECTIONS，供调用方与测试断言）。 */
export { COLLECTIONS };
