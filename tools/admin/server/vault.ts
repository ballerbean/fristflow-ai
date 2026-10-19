/**
 * 知识库导入（B2）：vault 公开候选列表 + 勾选入队。
 *
 * 设计依据：docs/admin融入主程序与数据填充方案.md §2.2 通路 B2（B2-1 ~ B2-4）、
 *           docs/admin-架构设计.md §2.3/§2.4（模块职责与跨层禁令）、§3（六态状态机）。
 * 威胁定位：TM-001（critical）——私有工作内容经发布流程意外泄露且不可撤回。
 *
 * 本模块做三件事，**不做第四件**：
 *   ① 解析 vault 根（环境变量 `ADMIN_VAULT_ROOT`，仅本机；缺省即功能不可用）；
 *   ② 列候选：扫公开候选目录 + 逐篇放行判定，**只返元数据**（不读正文）；
 *   ③ 入队：对勾选的候选再判一次放行 → 读正文 → frontmatter 归一（B1 映射表）
 *      → 落 `.staging/incoming/` → 进 A07 的既有六态队列。
 *   ④ （**不做**）判定放行 / 敏感扫描 / 语法转换 / 落盘 src/content —— 分别归
 *      policy.py / scanner.py / convert.py / publish.ts，本模块只编排与翻译。
 *
 * 三条不可协商的安全边界：
 *
 * 1. **正文读取发生在入队后**。列表阶段只读 front matter 块（defense.py 的
 *    candidates 步骤复用 promote._read_front_matter_block），未放行的候选连正文
 *    都不读——与 sync.py「未放行不读源文件」、promote.py 同一纪律。因此
 *    `VaultCandidate` 只有 source/title/date/reason 四个元数据字段。
 *
 * 2. **不新增绕过 deny-by-default 的通道**。候选能否列出由 policy.decide 决定
 *    （目录默认值表在 policy.py，TS 侧不复制一份）；入队时对**将要入队的文件**
 *    再跑一次 runPolicy；落盘前 publish.ts 的 preflight 还会对**将要发布的字节**
 *    跑第三次。三道判定共用同一份 Python 实现，本模块不写任何判定逻辑。
 *
 * 3. **路径不进日志、不进进程列表**。vault 根只经 stdin JSON 递给 defense.py
 *    （命令行参数在 Windows 上会进 tasklist）；本模块无 console.*，错误消息
 *    只含规则与阈值，不含正文、不含路径细节。
 *
 * 为什么入队时就把正文归一完（而不是留给 converting 阶段）
 *     B1 的 promote.py 是一次性把「剥 front matter → H1 提标题 → 摘要提 summary
 *     → tags 收敛 → 图片映射 → convert 语法转换 → 渲染站点 front matter」做完，
 *    产物就是要落盘的那份 Markdown。B2 对齐它：normalize 步骤复用 promote 的
 *     同一批函数，入队时产出最终文本；此后 converting 阶段对**已转换**的文本
 *     再跑一次 convert（幂等，无 `[[...]]` 可转即零错误），scanning 阶段扫的
 *     也是这份最终字节——判定对象与落盘对象始终是同一份。
 */

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

import { runDefenseStep, runPolicy, type PipelinePaths } from './pipeline.ts';
import { safeImageFileName } from './publish.ts';
import type { UploadQueue } from './queue.ts';
import { extensionOf } from './upload.ts';
import {
	expectedRoute,
	normalizeDraft,
	SLUG_PATTERN,
	validateDraft,
} from '../shared/frontmatter.ts';
import {
	ERROR_CATEGORY_BY_CODE,
	MAX_FILES_PER_REQUEST,
	MAX_SIZE_BYTES_BY_EXTENSION,
	type ApiError,
	type ContentType,
	type ErrorCode,
	type ManifestDraft,
	type UploadExtension,
	type UploadTask,
	type VaultCandidate,
	type VaultImportRejection,
	type VaultImportRequest,
} from '../shared/types.ts';

// ============================================================================
// 一、vault 根解析（B2-1）
// ============================================================================

