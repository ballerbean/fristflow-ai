/**
 * admin 审计日志（全操作留痕，结构化脱敏）。
 *
 * 威胁定位：
 *     TM-001（critical）——私有工作内容泄露且不可撤回。
 *     TM-010（medium）——部署预览泄露未公开内容。
 * 设计依据：docs/admin-架构设计.md §5 防护 7「日志脱敏」、§4.5 错误处理；
 *           AGENTS.md 安全铁律 5（token 不进源码、不进日志）。
 *
 * 脱敏的实现方式不是「先记下来再过滤」，而是**从结构上取消记录内容的能力**：
 *
 *   ① 事件结构封闭——只有 时间 / 操作类型 / 结果 / 条目路由 / 错误码 / 计数
 *      六个字段，**没有任何自由文本字段**（没有 message、没有 detail、没有
 *      snippet、没有 context）。调用方想写一句「这篇讲了什么」在类型层面就
 *      写不进来，而不是靠事后正则擦除。
 *   ② 运行期再兜一层——record() 只接受白名单键，遇到未声明的键**抛错**而非
 *      静默丢弃。静默丢弃会让调用方误以为「已经记下来了」，比报错更危险。
 *   ③ 路由虽是元数据，仍按路径形态校验（必须以 / 开头、不含空白与控制字符、
 *      长度 ≤ 200），防止把正文或客户名当「路由」塞进日志。
 *   ④ 落盘一律单行 JSONL（JSON.stringify），控制字符被转义，
 *      无法用换行伪造或截断日志行。
 *
 * 因此本模块**不可能**记录 token、文件内容、敏感原文、命中片段——这不是靠
 * 自觉，而是没有可用的字段。同理，扫描命中片段也不进审计：只进 count。
 *
 * 与 A02 的关系：errorCode 用结构化字符串而非共享 ErrorCode 枚举，
 * 是为了不在 A02 落地前产生跨任务依赖；A02 完成后可改为
 * `errorCode: ErrorCode | null`，字段集合不变。
 */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** 审计操作类型：登录 / 上传 / 校验 / 扫描 / 发布 / 撤回 / 知识库导入（B2）。取值封闭。 */
export const AUDIT_OPERATIONS = [
	'login',
	'upload',
	'validate',
	'scan',
	'publish',
	'rollback',
	// B2「从知识库导入」： candidates 只读候选列表（元数据）；import 是入队动作
	// （与 upload 同汇入六态队列，但来源不同，分开记便于对账）。
	'vault.candidates',
	'vault.import',
	// M1b 内容管理（远程编辑）。Workers 侧（workers/admin/audit.ts）持同一份
	// 列表（它 import node:fs 故不能被 Workers 引用），两侧改动必须同步。
	'content.read',
	'content.update',
	'content.delete',
] as const;

export type AuditOperation = (typeof AUDIT_OPERATIONS)[number];

/**
 * 操作结果。
 *   success——操作正常完成；
 *   failure——操作自身出错（IO、转换失败等）；
 *   denied ——被某道安全闸拦下（鉴权/CSRF/限流/放行判定/敏感扫描）。
 * denied 与 failure 分开，是因为前者是防线在工作，后者是系统在报错，
 * 两者的排查方向完全不同。
 */
export const AUDIT_OUTCOMES = ['success', 'failure', 'denied'] as const;

export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/** 条目路由的最大长度；超出视为调用方传错，拒绝记录而非静默截断。 */
export const MAX_ROUTE_LENGTH = 200;

/**
 * 控制字符（含 NUL、DEL 与换行）。路由里出现它们，要么是调用方把正文
 * 当路由传了，要么是想用换行伪造第二条日志行——两种都必须拒绝。
 *
 * 这里用 `String.fromCharCode` 逐个列出而非在正则字面量里写 `\u0000-\u001f`：
 * ESLint 的 no-control-regex 会把正则里的控制字符区间判为可疑模式，
 * 而**本处正是要检测控制字符**。把区间提出来在代码里显式表达，
 * 既不绕过一个真规则，也让「为什么这里出现控制字符」可读。
 */
const CONTROL_CHAR_CODES = [0, 9, 10, 11, 12, 13, 27, 31, 127];

