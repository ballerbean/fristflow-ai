/**
 * admin 队列与既有三层防线的适配层（A09）。
 *
 * 定位（docs/admin-架构设计.md §6）：
 *   队列项依次过 policy → scanner → convert 三道防线，**逻辑全部复用
 *   `scripts/publish/` 下的既有 Python 模块**。本文件与同目录的 defense.py
 *   都不重写任何一行判定、扫描或转换逻辑。分工是：
 *
 *     pipeline.ts（本文件，Node/TS）
 *        ① 语言桥：以**子进程**调用 defense.py（§6.3 的结论：admin 是
 *           Node、防线是 Python，跨语言无法直接 import，子进程复用同一份
 *           已验证的源码）；
 *        ② 参数装配与结果翻译：把队列项信息组装成 JSON 经 stdin 递送，
 *           把 Python 的 JSON 输出翻译成 shared/types.ts 的 ApiError；
 *        ③ 脱敏出口：对外只暴露错误码 / 计数 / 规则 id / 行号，
 *           **绝不把 Python 侧的原始输出透传到前端**；
 *        ④ 整批中止：任一项 scanner 命中 → 整批不再继续。
 *
 *     defense.py（Python，同目录）
 *        `import` 既有 policy / scanner / convert / sync 并调用其既有函数，
 *        只做「unpack JSON → 调用 → pack JSON」，不含任何业务逻辑。
 *
 * 铁律（§6.1、§6.3、A09 硬约束）：
 *   - **禁止在 TS 里重写** `decide` / `scan_text` / `convert_text` 的任何一行
 *     逻辑。既有 126 项 pytest 是这些逻辑的唯一真相源；复制一份就会漂移。
 *   - **不 import `src/` 下任何模块**（§2.4 禁止跨层 import）。
 *   - 错误信息脱敏：只出规则 id / 行号 / 计数，不出敏感原文。
 *
 * 为什么是子进程，而不是别的桥
 *     AGENTS.md 规定「依赖只增不减需说明理由」，Python 侧坚持零依赖。
 *     WASM 化 Python（Pyodide）要给 Node 侧引入几十 MB 运行时；JSON-RPC
 *     常驻服务要新增一个进程生命周期与监听端口。子进程是唯一「零新增依赖、
 *     不改 Python 侧既有文件、复用同一份源码」的方案。代价是每次调用约
 *     30–80ms 的解释器启动开销——对「本地单人、每批 ≤ 20 项」的量级
 *     完全可接受，换来的是防线升级即时生效（改 rules.json 即生效）。
 *
 * 为什么内容走 stdin 而不走命令行参数
 *     命令行参数在 Windows 上会出现在进程列表里（tasklist / wmic 可读），
 *     front matter 与正文都可能含敏感键值。因此 defense.py 的入参一律经
 *     stdin 的 JSON 递送，命令行只有一个 `--step <名字>`。
 *
 * 与 sync.py 的关系（§6.2 表格最后一行）
 *     sync.py 是「读清单 → 判定 → 扫描 → 转换 → 落 staging」的**整链编排**，
 *     面向 CLI 批处理。admin 需要单文件粒度的三道工序 + 队列状态投影，
 *     否则每一项的进度要等整链跑完才能更新一次（架构设计 §10 开放问题
 *     Q1 的答案：逐步调用，不用 sync.py 整链）。因此复用的是 sync.py
 *     复用的那三个模块，而不是 sync.py 本身。
 */

import { spawn } from 'node:child_process';

import type { ApiError, ScanFinding, UploadTask } from '../shared/types.ts';
import { ERROR_CATEGORY_BY_CODE } from '../shared/types.ts';

// ============================================================================
// 一、路径与常量
// ============================================================================