/**
 * 知识库根目录的环境变量名。
 *
 * **仅本机读取**：admin 只绑环回，这个变量也只在该进程的环境里存在。
 * 缺省时「从知识库导入」不可用——**不猜路径、不写默认值进源码**：猜一个
 * 「看起来像主库」的路径（如 C:\Obsidian_知识库）会让功能在错误的库上静默
 * 工作，而那正是「私有内容意外泄露」最可能的入口。
 */
export const VAULT_ROOT_ENV = 'ADMIN_VAULT_ROOT';

/** vault 根未配置时抛出的错误（消息固定，不含任何路径）。 */
export class VaultNotConfiguredError extends Error {
	constructor() {
		super('未配置知识库根目录（ADMIN_VAULT_ROOT），「从知识库导入」不可用。');
		this.name = 'VaultNotConfiguredError';
	}
}

/**
 * 从环境变量解析知识库根目录；缺省或空白返回 null。
 *
 * 返回 null 而不是抛错：调用方（路由）要把它翻译成「功能不可用」的响应，
 * 而模块层只负责「有没有值」。路径本身**不被记录**（无日志、无异常消息回显）。
 */
export function resolveVaultRoot(env: Readonly<Record<string, string | undefined>>): string | null {
	const raw = env[VAULT_ROOT_ENV];
	if (typeof raw !== 'string') {
		return null;
	}
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : null;
}

// ============================================================================
// 二、依赖与错误模型
// ============================================================================

/** vault 导入需要的外部能力（全部由 server/index.ts 的 wiring 注入，便于测试隔离）。 */
export interface VaultDeps extends PipelinePaths {
	/** 知识库根目录（来自 ADMIN_VAULT_ROOT 的绝对路径）。 */
	readonly vaultRoot: string;
	/** 队列临时区（`.staging/incoming/`）；入队的正文与图片落在这里。 */
	readonly incomingDir: string;
	/** A07 队列（服务端是队列唯一真相源；本模块只往里送项）。 */
	readonly queue: UploadQueue;
}

/** defense.py 返回的结构不符合契约（防线输出被破坏，不能静默接受）。 */
export class VaultInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'VaultInputError';
	}
}

/** 单个候选入队失败（携带脱敏 ApiError）。 */
export class VaultItemError extends Error {
	readonly error: ApiError;

	constructor(error: ApiError) {
		super(error.message);
		this.name = 'VaultItemError';
		this.error = error;
	}
}

/** 由错误码构造脱敏 ApiError；category 从共享表推导，避免两处漂移。 */
function apiError(code: ErrorCode, message: string): ApiError {
	return { code, category: ERROR_CATEGORY_BY_CODE[code], message };
}

/** 把任意异常收敛为脱敏 ApiError（绝不回显堆栈、路径或正文）。 */
function toVaultError(error: unknown): ApiError {
	if (error instanceof VaultItemError) {
		return error.error;
	}
	if (error instanceof VaultInputError) {
		return apiError('E_STATE', error.message);
	}
	if (error instanceof VaultNotConfiguredError) {
		return apiError('E_STATE', error.message);
	}
	// 防线起不来 / 超时 / 返回不可解析：与 pipeline.ts 同一口径（E_CONVERT + 固定文案）。
	return apiError('E_CONVERT', '防线执行失败，详情见服务端审计日志（已脱敏）。');
}

// ============================================================================
// 三、候选列表（B2-2）
// ============================================================================

/**
 * 列出知识库里的公开候选（只含元数据）。
 *
 * 扫哪些目录、放不放过，全部由 defense.py 复用 policy 决定；本函数只递参、
 * 校验形状、把结果收敛成 `readonly VaultCandidate[]`。
 *
 * @throws {VaultInputError} 防线返回结构不符契约
 */
export async function listCandidates(deps: VaultDeps): Promise<readonly VaultCandidate[]> {
	const value = await runDefenseStep(deps, 'candidates', { vaultRoot: deps.vaultRoot });
	return parseCandidates(value);
}

/**
 * 解析 candidates 步骤的输出。
 *
 * **只取四个元数据字段**：即使防线将来多返了字段（body / markdown / text …），
 * 它们也到不了响应体——「不返正文」在这里由构造保证，而不是靠对端自律。
 */