/** 路由形态：以 / 开头，不含空白、引号、反斜杠与控制字符。 */
function isWellFormedRoute(route: string): boolean {
	if (!route.startsWith('/') || route.length > MAX_ROUTE_LENGTH) return false;
	if (/[\s"\\]/.test(route)) return false;
	for (const char of route) {
		if (CONTROL_CHAR_CODES.includes(char.charCodeAt(0))) return false;
	}
	return true;
}

/** 错误码最大长度。 */
export const MAX_ERROR_CODE_LENGTH = 32;

/** 错误码形态：E_ 前缀 + 大写下划线，与 A02 的 ErrorCode 枚举同形。 */
const ERROR_CODE_PATTERN = /^E_[A-Z0-9_]{1,31}$/;

/** 计数上限：超界视为调用方把「内容长度」当成了计数，拒绝记录。 */
export const MAX_COUNT = 1_000_000;

/** 内存中保留的最近事件条数；只影响 recent() 查询，不影响落盘。 */
export const DEFAULT_MEMORY_LIMIT = 1000;

/** 审计日志默认落盘位置（data/ 已被 .gitignore 覆盖，见 AGENTS.md 目录结构）。 */
export const DEFAULT_AUDIT_PATH = 'data/audit/admin-audit.jsonl';

/**
 * 一条审计事件。字段封闭，**没有任何自由文本字段**。
 *
 * 各操作下 count 的约定：
 *   upload  本次接收的文件数
 *   validate 校验失败数（outcome=failure 时）
 *   scan    敏感扫描命中数（outcome=denied 时；零命中不写事件）
 *   publish 本次落盘的条目数
 *   rollback 本次移除的文件数
 *   login   恒为 null（登录没有可计数的条目）
 */
export interface AuditEvent {
	/** 单调递增序号；跨进程续写时从日志末行恢复，便于发现缺行。 */
	seq: number;
	/** ISO 8601 UTC 时间戳。 */
	ts: string;
	operation: AuditOperation;
	outcome: AuditOutcome;
	/** 条目路由（如 /notes/sample-note/）；与条目无关的操作（登录）为 null。 */
	route: string | null;
	/** 错误码（E_AUTH…）；成功为 null。只放枚举值，不放可读原因。 */
	errorCode: string | null;
	/** 计数：该操作涉及的条目 / 文件 / 命中数量；无则为 null。 */
	count: number | null;
}

/** record() 的入参：除序号与时间戳外与 AuditEvent 相同。 */
export type AuditInput = Omit<AuditEvent, 'seq' | 'ts'>;

/**
 * 本模块**绝不**记录的字段名。
 * 测试用它断言 JSONL 行里不出现这些键，也不出现这些键对应的值。
 */
export const FORBIDDEN_FIELDS = [
	'token',
	'accessToken',
	'authorization',
	'password',
	'secret',
	'content',
	'body',
	'text',
	'snippet',
	'fragment',
	'frontMatter',
	'source',
] as const;

/** record() 接受的入参键白名单；白名单之外的键一律抛错。 */
const ALLOWED_INPUT_KEYS: readonly string[] = [
	'operation',
	'outcome',
	'route',
	'errorCode',
	'count',
];

/** 审计入参非法（未知操作 / 未知结果 / 未知键 / 形态不符）。 */
export class AuditValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'AuditValidationError';
	}
}

export interface AuditLogOptions {
	/** 自定义写入目标（测试注入内存数组）。 */
	sink?: (line: string) => void;
	/** JSONL 日志路径；与 sink 都缺省时只写内存、不落盘。 */
	path?: string;
	/** 时钟注入，便于测试时间戳与序号恢复。 */
	now?: () => Date;
	/** 内存保留条数上限，默认 DEFAULT_MEMORY_LIMIT。 */
	memoryLimit?: number;
}

/** 把事件格式化为一行人类可读摘要（同样只含元数据，供控制台使用）。 */
export function formatEvent(event: AuditEvent): string {
	const parts = [event.ts, event.operation, event.outcome];
	if (event.route !== null) parts.push(`route=${event.route}`);
	if (event.errorCode !== null) parts.push(`code=${event.errorCode}`);
	if (event.count !== null) parts.push(`count=${event.count}`);
	parts.push(`seq=${event.seq}`);
	return parts.join(' ');
}

/** 从既有 JSONL 末行恢复序号，使跨进程续写的日志连续（读失败按 0 起）。 */
function recoverSeq(path: string): number {
	try {
		const raw = readFileSync(path, 'utf8');
		const lines = raw.split('\n').filter((line) => line.trim().length > 0);
		const last: string | undefined = lines[lines.length - 1];
		if (last === undefined) return 0;
		const parsed: unknown = JSON.parse(last);
		if (typeof parsed === 'object' && parsed !== null && 'seq' in parsed) {
			const seq: unknown = (parsed as { seq: unknown }).seq;
			if (typeof seq === 'number' && Number.isInteger(seq) && seq >= 0) return seq;
		}
		return 0;
	} catch {
		return 0;
	}
}

/**
 * 审计日志。
 *
 * 用法：
 *   const audit = new AuditLog({ path: 'data/audit/admin-audit.jsonl' });
 *   audit.record({ operation: 'scan', outcome: 'denied', route: '/notes/x/',
 *                  errorCode: 'E_SCAN', count: 3 });
 *
 * 线程/进程模型：本地单用户工具，单进程追加写即可；序号按文件末行恢复，
 * 不引入文件锁（多进程并发写同一 JSONL 会交错行，属本地工具可接受代价，
 * 真要多进程须先加锁——那是另一次设计变更）。
 */