/** 管线依赖的外部路径与解释器，全部可注入（测试指向临时目录）。 */
export interface PipelinePaths {
	/** 站点仓库根目录（`scripts/publish/` 与其下的 `tools/` 都在其下）。 */
	readonly repoRoot: string;
	/** Python 解释器；默认 'python'（本机 PATH 与 CI 均可解析）。 */
	readonly python?: string;
	/** defense.py 的路径；缺省用仓库内的 ADAPTER_RELATIVE。测试可注入替身。 */
	readonly adapter?: string;
}

/**
 * defense.py 相对仓库根的位置。写死为常量而不是可配置入口：
 * admin 只允许复用**本仓库**的既有防线，不允许指向别处的 Python 代码
 * （否则「复用边界」就成了一句空话）。
 */
const ADAPTER_RELATIVE = ['tools', 'admin', 'server', 'defense.py'] as const;

/** Python 侧退出码契约（defense.py:64-66，2 与 scanner.py 的 EXIT_FINDINGS 对齐）。 */
const EXIT_OK = 0;
const EXIT_FINDINGS = 2;

/**
 * defense.py 的步骤名。
 *
 * 前三道是 A09 的三层防线（policy / scan / convert）；后两道是 B2「从知识库导入」：
 *   - `candidates`：扫公开候选目录，只返元数据（不读正文）；
 *   - `normalize`：入队前的正文归一（复用 promote.py 的字段映射表）。
 */
export type DefenseStep = 'policy' | 'scan' | 'convert' | 'candidates' | 'normalize';

/** 单道防线的子进程超时。本地单人工具，30s 足够跑完任何合法输入。 */
export const PIPELINE_TIMEOUT_MS = 30_000;

/** 单次调用的 stdout/stderr 字节上限，防止异常输出吃满内存。 */
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

/** 解析 defense.py 的位置（纯计算，便于测试断言「指向仓库内」）。 */
export function resolveAdapterPath(paths: PipelinePaths): string {
	if (paths.adapter !== undefined && paths.adapter.length > 0) return paths.adapter;
	return [...ADAPTER_RELATIVE].join('/');
}

// ============================================================================
// 二、错误模型
// ============================================================================

/** 防线无法执行（进程起不来、超时、返回不可解析、入参非法）。 */
export class PipelineInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'PipelineInputError';
	}
}

/** 由错误码构造脱敏 ApiError；category 从共享表推导，避免两处漂移。 */
function apiError(code: 'E_POLICY' | 'E_SCAN' | 'E_CONVERT', message: string): ApiError {
	return { code, category: ERROR_CATEGORY_BY_CODE[code], message };
}

function isApiErrorLike(value: unknown): value is ApiError {
	if (typeof value !== 'object' || value === null) return false;
	const candidate = value as Partial<ApiError>;
	return (
		typeof candidate.code === 'string' &&
		typeof candidate.category === 'string' &&
		typeof candidate.message === 'string'
	);
}

/** 把未知异常收敛为脱敏 ApiError，绝不回显堆栈或文件内容。 */
function toApiError(error: unknown): ApiError {
	if (isApiErrorLike(error)) return error;
	return apiError('E_CONVERT', '防线执行失败，详情见服务端审计日志（已脱敏）。');
}

// ============================================================================
// 三、子进程调用
// ============================================================================

/** 一次子进程调用的原始结果。 */
interface RunResult {
	readonly exitCode: number;
	readonly stdout: string;
	readonly stderr: string;
}

/**
 * 运行 defense.py 的一个步骤，把 `payload` 经 stdin 递送。
 *
 * 返回值是 Python 侧 stdout 最后一行 JSON 解析出的对象；
 * 无法执行时抛 PipelineInputError（消息已由 defense.py 脱敏，或只含退出码）。
 */