export function parseCandidates(value: unknown): readonly VaultCandidate[] {
	if (typeof value !== 'object' || value === null) {
		throw new VaultInputError('候选列表步骤返回的不是对象。');
	}
	const list = (value as { candidates?: unknown }).candidates;
	if (!Array.isArray(list)) {
		throw new VaultInputError('候选列表步骤返回缺少 candidates 数组。');
	}
	return list.map((raw) => parseCandidate(raw));
}

/** 解析一个候选；缺字段即抛（契约破坏不静默跳过——静默会让「少一篇」无声发生）。 */
function parseCandidate(raw: unknown): VaultCandidate {
	if (typeof raw !== 'object' || raw === null) {
		throw new VaultInputError('候选条目不是对象。');
	}
	const candidate = raw as Record<string, unknown>;
	for (const key of ['source', 'title', 'date', 'reason'] as const) {
		if (typeof candidate[key] !== 'string') {
			throw new VaultInputError(`候选条目缺少字符串字段 ${key}。`);
		}
	}
	return {
		source: candidate.source as string,
		title: candidate.title as string,
		date: candidate.date as string,
		reason: candidate.reason as string,
	};
}

// ============================================================================
// 四、入队（B2-3 / B2-4）
// ============================================================================

/** 一次入队的结果：受理项（含随正文入队的图片）与逐条被拒原因。 */
export interface VaultImportOutcome {
	readonly accepted: readonly UploadTask[];
	readonly rejected: readonly VaultImportRejection[];
}

/** 通过了纯本地校验（source 形态 / slug / type）的入队计划。 */
interface PlannedRequest {
	readonly source: string;
	readonly slug: string;
	readonly type: ContentType;
	readonly route: string;
}

/**
 * 把勾选的候选入队：逐篇放行判定 → 读正文 → frontmatter 归一 → 落 staging → 入队。
 *
 * **逐篇失败，不连坐**：一篇的 slug 非法 / 被 policy 拦下 / 字段映射失败，
 * 只拒该篇，其余继续——与 `POST /api/upload` 的 `rejected` 语义一致。
 * （「整批中止」属于 scanning 命中与 publish 预检，那条语义在 queue.ts 与
 *  publish.ts 里，本函数不碰它。）
 *
 * @throws {VaultInputError} 请求级非法（空请求 / 超过单次上限）
 */
export async function importCandidates(
	deps: VaultDeps,
	requests: readonly VaultImportRequest[],
): Promise<VaultImportOutcome> {
	if (requests.length === 0) {
		return { accepted: [], rejected: [] };
	}
	if (requests.length > MAX_FILES_PER_REQUEST) {
		throw new VaultInputError(`单次最多导入 ${MAX_FILES_PER_REQUEST} 篇。`);
	}

	const rejected: VaultImportRejection[] = [];
	const planned: PlannedRequest[] = [];

	// —— ① 纯本地校验（不起子进程、不读文件）——
	for (const request of requests) {
		const plan = planRequest(request);
		if (plan.ok) {
			planned.push(plan.value);
			continue;
		}
		rejected.push({ source: request.source, error: plan.error });
	}

	// —— ② 本批路由表：文章名（文件名主干）→ 站点路由。
	// 只含本批：未列入的 wikilink 目标按「未放行」报错（convert.py 的取向），
	// 于是「引用了尚未导入的文章」会明确失败而不是生成一条死链。
	// 与 promote.py 的批内 route_map 同一构造（sync._article_name 的 TS 侧对应）。
	const routeMap: Record<string, string> = {};
	for (const plan of planned) {
		routeMap[articleNameOf(plan.source)] = plan.route;
	}

	// —— ③ 逐篇入队 ——
	const accepted: UploadTask[] = [];
	for (const plan of planned) {
		const outcome = await importOne(deps, plan, routeMap);
		if (outcome.ok) {
			accepted.push(...outcome.accepted);
			continue;
		}
		rejected.push({ source: plan.source, error: outcome.error });
	}
	return { accepted, rejected };
}

