/**
 * Workers 侧审计日志（M1a）——data/audit/*.jsonl → D1 `audit` 表，**字段白名单不变**。
 *
 * 来源：tools/admin/server/audit.ts。脱敏实现方式原样保留：事件结构封闭（六字段、
 * **无任何自由文本字段**）、record() 只接受白名单键（未声明键抛错而非静默丢）、
 * 路由按形态校验。AUDIT_OPERATIONS 已有的 vault.* 保留（§3.2 表）。
 *
 * 与 Node 版的唯一差别是**出口**：从「appendFileSync 单行 JSONL」换成「INSERT 一行
 * 到 D1 audit 表」。判定（哪些操作/结果/形态合法）逐字不变。
 */

/** 审计操作类型（audit.ts 原值，含 B2 的 vault.*）。 */
export const AUDIT_OPERATIONS = [
	'login',
	'upload',
	'validate',
	'scan',
	'publish',
	'rollback',
	'vault.candidates',
	'vault.import',
	// M1b 内容管理。注意：Node 侧（tools/admin/server/audit.ts）持同一份
	// 列表——它 import node:fs 故不能被本文件引用，两侧改动必须同步
	// （audit.test.ts 与 workers.test.ts 各断言一半，防漂移）。
	'content.read',
	'content.update',
	'content.delete',
] as const;

export type AuditOperation = (typeof AUDIT_OPERATIONS)[number];

/** 操作结果：success / failure / denied（denied = 防线在工作，failure = 系统报错）。 */
export const AUDIT_OUTCOMES = ['success', 'failure', 'denied'] as const;

export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/** 条目路由最大长度。 */
export const MAX_ROUTE_LENGTH = 200;

/** 控制字符（含 NUL、DEL 与换行）——路由里出现即拒（防把正文当路由/换行伪造）。 */
const CONTROL_CHAR_CODES = [0, 9, 10, 11, 12, 13, 27, 31, 127];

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

/** 错误码形态：E_ 前缀 + 大写下划线。 */
const ERROR_CODE_PATTERN = /^E_[A-Z0-9_]{1,31}$/;

/** 计数上限。 */
export const MAX_COUNT = 1_000_000;

/** 一条审计事件（字段封闭，无自由文本）。 */
export interface AuditEvent {
	seq: number;
	ts: string;
	operation: AuditOperation;
	outcome: AuditOutcome;
	route: string | null;
	errorCode: string | null;
	count: number | null;
}

/** record() 入参：除序号与时间戳外与 AuditEvent 相同。 */
export type AuditInput = Omit<AuditEvent, 'seq' | 'ts'>;

/** 本模块绝不记录的字段名（测试断言 JSON/行里不出现它们）。 */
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

/** record() 接受的入参键白名单。 */
const ALLOWED_INPUT_KEYS: readonly string[] = [
	'operation',
	'outcome',
	'route',
	'errorCode',
	'count',
];

/** 审计入参非法。 */
export class AuditValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'AuditValidationError';
	}
}

/** 审计日志（D1 载体）。 */
export class AuditLog {
	private readonly db: import('./env.ts').D1Database;
	private readonly now: () => Date;

	constructor(db: import('./env.ts').D1Database, now: () => Date = () => new Date()) {
		this.db = db;
		this.now = now;
	}

	/**
	 * 记录一次操作，返回写入的事件（含序号与时间戳）。
	 *
	 * 先完成全部校验再写行：被拒绝的事件不得占用 seq（否则「缺行检测」失去意义）。
	 * @throws AuditValidationError 操作/结果不在枚举、白名单外键、形态不符、计数越界。
	 */
	async record(input: AuditInput): Promise<AuditEvent> {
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
		const route = _normalizeRoute(input.route);
		const errorCode = _normalizeErrorCode(input.errorCode);
		const count = _normalizeCount(input.count);
		const ts = this.now().toISOString();

		const result = await this.db
			.prepare(
				'INSERT INTO audit (ts, operation, outcome, route, error_code, count) VALUES (?, ?, ?, ?, ?, ?)',
			)
			.bind(ts, operation, outcome, route, errorCode, count)
			.run();
		const seq = Number((result.meta as { last_row_id?: number } | undefined)?.last_row_id ?? 0);
		return { seq, ts, operation, outcome, route, errorCode, count };
	}

	/** 最近 n 条事件（倒序返回）。 */
	async recent(n = 20): Promise<AuditEvent[]> {
		const size = Math.max(0, Math.floor(n));
		const result = await this.db
			.prepare(
				'SELECT seq, ts, operation, outcome, route, error_code AS errorCode, count FROM audit ORDER BY seq DESC LIMIT ?',
			)
			.bind(size)
			.all<AuditEvent>();
		return result.results ?? [];
	}

	/** 当前序号（即已记录条数）。 */
	async size(): Promise<number> {
		const row = await this.db.prepare('SELECT COUNT(*) AS n FROM audit').first<{ n: number }>();
		return row?.n ?? 0;
	}
}

function _assertAllowedKeys(input: AuditInput): void {
	for (const key of Object.keys(input)) {
		if (!ALLOWED_INPUT_KEYS.includes(key)) {
			throw new AuditValidationError(
				`审计事件不接受字段 ${key}（只接受 ${ALLOWED_INPUT_KEYS.join(' / ')}）。` +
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