async function runStep(
	paths: PipelinePaths,
	step: DefenseStep,
	payload: unknown,
): Promise<unknown> {
	const script = resolveAdapterPath(paths);

	const result = await new Promise<RunResult>((resolvePromise, rejectPromise) => {
		const child = spawn(paths.python ?? 'python', [script, '--step', step], {
			cwd: paths.repoRoot,
			stdio: ['pipe', 'pipe', 'pipe'],
			// Windows 默认控制台编码（GBK）会把 Python 的中文 stderr 乱码，
			// 导致 reason 匹配失败；强制 UTF-8 保证跨平台一致。
			env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
			// 不经过 shell：参数永不被二次解释。
			shell: false,
			windowsHide: true,
		});

		let stdout = '';
		let stderr = '';
		let stdoutBytes = 0;
		let stderrBytes = 0;
		let settled = false;

		const timer = setTimeout(() => {
			child.kill();
		}, PIPELINE_TIMEOUT_MS);

		child.stdout.on('data', (chunk: Buffer) => {
			stdoutBytes += chunk.byteLength;
			if (stdoutBytes <= MAX_OUTPUT_BYTES) stdout += chunk.toString('utf8');
		});
		child.stderr.on('data', (chunk: Buffer) => {
			stderrBytes += chunk.byteLength;
			if (stderrBytes <= MAX_OUTPUT_BYTES) stderr += chunk.toString('utf8');
		});
		child.on('error', (error: Error) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			rejectPromise(new PipelineInputError(`无法启动 Python：${error.message}`));
		});
		child.on('close', (code: number | null) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolvePromise({ exitCode: code ?? -1, stdout, stderr });
		});

		child.stdin.end(JSON.stringify(payload), 'utf8');
	});

	return interpretResult(result, step);
}