/** 本地校验一个入队请求：source 形态 / slug / type / route。 */
function planRequest(
	request: VaultImportRequest,
): { ok: true; value: PlannedRequest } | { ok: false; error: ApiError } {
	if (typeof request.source !== 'string' || request.source.trim().length === 0) {
		return { ok: false, error: apiError('E_TYPE', '缺少知识库相对路径。') };
	}
	const source = request.source.trim();
	// 形态校验（越界/盘符/绝对路径）——这是**本模块自己读文件**前的安全网，
	// 与 policy 的判定无关：policy 判「能不能公开」，这里判「这个路径能不能读」。
	const violation = pathViolationOf(source);
	if (violation !== null) {
		return { ok: false, error: apiError('E_TYPE', `知识库相对路径不合法（${violation}）。`) };
	}
	const slug = typeof request.slug === 'string' ? request.slug.trim() : '';
	if (!SLUG_PATTERN.test(slug)) {
		return {
			ok: false,
			error: apiError('E_TYPE', 'slug 只能含小写字母、数字与连字符，且以字母或数字开头结尾。'),
		};
	}
	const type: ContentType = request.type ?? 'note';
	if (!(['note', 'case', 'life', 'resume'] as readonly string[]).includes(type)) {
		return { ok: false, error: apiError('E_TYPE', '内容类型只能是 note / case / life / resume。') };
	}
	return { ok: true, value: { source, slug, type, route: expectedRoute(type, slug) } };
}

/**
 * 路径形态校验：返回可读的违规原因，合法返回 null。
 *
 * 规则与 scripts/publish/policy.py 的 `_scope_violation`、sync.py 的
 * `_resolve_source` 同向（拒绝绝对路径、盘符、`..` 回溯）——三处各判一次是
 * 纵深，不是复制：这里保护的是「本模块即将用这个路径读文件」。
 */
function pathViolationOf(source: string): string | null {
	const raw = source.replace(/\\/g, '/');
	if (raw.startsWith('/')) {
		return '绝对路径';
	}
	const segments = raw.split('/').filter((segment) => segment !== '' && segment !== '.');
	if (segments.length === 0) {
		return '空路径';
	}
	if (segments.some((segment) => segment === '..')) {
		return '含上级回溯';
	}
	if (segments.some((segment) => segment.includes(':'))) {
		return '含盘符';
	}
	return null;
}

/** 文章名 = 源文件主干（`10_Skill/示例A.md` → `示例A`），供 wikilink 目标匹配。 */
function articleNameOf(source: string): string {
	const name = source.split('/').pop() ?? source;
	const dot = name.lastIndexOf('.');
	return dot > 0 ? name.slice(0, dot) : name;
}

/** 单个候选的入队结果。 */
type ItemOutcome =
	| { readonly ok: true; readonly accepted: readonly UploadTask[] }
	| { readonly ok: false; readonly error: ApiError };

