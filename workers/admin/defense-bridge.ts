/**
 * 防线调用点收敛（M1a）——policy / scanner / convert / candidates / normalize 的**唯一调用点**。
 *
 * 定位（交付物硬约束）：三层防线（policy/scanner/convert）的调用点本卡**只收敛不替换**，
 * 全部收到本文件一个 `DefenseBridge` 后面；判定逻辑零重写。M1b 做 Pyodide 化时，
 * **只换这一个文件的 runner 实现**，其余代码不动。
 *
 *     ┌───────────────────────────────────────────────────────────┐
 *     │ M1b 替换点：createM1aPlaceholderRunner()                    │
 *     │   换成 Pyodide Python Worker 同进程 import                  │
 *     │   scripts/publish/{policy,scanner,convert,promote,sync}     │
 *     │   （docs/后端重构-D1架构-v2.md §6.1：真复用，同一份源码）      │
 *     └───────────────────────────────────────────────────────────┘
 *
 * 为什么 M1a 是占位（pass-through）：Workers 运行期没有 Python 子进程（workerd 无
 * child_process），防线的 Workers 落地按设计留到 M1b（Pyodide）。本卡只把「在哪调用」
 * 固定成一个 seam，并让六态队列/发布在本地 D1 上能联调通过。**占位放行 + 零命中 +
 * 恒等转换仅用于本地六态联调，不得用于生产**——生产部署前必须由 M1b 接入真防线，
 * 或回退到 `npm run admin`（Node 环回模式，保留完整的子进程真防线，§6.5 fallback）。
 *
 * 接口按 Workers 现实设计：scan/convert/policy 吃**数据**（text / frontMatter），
 * 不碰文件路径（Workers 无 fs；上传字节已在 D1 payload 里）。这与 Pyodide 同进程
 * import 的形态一致——届时把字节喂给 policy.decide / scanner.scan_text / convert.convert_text。
 */

import type { ApiError, ScanFinding } from '../../tools/admin/shared/types.ts';
import { ERROR_CATEGORY_BY_CODE } from '../../tools/admin/shared/types.ts';

/** defense.py 的五个步骤名（与 pipeline.ts 的 DefenseStep 对齐）。 */
export type DefenseStep = 'policy' | 'scan' | 'convert' | 'candidates' | 'normalize';

/** 放行判定结果。 */
export interface PolicyOutcome {
	readonly allowed: boolean;
	readonly reason: string;
}

/** 敏感扫描结果。 */
export interface ScanOutcome {
	readonly findings: readonly ScanFinding[];
	readonly count: number;
}

/** 语法转换结果。errors 非空 = 存在未放行目标，上层必须中止。 */
export interface ConvertOutcome {
	readonly text: string;
	readonly errors: readonly string[];
	readonly ok: boolean;
}

/**
 * 防线 runner：执行一个步骤，返回未定型结果（形状由上层 typed wrapper 校验）。
 * M1a 注入占位 runner；M1b 注入 Pyodide runner。
 */
export type DefenseRunner = (step: DefenseStep, payload: unknown) => Promise<unknown>;

/** 由错误码构造脱敏 ApiError。 */
function apiError(code: 'E_POLICY' | 'E_SCAN' | 'E_CONVERT', message: string): ApiError {
	return { code, category: ERROR_CATEGORY_BY_CODE[code], message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 校验返回值形状；不符即抛（防线输出契约被破坏，不能静默接受）。 */
function asShape<T>(value: unknown, keys: readonly string[], step: string): T {
	if (!isRecord(value)) {
		throw new Error(`${step} 步骤返回的不是对象。`);
	}
	for (const key of keys) {
		if (!(key in value)) {
			throw new Error(`${step} 步骤返回缺少字段 ${key}。`);
		}
	}
	return value as T;
}

/** 防线桥：把调用点收敛到一组类型化方法，全部委派给注入的 runner。 */
export interface DefenseBridge {
	policy(source: string, frontMatter?: Readonly<Record<string, unknown>>): Promise<PolicyOutcome>;
	scan(text: string): Promise<ScanOutcome>;
	convert(
		text: string,
		routeMap: Readonly<Record<string, string>>,
		imageMap?: Readonly<Record<string, string>>,
	): Promise<ConvertOutcome>;
	candidates(vaultRoot: string): Promise<unknown>;
	normalize(payload: unknown): Promise<unknown>;
}

/** 用注入的 runner 组装防线桥（typed wrapper 只递参 + 校验形状 + 脱敏出口）。 */
export function createDefenseBridge(runner: DefenseRunner): DefenseBridge {
	return {
		async policy(source, frontMatter) {
			const payload =
				frontMatter !== undefined ? { source, frontMatter } : { source, frontMatter: {} };
			const value = await runner('policy', payload);
			return asShape<PolicyOutcome>(value, ['allowed', 'reason'], 'policy');
		},
		async scan(text) {
			const value = await runner('scan', { text });
			return asShape<ScanOutcome>(value, ['findings', 'count'], 'scan');
		},
		async convert(text, routeMap, imageMap = {}) {
			const value = await runner('convert', { text, routeMap, imageMap });
			return asShape<ConvertOutcome>(value, ['text', 'errors', 'ok'], 'convert');
		},
		async candidates(vaultRoot) {
			return runner('candidates', { vaultRoot });
		},
		async normalize(payload) {
			return runner('normalize', payload);
		},
	};
}

/**
 * **M1b 替换点**：M1a 的占位 runner。
 *
 * 放行 + 零命中 + 恒等转换——让六态队列与发布在本地 D1 上联调通过。
 * M1b 删掉本函数，换成 Pyodide 同进程 import scripts/publish 的 runner：
 *   - policy  → policy.decide(source, front_matter)
 *   - scan    → scanner.scan_text(text)（命中计数/脱敏 context 由 Python 侧产出）
 *   - convert → convert.convert_text(text, route_map, image_map)
 *   - candidates / normalize → 复用 promote / sync 的既有函数（见 defense.py）
 * 换完后，占位的「一律放行」消失，私有目录默认拦截、敏感命中整批中止的语义在
 * Workers 上与 CPython 对等（TM-017 的对等测试在 M1b 补）。
 */
export function createM1aPlaceholderRunner(): DefenseRunner {
	return async (step, payload) => {
		switch (step) {
			case 'policy':
				return { allowed: true, reason: 'M1a 占位：防线未接入（M1b Pyodide 化后生效）' };
			case 'scan':
				return { findings: [], count: 0 };
			case 'convert':
				return {
					text: isRecord(payload) && typeof payload.text === 'string' ? payload.text : '',
					errors: [],
					ok: true,
				};
			case 'candidates':
				return { candidates: [] };
			case 'normalize':
				return { ok: false, kind: 'mapping', reason: 'M1a 占位：normalize 未接入（M1b）' };
			default:
				throw apiError('E_CONVERT', '未知防线步骤。').message;
		}
	};
}