export class AuditLog {
	/** 落盘路径；仅内存模式下为 null。 */
	readonly path: string | null;

	private readonly sink: (line: string) => void;
	private readonly now: () => Date;
	private readonly memoryLimit: number;
	private readonly memory: AuditEvent[] = [];
	private lastSeq: number;

	constructor(options: AuditLogOptions = {}) {
		this.now = options.now ?? (() => new Date());
		this.memoryLimit = options.memoryLimit ?? DEFAULT_MEMORY_LIMIT;
		this.path = options.path ?? null;

		if (options.sink !== undefined) {
			this.sink = options.sink;
			this.lastSeq = 0;
			return;
		}

		if (options.path !== undefined) {
			const target = options.path;
			mkdirSync(dirname(target), { recursive: true });
			this.sink = (line: string) => appendFileSync(target, `${line}\n`, 'utf8');
			this.lastSeq = recoverSeq(target);
			return;
		}

		this.sink = () => {};
		this.lastSeq = 0;
	}

	/**
	 * 记录一次操作。返回写入的事件（含序号与时间戳）。
	 *
	 * 抛 AuditValidationError：操作类型/结果不在枚举内、出现白名单之外的键、
	 * 路由或错误码形态不符、计数不是 0..MAX_COUNT 的整数。
	 */
	record(input: AuditInput): AuditEvent {
		_assertAllowedKeys(input);

		const operation = input.operation;
		if (!AUDIT_OPERATIONS.includes(operation)) {
			throw new AuditValidationError(
				`未知审计操作类型：${String(operation)}（只能是 ${AUDIT_OPERATIONS.join(' / ')}）`,
			);
		}

		const outcome = input.outcome;
		if (!AUDIT_OUTCOMES.includes(outcome)) {
			throw new AuditValidationError(
				`未知审计结果：${String(outcome)}（只能是 ${AUDIT_OUTCOMES.join(' / ')}）`,
			);
		}

		// 先完成全部校验再分配序号：被拒绝的事件不得占用序号，
		// 否则序号缺口会让「缺行检测」失去意义（缺行正是我们要能发现的）。
		const route = _normalizeRoute(input.route);
		const errorCode = _normalizeErrorCode(input.errorCode);
		const count = _normalizeCount(input.count);

		const event: AuditEvent = {
			seq: ++this.lastSeq,
			ts: this.now().toISOString(),
			operation,
			outcome,
			route,
			errorCode,
			count,
		};

		this.memory.push(event);
		if (this.memory.length > this.memoryLimit) this.memory.shift();
		this.sink(JSON.stringify(event));
		return event;
	}

	/** 最近 n 条事件（倒序返回，便于「刚才发生了什么」）。 */
	recent(n = 20): AuditEvent[] {
		const size = Math.max(0, Math.floor(n));
		return this.memory.slice(-size).reverse();
	}

	/** 当前序号（即已记录的条数）。 */
	get size(): number {
		return this.lastSeq;
	}
}

function _assertAllowedKeys(input: AuditInput): void {
	for (const key of Object.keys(input)) {
		if (!ALLOWED_INPUT_KEYS.includes(key)) {
			throw new AuditValidationError(
				`审计事件不接受字段 ${key!}（只接受 ${ALLOWED_INPUT_KEYS.join(' / ')}）。` +
					'审计日志只记录元数据，内容与凭据一律不得入日志。',
			);
		}
	}
}

function _normalizeRoute(route: string | null | undefined): string | null {
	if (route === undefined || route === null) return null;
	if (typeof route !== 'string') {
		throw new AuditValidationError('路由必须是字符串或 null');
	}
	if (!isWellFormedRoute(route)) {
		throw new AuditValidationError(
			`路由形态非法：必须以 / 开头，不含空白与控制字符，长度 ≤ ${MAX_ROUTE_LENGTH}`,
		);
	}
	return route;
}

function _normalizeErrorCode(code: string | null | undefined): string | null {
	if (code === undefined || code === null) return null;
	if (typeof code !== 'string') {
		throw new AuditValidationError('错误码必须是字符串或 null');
	}
	if (!ERROR_CODE_PATTERN.test(code)) {
		throw new AuditValidationError(
			`错误码形态非法：须匹配 ${String(ERROR_CODE_PATTERN)}（E_ 前缀 + 大写下划线，≤ ${MAX_ERROR_CODE_LENGTH} 字符）`,
		);
	}
	return code;
}

function _normalizeCount(count: number | null | undefined): number | null {
	if (count === undefined || count === null) return null;
	if (typeof count !== 'number' || !Number.isInteger(count)) {
		throw new AuditValidationError('计数必须是整数或 null');
	}
	if (count < 0 || count > MAX_COUNT) {
		throw new AuditValidationError(`计数必须在 0..${MAX_COUNT} 之间`);
	}
	return count;
}