/** 入队一篇：判定 → 归一 → 落 staging → 入队。任一步失败只影响这一篇。 */
async function importOne(
	deps: VaultDeps,
	plan: PlannedRequest,
	routeMap: Readonly<Record<string, string>>,
): Promise<ItemOutcome> {
	const file = resolveVaultFile(deps.vaultRoot, plan.source);

	// —— 闸一（本模块的第一道）：落盘前再跑一次放行判定 ——
	// 让 policy 读**这个文件**的 front matter（defense.py 用 sync 的解析器），
	// 而不是信任前端传来的候选列表——列表可能是几分钟前拉的，库可能已改过。
	let policy: Awaited<ReturnType<typeof runPolicy>>;
	try {
		policy = await runPolicy(deps, plan.source, undefined, file);
	} catch (error) {
		return { ok: false, error: toVaultError(error) };
	}
	if (!policy.allowed) {
		return { ok: false, error: apiError('E_POLICY', policy.reason) };
	}

	// —— 闸二：大小预检（A08 的阈值表，避免把超大文件读进内存）——
	const tooLarge = await oversizeExtension(file);
	if (tooLarge !== null) {
		return { ok: false, error: apiError('E_SIZE', tooLarge) };
	}

	// —— 闸三：正文归一（B1 映射表；读正文发生在判定放行之后）——
	let normalized: NormalizedNote;
	try {
		normalized = await normalizeNote(deps, plan, routeMap);
	} catch (error) {
		return { ok: false, error: toVaultError(error) };
	}

	// —— 闸四：构造队列项草稿并复校（与上传通路同一份校验）——
	const draft: ManifestDraft = {
		title: normalized.title,
		date: normalized.date,
		type: plan.type,
		summary: normalized.summary,
		tags: normalized.tags,
		// 能走到这里的都已过 policy 放行，且是用户显式勾选 + 填 slug 的人工动作，
		// 故 reviewed 置真——与 B1 promote.py「publish 恒 true」同一立场
		// （那里同样只处理已放行条目）。落盘前 publish.ts 还会再判一次。
		publish: true,
		draft: false,
		reviewed: true,
		slug: plan.slug,
		route: plan.route,
		source: plan.source,
	};
	const validation = validateDraft(draft);
	if (!validation.ok) {
		// message 来自 shared/frontmatter.ts 的固定文案，不含用户输入原文。
		const first = validation.errors[0];
		return {
			ok: false,
			error: apiError('E_TYPE', first?.message ?? '字段映射结果不合规。'),
		};
	}

	// —— 闸五：图片计划（解析库内路径 + 落盘名 + 大小/类型预检）——
	// 必须在写正文**之前**做完：正文里的图片站点路径要改成发布端将会使用的名字。
	let imagePlans: readonly ImagePlan[];
	try {
		imagePlans = await planImages(deps, normalized.images, plan.slug);
	} catch (error) {
		return { ok: false, error: toVaultError(error) };
	}
	let markdown = normalized.markdown;
	for (const image of imagePlans) {
		markdown = markdown.split(image.vaultSitePath).join(image.publishSitePath);
	}

	// —— 落 staging + 入队；入队失败则清掉本次落的临时文件（零残留）——
	const staged: string[] = [];
	try {
		const body = await stageText(deps.incomingDir, markdown);
		staged.push(body.storedName);
		const entries: {
			originalName: string;
			storedName: string;
			size: number;
			extension: UploadTask['extension'];
			manifest?: ManifestDraft | null;
		}[] = [
			{
				originalName: `${plan.slug}.md`,
				storedName: body.storedName,
				size: body.size,
				extension: 'md',
				manifest: normalizeDraft(draft),
			},
		];
		for (const image of imagePlans) {
			const bytes = await readFile(image.path);
			const landed = await stageBytes(deps.incomingDir, bytes);
			staged.push(landed.storedName);
			entries.push({
				originalName: image.siteName,
				storedName: landed.storedName,
				size: landed.size,
				extension: image.extension,
			});
		}
		const accepted = deps.queue.enqueue(entries);
		return { ok: true, accepted };
	} catch (error) {
		await Promise.all(
			staged.map((name) =>
				rm(join(deps.incomingDir, name), { force: true }).catch(() => undefined),
			),
		);
		return { ok: false, error: toVaultError(error) };
	}
}

/** normalize 步骤报出的「正文引用的一张图」：库内名与绝对路径。 */
interface VaultImageRef {
	readonly name: string;
	readonly path: string;
}

/** normalize 步骤的产出（正文已在 Python 侧映射 + 转换完毕）。 */
interface NormalizedNote {
	readonly markdown: string;
	readonly title: string;
	readonly date: string;
	readonly summary: string;
	readonly tags: string[];
	readonly images: readonly VaultImageRef[];
}