/** 把子进程结果翻译为「值」或「抛脱敏错误」。 */
function interpretResult(result: RunResult, step: DefenseStep): unknown {
	// 正常路径：stdout 最后一行是 JSON。
	const value = tryParseLastJsonLine(result.stdout);
	if (value !== undefined) {
		return value;
	}

	// stderr 上的失败信封（defense.py 的 _fail）——消息已被 Python 侧脱敏。
	const failure = tryParseLastJsonLine(result.stderr);
	if (isRecord(failure) && typeof failure.error === 'string') {
		throw new PipelineInputError(failure.error);
	}

	// 其它非零退出：只报退出码，不回显任何输出（可能含 traceback 与本地路径）。
	if (result.exitCode !== EXIT_OK) {
		throw new PipelineInputError(`${step} 步骤异常退出（退出码 ${result.exitCode}）。`);
	}
	throw new PipelineInputError(`${step} 步骤没有返回可解析的结果。`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tryParseLastJsonLine(text: string): unknown {
	const lines = text
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
	const last = lines[lines.length - 1];
	if (last === undefined) return undefined;
	try {
		return JSON.parse(last) as unknown;
	} catch {
		return undefined;
	}
}

// ============================================================================
// 四、三道防线的类型化入口
// ============================================================================

/** 放行判定的结果。`reason` 是 policy.py 生成的可读原因，不含正文。 */
export interface PolicyOutcome {
	readonly allowed: boolean;
	readonly reason: string;
}

/** 敏感扫描的结果。`findings` 里的 context 已在 scanner.py 内脱敏。 */
export interface ScanOutcome {
	readonly findings: readonly ScanFinding[];
	readonly count: number;
}

/** 语法转换的结果。`errors` 非空 = 存在未放行目标，上层必须中止。 */
export interface ConvertOutcome {
	readonly text: string;
	readonly errors: readonly string[];
	readonly ok: boolean;
}

/**
 * 第一道：放行判定（policy.decide）。
 *
 * 硬约束：**同步层判定**——私有目录默认拦截，只认 front matter 显式
 * `publish: true`。这条语义完全由 policy.py 实现，本函数只递参与翻译。
 *
 * @param source      主库相对路径。admin 上传的文件不带主库目录信息，该路径
 *                    必须由调用方给出；缺省时退回 storedName，而「未知来源」
 *                    在 policy.py 里就是 deny-by-default 拒绝——失效方向是
 *                    漏发，可恢复，符合 §6.1 的白名单取向。
 * @param frontMatter A11 编辑器产出的草稿（选填）；缺省时由 defense.py 从
 *                    `file` 指向的上传文件解析 front matter，解析器复用 sync 的同一份。
 * @param file        待解析 front matter 的文件绝对路径（选填）。**仅当 `frontMatter`
 *                    缺省时生效**：A15 落盘前复检要让 policy 读**将被发布的实际文件**的
 *                    front matter（而不是调用方另传的一份可能与之漂移的映射），
 *                    故用文件路径而不是在 TS 侧再写一个 front matter 解析器
 *                    （两个解析器对 `"true"` 字符串、缩进、注释的处理只要差一点，
 *                    deny-by-default 就会漂移——与 defense.py 的说明同源）。
 */
export async function runPolicy(
	paths: PipelinePaths,
	source: string,
	frontMatter?: Readonly<Record<string, unknown>>,
	file?: string,
): Promise<PolicyOutcome> {
	const payload =
		frontMatter !== undefined
			? { source, frontMatter }
			: file !== undefined
				? { source, file }
				: { source, frontMatter: {} };
	const value = await runStep(paths, 'policy', payload);
	return asShape<PolicyOutcome>(value, ['allowed', 'reason'], 'policy');
}

/**
 * 第二道：敏感扫描（scanner.scan_file）。
 *
 * 硬约束：**命中即整批中止**——不是「跳过命中篇、继续发其余」，退出码 2。
 * 本函数只报告命中；整批中止由 runBatch 执行（见其注释）。
 *
 * @param file 待扫描文件的绝对路径
 */
export async function runScanner(paths: PipelinePaths, file: string): Promise<ScanOutcome> {
	const value = await runStep(paths, 'scan', { file });
	return asShape<ScanOutcome>(value, ['findings', 'count'], 'scan');
}

/**
 * 第三道：语法转换（convert.convert_text）。
 *
 * 硬约束：未放行的 wikilink 目标**报错而非静默降级**。route_map 只含已放行
 * 条目——目标不在表内即未放行，convert.py 会记入 errors 并保留原语法
 * （convert.py:76-81），本函数只把 errors 带出来。
 *
 * @param text      待转换正文
 * @param routeMap  文章名 → 站点路由（仅已放行条目，与 sync.py:234-238 同构）
 * @param imageMap  图片名 → 站点路径（仅已放行文章引用的图片）
 */
export async function runConvert(
	paths: PipelinePaths,
	text: string,
	routeMap: Readonly<Record<string, string>>,
	imageMap: Readonly<Record<string, string>> = {},
): Promise<ConvertOutcome> {
	const value = await runStep(paths, 'convert', { text, routeMap, imageMap });
	return asShape<ConvertOutcome>(value, ['text', 'errors', 'ok'], 'convert');
}

/** 校验 Python 返回值的形状；不符即抛（防线输出契约被破坏，不能静默接受）。 */
function asShape<T>(
	value: unknown,
	keys: readonly string[],
	step: 'policy' | 'scan' | 'convert',
): T {
	if (!isRecord(value)) {
		throw new PipelineInputError(`${step} 步骤返回的不是对象。`);
	}
	for (const key of keys) {
		if (!(key in value)) {
			throw new PipelineInputError(`${step} 步骤返回缺少字段 ${key}。`);
		}
	}
	return value as T;
}

// ============================================================================
// 四·二、B2 知识库导入的通用步骤入口
// ============================================================================

/**
 * 调用 defense.py 的非防线步骤（`candidates` / `normalize`）。
 *
 * 为什么不在这两个调用点各写一份 spawn：子进程桥（stdin 递参、UTF-8、超时、
 * 输出上限、退出码翻译、脱敏出口）是**一套**实现，复制一份就会出现
 * 「防线调用脱敏、导入调用不脱敏」的漂移。这里只把既有的 runStep 开一个窄口子，
 * 返回的仍是未定型的 `unknown`——形状校验由调用方（server/vault.ts）按自己的
 * 契约做，因为这两个步骤的输出不是 ApiError 一族。
 */
export async function runDefenseStep(
	paths: PipelinePaths,
	step: 'candidates' | 'normalize',
	payload: unknown,
): Promise<unknown> {
	return runStep(paths, step, payload);
}

// ============================================================================
// 五、队列接线
// ============================================================================

/** 队列项在管线里用到的最小字段集合（解耦于 A07 的完整 UploadTask）。 */
export interface PipelineItem {
	readonly id: string;
	/** `.staging/incoming/` 下的落盘文件名（UUID）。 */
	readonly storedName: string;
	/** 主库相对路径，供 policy 判定；缺省时退回 storedName（→ deny-by-default）。 */
	readonly source?: string;
}

/** 单个队列项的脱敏结果（供调用方写回 UploadTask）。 */
export interface PipelineItemResult {
	readonly id: string;
	readonly stage: 'ready' | 'failed';
	readonly error: ApiError | null;
	/** 脱敏后的扫描命中；零命中为空数组。 */
	readonly findings: readonly ScanFinding[];
	/** 转换后的文本（仅 converting 成功后非空）。 */
	readonly convertedText: string | null;
}

/** pipeline 需要的外部能力，全部可注入（便于测试替身与隔离文件系统）。 */
export interface PipelineDeps extends PipelinePaths {
	/** 源文件根目录（`.staging/incoming/` 的绝对路径）。 */
	readonly sourceRoot: string;
	/** 本批已放行条目的路由表：文章名 → 站点路由。由调用方构建。 */
	readonly routeMap?: Readonly<Record<string, string>>;
	/** 本批已放行条目引用的图片映射。 */
	readonly imageMap?: Readonly<Record<string, string>>;
	/** 读文件（测试可注入内存内容，避免落盘）。 */
	readonly readText?: (path: string) => Promise<string>;
}

/** 源文件在 sourceRoot 下的路径。 */
function sourcePath(deps: PipelineDeps, item: PipelineItem): string {
	const root = deps.sourceRoot.replace(/[/\\]+$/, '');
	return `${root}/${item.storedName}`;
}

/** 默认读文件实现（与 defense.py 的读法一致：UTF-8）。 */
async function defaultReadText(path: string): Promise<string> {
	const { readFile } = await import('node:fs/promises');
	return readFile(path, 'utf8');
}

/**
 * 整批跑 scanner + convert 两道（validating 是 A08 的四道闸，不在这里）。
 *
 * 「命中即整批中止」的落点：任一项 scanner 命中，**不再继续处理其余项**，
 * 并把未处理项统一标记为本批中止——与 sync.py 的中止语义一致
 * （sync.py:142-148：先扫完全部，任一命中则整体不落盘）。
 *
 * 每项的 ApiError 都是脱敏的：只有错误码、分类与「计数 + 固定文案」。
 * 规则 id / 行号 / 脱敏 context 走 `findings`，由调用方决定是否展示
 * （前端约定：只展示 code + category，context 仅供人眼，见 types.ts）。
 *
 * @returns `aborted=true` 表示本批已中止，调用方应把该批全部项转 failed，
 *          且**不写任何内容文件**。
 */
export async function runBatch(
	deps: PipelineDeps,
	items: readonly PipelineItem[],
): Promise<{ aborted: boolean; results: PipelineItemResult[] }> {
	const readText = deps.readText ?? defaultReadText;
	const results: PipelineItemResult[] = [];
	let aborted = false;

	for (const item of items) {
		if (aborted) {
			results.push({
				id: item.id,
				stage: 'failed',
				error: apiError('E_SCAN', '同批已有项命中敏感规则，本批整体中止。'),
				findings: [],
				convertedText: null,
			});
			continue;
		}

		const file = sourcePath(deps, item);
		try {
			// —— 第二道：敏感扫描 ——
			const scan = await runScanner(deps, file);
			if (scan.count > 0) {
				aborted = true;
				results.push({
					id: item.id,
					stage: 'failed',
					error: apiError('E_SCAN', `敏感扫描命中 ${scan.count} 处，本批中止。`),
					findings: scan.findings,
					convertedText: null,
				});
				continue;
			}

			// —— 第三道：语法转换 ——
			const text = await readText(file);
			const converted = await runConvert(deps, text, deps.routeMap ?? {}, deps.imageMap ?? {});
			if (!converted.ok) {
				results.push({
					id: item.id,
					stage: 'failed',
					error: apiError(
						'E_CONVERT',
						`存在未放行的引用目标 ${converted.errors.length} 处，发布中止。`,
					),
					findings: [],
					convertedText: null,
				});
				continue;
			}

			results.push({
				id: item.id,
				stage: 'ready',
				error: null,
				findings: [],
				convertedText: converted.text,
			});
		} catch (error) {
			results.push({
				id: item.id,
				stage: 'failed',
				error: toApiError(error),
				findings: [],
				convertedText: null,
			});
		}
	}

	return { aborted, results };
}

/**
 * 单文件跑完整三道防线（policy → scanner → convert）。
 *
 * 队列不直接用它——queue.ts 的三段推进需要粒度更细的 handler，
 * 且 validating 归 A08。这个入口给 A13 的 E2E 测试与「这篇现在能不能发」的
 * 一次性校验用。
 */
export async function runSingle(
	deps: PipelineDeps,
	item: PipelineItem,
	frontMatter?: Readonly<Record<string, unknown>>,
): Promise<{
	readonly policy: PolicyOutcome;
	readonly scan: ScanOutcome | null;
	readonly convert: ConvertOutcome | null;
	readonly error: ApiError | null;
}> {
	const file = sourcePath(deps, item);
	const readText = deps.readText ?? defaultReadText;

	let policy: PolicyOutcome;
	try {
		policy = await runPolicy(deps, item.source ?? item.storedName, frontMatter);
	} catch (error) {
		return {
			policy: { allowed: false, reason: '' },
			scan: null,
			convert: null,
			error: toApiError(error),
		};
	}
	if (!policy.allowed) {
		return { policy, scan: null, convert: null, error: apiError('E_POLICY', policy.reason) };
	}

	try {
		const scan = await runScanner(deps, file);
		if (scan.count > 0) {
			return {
				policy,
				scan,
				convert: null,
				error: apiError('E_SCAN', `敏感扫描命中 ${scan.count} 处，本批中止。`),
			};
		}
		const text = await readText(file);
		const convert = await runConvert(deps, text, deps.routeMap ?? {}, deps.imageMap ?? {});
		if (!convert.ok) {
			return {
				policy,
				scan,
				convert,
				error: apiError(
					'E_CONVERT',
					`存在未放行的引用目标 ${convert.errors.length} 处，发布中止。`,
				),
			};
		}
		return { policy, scan, convert, error: null };
	} catch (error) {
		return { policy, scan: null, convert: null, error: toApiError(error) };
	}
}

/** UploadTask → PipelineItem 的适配（让 A07 的队列项能直接喂给本层）。 */
export function toPipelineItem(task: UploadTask, source?: string): PipelineItem {
	return source === undefined
		? { id: task.id, storedName: task.storedName }
		: { id: task.id, storedName: task.storedName, source };
}

/** 判断一个 ApiError 是否代表「整批应中止」（scanner 命中）。 */
export function isBatchAbortingError(error: ApiError | null): boolean {
	return error !== null && error.code === 'E_SCAN';
}

/** 退出码常量导出（测试与文档用；与 defense.py 的契约一致）。 */
export const PYTHON_EXIT_OK = EXIT_OK;
export const PYTHON_EXIT_FINDINGS = EXIT_FINDINGS;
