/**
 * 防线调用点收敛（M1a）——policy / scanner / convert / candidates / normalize 的**唯一调用点**。
 *
 * 定位（交付物硬约束）：三层防线（policy/scanner/convert）的调用点本卡**只收敛不替换**，
 * 全部收到本文件一个 `DefenseBridge` 后面；判定逻辑零重写。M1b 做 Pyodide 化时，
 * **只换这一个文件的 runner 实现**，其余代码不动。
 *
 * M1b 已替换：createDefenseWorkerRunner(env.DEFENSE) 经 service binding 调
 * workers/defense（Pyodide 同进程 import scripts/publish/ 源码，真复用）；
 * candidates/normalize 在 Workers 侧显式禁用（vault 桥留 Node 环回模式）。
 *
 *
 * 接口按 Workers 现实设计：scan/convert/policy 吃**数据**（text / frontMatter），
 * 不碰文件路径（Workers 无 fs；上传字节已在 D1 payload 里）。这与 Pyodide 同进程
 * import 的形态一致：字节喂给 policy.decide / scanner.scan_text / convert.convert_text。
 */

import type { ScanFinding } from '../../tools/admin/shared/types.ts';
import type { Fetcher } from './env.ts';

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

/** EXIF 剥离结果（与 workers/defense 的 /images/strip 响应对齐）。 */
export interface StripImageOutcome {
	readonly bytesBase64: string;
	readonly report: {
		readonly had_gps: boolean;
		readonly gps_tags_removed: number;
		readonly gps_ifds_removed: number;
	};
}

/** 图片剥离器（Workers 侧经 defense Worker 的 /images/strip，字节由调用方给）。 */
export type ImageStripper = (name: string, bytesBase64: string) => Promise<StripImageOutcome>;

/**
 * 防线 runner：执行一个步骤，返回未定型结果（形状由上层 typed wrapper 校验）。
 * 生产注入 Pyodide Worker runner（见 createDefenseWorkerRunner）；测试注入替身。
 */
export type DefenseRunner = (step: DefenseStep, payload: unknown) => Promise<unknown>;

/** defense Worker 的步骤路径（与 workers/defense/entry.py 的 STEPS 对齐）。 */
const STEP_PATHS: Record<'policy' | 'scan' | 'convert', string> = {
	policy: '/policy',
	scan: '/scan',
	convert: '/convert',
};

/** EXIF 剥离路径（bytesBase64 形态，与 entry.py 的 /images/strip 对齐）。 */
const IMAGES_STRIP_PATH = '/images/strip';

/** 防线步骤执行失败（对上层归一为脱敏 ApiError；详情只进审计）。 */
export class DefenseUnavailableError extends Error {
	constructor(step: string) {
		super(`防线步骤 ${step} 执行失败。`);
		this.name = 'DefenseUnavailableError';
	}
}

/**
 * **M1b 真防线 runner**：经 service binding 调 workers/defense（Pyodide Worker，
 * 同进程 import scripts/publish/ 源码——判定逻辑零重写）。
 *
 * 形态对齐 entry.py：POST + JSON 体；步骤结果 200 在体里（含 allowed=false /
 * findings 非空 / errors 非空——「判定拒绝」是正常结果不是 HTTP 错误）；4xx 是
 * 入参非法（AdapterError 脱敏消息）；5xx/网络异常归一 DefenseUnavailableError。
 *
 * 为什么这是「import 复用」的 Workers 形态：跑的是同一份 Python 源码（[build]
 * 步骤逐字节复制进 Worker 包，defense.test.py 的字节对等断言看守），不是 TS 重写。
 */
export function createDefenseWorkerRunner(defense: Fetcher): DefenseRunner {
	return async (step, payload) => {
		// 显式比较（而非 Set.has）：让 TS 把 step 收窄成 STEP_PATHS 的三个键。
		if (step === 'candidates' || step === 'normalize') {
			throw new Error(
				`${step} 步骤在 Workers 侧禁用：vault 桥保留在 Node 环回模式（npm run admin）。`,
			);
		}
		const path = STEP_PATHS[step];
		if (path === undefined) {
			throw new Error(`未知防线步骤：${step}`);
		}
		let response: Response;
		try {
			response = await defense.fetch(`http://defense.invalid${path}`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(payload),
			});
		} catch {
			throw new DefenseUnavailableError(step);
		}
		if (!response.ok) {
			// 4xx = 入参非法（消息已由 Python 侧脱敏，可上屏）；5xx = 防线内部失败（脱敏）。
			if (response.status >= 400 && response.status < 500) {
				const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
				const message = typeof body?.error === 'string' ? body.error : '防线入参非法。';
				throw new Error(message);
			}
			throw new DefenseUnavailableError(step);
		}
		return response.json();
	};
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
	/** EXIF 剥离（上传/远程编辑的图片字节经 defense Worker 剥 GPS 后才可进 R2）。 */
	stripImage(name: string, bytesBase64: string): Promise<StripImageOutcome>;
}

/** 用注入的 runner 组装防线桥（typed wrapper 只递参 + 校验形状 + 脱敏出口）。 */
export function createDefenseBridge(
	runner: DefenseRunner,
	stripImage?: ImageStripper,
): DefenseBridge {
	const strip =
		stripImage ??
		((): Promise<StripImageOutcome> => {
			throw new Error('EXIF 剥离器未注入（Workers 侧应注入 createImageStripper）。');
		});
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
		stripImage: strip,
	};
}

/** 组装 EXIF 剥离器（经 defense Worker 的 /images/strip；字节由调用方给）。 */
export function createImageStripper(defense: Fetcher): ImageStripper {
	return async (name, bytesBase64) => {
		let response: Response;
		try {
			response = await defense.fetch(`http://defense.invalid${IMAGES_STRIP_PATH}`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ name, bytesBase64 }),
			});
		} catch {
			throw new DefenseUnavailableError('images/strip');
		}
		if (!response.ok) {
			if (response.status >= 400 && response.status < 500) {
				const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
				const message = typeof body?.error === 'string' ? body.error : '图片剥离入参非法。';
				throw new Error(message);
			}
			throw new DefenseUnavailableError('images/strip');
		}
		const value: unknown = await response.json();
		return asShape<StripImageOutcome>(value, ['bytesBase64', 'report'], 'images/strip');
	};
}