/** 调 defense.py 的 normalize 步骤，并把结果收敛成 NormalizedNote。 */
async function normalizeNote(
	deps: VaultDeps,
	plan: PlannedRequest,
	routeMap: Readonly<Record<string, string>>,
): Promise<NormalizedNote> {
	const value = await runDefenseStep(deps, 'normalize', {
		vaultRoot: deps.vaultRoot,
		source: plan.source,
		route: plan.route,
		type: plan.type,
		routeMap,
	});
	if (typeof value !== 'object' || value === null) {
		throw new VaultInputError('正文归一步骤返回的不是对象。');
	}
	const result = value as Record<string, unknown>;
	if (result.ok !== true) {
		const kind = result.kind === 'convert' ? 'E_CONVERT' : 'E_TYPE';
		const reason = typeof result.reason === 'string' ? result.reason : '正文归一失败。';
		throw new VaultItemError(apiError(kind, reason));
	}
	const markdown = result.markdown;
	if (typeof markdown !== 'string' || markdown.length === 0) {
		throw new VaultInputError('正文归一步骤没有返回 markdown。');
	}
	return {
		markdown,
		title: textOf(result.title),
		date: textOf(result.date),
		summary: textOf(result.summary),
		tags: Array.isArray(result.tags)
			? result.tags.filter((tag): tag is string => typeof tag === 'string')
			: [],
		images: parseImages(result.images),
	};
}

/** 取字符串字段；缺失按空串（后续 validateDraft 会因必填为空而拒）。 */
function textOf(value: unknown): string {
	return typeof value === 'string' ? value : '';
}

/** 解析图片清单 `[{name, path}]`；畸形条目直接抛（不静默丢图）。 */
function parseImages(value: unknown): readonly VaultImageRef[] {
	if (!Array.isArray(value)) {
		return [];
	}
	return value.map((raw) => {
		if (typeof raw !== 'object' || raw === null) {
			throw new VaultInputError('图片条目不是对象。');
		}
		const entry = raw as Record<string, unknown>;
		if (typeof entry.name !== 'string' || typeof entry.path !== 'string') {
			throw new VaultInputError('图片条目缺少 name/path。');
		}
		return { name: entry.name, path: entry.path };
	});
}

// ============================================================================
// 五、路径与落盘（staging 是唯一写入口；src/content 归 publish.ts）
// ============================================================================

/** 把知识库相对路径解析为绝对路径，并校验它确实在 vault 根内（纵深防御）。 */
export function resolveVaultFile(vaultRoot: string, source: string): string {
	const root = resolve(vaultRoot);
	const target = resolve(root, ...source.replace(/\\/g, '/').split('/'));
	const rel = relative(root, target);
	if (rel.length === 0 || rel.startsWith('..') || isAbsolute(rel)) {
		// 不回显被解析出的路径，只说明发生了什么。
		throw new VaultItemError(apiError('E_TYPE', '知识库相对路径越出知识库根目录。'));
	}
	return target;
}

/** 大小预检：超过 A08 分段上限的 md 直接拒（返回脱敏文案），否则返回 null。 */
async function oversizeExtension(file: string): Promise<string | null> {
	const limit = MAX_SIZE_BYTES_BY_EXTENSION.md;
	try {
		const info = await stat(file);
		if (!info.isFile()) {
			return '目标不是普通文件。';
		}
		if (info.size > limit) {
			return `正文超过 ${limit} 字节上限（Markdown ≤512KB）。`;
		}
		return null;
	} catch {
		return '源文件不存在或不可读。';
	}
}

/** 一次 staging 落盘的结果。 */
interface LandedFile {
	readonly storedName: string;
	readonly size: number;
}

/**
 * 把归一后的正文写进 staging：先写 `.part` 再原子 rename。
 *
 * 与 upload.ts 的 landFile、publish.ts 的 atomicWriteText 同一取向：下游
 * （validating 阶段）永远看不到半写文件。文件名是 UUID，原名只作元数据。
 */
async function stageText(incomingDir: string, text: string): Promise<LandedFile> {
	const storedName = randomUUID();
	const directory = resolve(incomingDir);
	await mkdir(directory, { recursive: true });
	const target = join(directory, storedName);
	const temporary = `${target}.part`;
	try {
		await writeFile(temporary, text, 'utf8');
		await rename(temporary, target);
	} catch (error) {
		await rm(temporary, { force: true }).catch(() => undefined);
		throw error;
	}
	return { storedName, size: Buffer.byteLength(text, 'utf8') };
}

/**
 * 把二进制（图片字节）原样写进 staging：同样是 `.part` + rename。
 *
 * 单独一个函数而不是给 stageText 传 Buffer：文本路径按 UTF-8 写、二进制路径
 * 必须一个字节都不改（GPS 剥离归 A08/publish 通道，这里只做搬运）。
 */
async function stageBytes(incomingDir: string, bytes: Buffer): Promise<LandedFile> {
	const storedName = randomUUID();
	const directory = resolve(incomingDir);
	await mkdir(directory, { recursive: true });
	const target = join(directory, storedName);
	const temporary = `${target}.part`;
	try {
		await writeFile(temporary, bytes);
		await rename(temporary, target);
	} catch (error) {
		await rm(temporary, { force: true }).catch(() => undefined);
		throw error;
	}
	return { storedName, size: bytes.byteLength };
}

/** 一张随正文入队的图片的计划（库内路径 + 两端站点路径 + 扩展名）。 */
interface ImagePlan {
	/** 知识库内的绝对路径（字节来源）。 */
	readonly path: string;
	/** 归一后正文里的站点路径（promote 用原名基名生成）。 */
	readonly vaultSitePath: string;
	/** 发布端将要使用的站点路径（publish.ts 的 safeImageFileName）。 */
	readonly publishSitePath: string;
	/** 队列项的 originalName = 发布端落盘名（三者必须一致才对得上）。 */
	readonly siteName: string;
	readonly extension: UploadExtension;
}

/**
 * 解析正文引用的每张图：库内路径、两端站点路径、类型与大小预检。
 *
 * 两处命名必须对齐，否则产出一条必然的坏图：
 *   - promote 的 image_map 用**原名基名**生成站点路径（`/img/<slug>/<原名>`）；
 *   - admin 发布通道的落盘名走 publish.ts 的 `safeImageFileName`
 *     （中文/空格等转连字符）。
 * 于是正文里的路径要被改成发布端**将会使用**的那个名字，队列项的 originalName
 * 也用同一个——publish.ts 按正文引用名去队列里找图，三者一致才对得上。
 */
async function planImages(
	deps: VaultDeps,
	images: readonly { readonly name: string; readonly path: string }[],
	slug: string,
): Promise<readonly ImagePlan[]> {
	const plans: ImagePlan[] = [];
	for (const image of images) {
		// 防线给的路径也要验：它必须落在 vault 根内（防适配器被喂一个库外路径）。
		const file = assertInsideVault(deps.vaultRoot, image.path);
		const extension = extensionOf(image.name);
		if (extension !== 'png' && extension !== 'jpg' && extension !== 'webp') {
			throw new VaultItemError(
				apiError('E_TYPE', '正文引用了不支持的图片类型（只支持 png / jpg / webp）。'),
			);
		}
		const info = await stat(file).catch(() => null);
		if (info === null || !info.isFile()) {
			throw new VaultItemError(apiError('E_TYPE', '正文引用的图片在知识库内不存在。'));
		}
		const limit = MAX_SIZE_BYTES_BY_EXTENSION[extension];
		if (info.size > limit) {
			throw new VaultItemError(apiError('E_SIZE', `图片超过 ${limit} 字节上限。`));
		}
		const vaultBaseName = image.name.split('/').pop() ?? image.name;
		const siteName = safeImageFileName(image.name, extension);
		plans.push({
			path: file,
			vaultSitePath: `/img/${slug}/${vaultBaseName}`,
			publishSitePath: `/img/${slug}/${siteName}`,
			siteName,
			extension,
		});
	}
	return plans;
}

/** 相对路径的 POSIX 形式（供跨平台比较；Windows 下 relative() 返回反斜杠）。 */
function posixRel(root: string, target: string): string {
	return relative(root, target).split(sep).join('/');
}

/** 校验图片路径是否在 vault 根内（供上面 stageImage 使用）。 */
function assertInsideVault(vaultRoot: string, imagePath: string): string {
	const root = resolve(vaultRoot);
	const target = resolve(imagePath);
	const rel = posixRel(root, target);
	if (rel.length === 0 || rel.startsWith('..') || isAbsolute(rel)) {
		throw new VaultItemError(apiError('E_TYPE', '正文引用的图片越出知识库根目录。'));
	}
	return target;
}
