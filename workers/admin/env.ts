/**
 * Workers 运行期环境类型（M1a）。
 *
 * 定位：Cloudflare Worker 的 `fetch(request, env, ctx)` 第二参 `env` 的形状。
 * 这里用**结构化最小接口**声明本 admin 只用到的三个绑定，而不是引入
 * `@cloudflare/workers-types`——硬约束「零新增除 wrangler 外依赖」，且这些接口
 * 与 CF 运行时的真实绑定结构一致，真实 KV/D1/Assets 满足它们，测试里的
 * getPlatformProxy 产物也满足它们。
 *
 * 设计依据：docs/后端重构-D1架构-v2.md §2（KV 会话/CSRF/限流、D1 队列/审计）、§6.2。
 */

/** KV 命名空间（会话/CSRF/限流计数/鉴权锁定的无状态载体，§6.2）。 */
export interface KVNamespace {
	/** 取文本；不存在返回 null。`type: 'json'` 时自动解析。 */
	get(key: string, options?: { type?: 'text' }): Promise<string | null>;
	get(key: string, options: { type: 'json' }): Promise<unknown | null>;
	/** 写入；`expirationTtl` 秒级过期（限流窗口/CSRF TTL 用它自动清理）。 */
	put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
	delete(key: string): Promise<void>;
}

/** D1 一次查询的结果。 */
export interface D1Result<T = unknown> {
	readonly results: T[];
	readonly success: boolean;
	readonly meta: unknown;
}

/** D1 预编译语句（链式 bind）。 */
export interface D1PreparedStatement {
	bind(...values: unknown[]): D1PreparedStatement;
	first<T = unknown>(column?: string): Promise<T | null>;
	all<T = unknown>(): Promise<D1Result<T>>;
	run(): Promise<D1Result>;
}

/** D1 数据库（队列/审计/已发布文章的唯一真相源，§4）。 */
export interface D1Database {
	prepare(query: string): D1PreparedStatement;
	/** 单事务执行多条语句（队列迁移 + 审计行的原子落点）。 */
	batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

/** Workers Assets 绑定（admin SPA 静态托管，交付物 1）。 */
export interface AssetsFetcher {
	fetch(request: Request): Promise<Response>;
}

/** Workers 请求上下文（最小接口；不引 @cloudflare/workers-types，零新增依赖）。 */
export interface ExecutionContext {
	waitUntil(promise: Promise<unknown>): void;
	passThroughOnException(): void;
}

/**
 * service binding 的最小形态（M1b）：进程内 fetch，不过公网、不过 DNS/TLS。
 * 真实 CF 的 Fetcher 与 getPlatformProxy 的产物都满足它（同 env.ts 的
 * KVNamespace/D1Database 声明策略：结构化最小接口，不引 workers-types）。
 */
export interface Fetcher {
	fetch(
		input: string,
		init?: { method?: string; body?: string; headers?: Record<string, string> },
	): Promise<Response>;
}

/** Worker 运行期环境。 */
export interface Env {
	/** KV：会话/CSRF/限流/鉴权锁定。 */
	readonly SESSIONS: KVNamespace;
	/** D1：队列/审计/已发布内容。 */
	readonly DB: D1Database;
	/**
	 * 防线 Python Worker 的 service binding（M1b）。
	 *
	 * 三层防线（policy/scanner/convert）与 EXIF 剥离的唯一 Workers 落点：
	 * workers/defense 经 Pyodide 同进程 import scripts/publish/ 源码。
	 * 绑定名 DEFENSE 见 workers/admin/wrangler.toml 的 [[services]]。
	 */
	readonly DEFENSE: Fetcher;
	/** 静态资产（admin SPA）。 */
	readonly ASSETS: AssetsFetcher;
	/**
	 * 访问令牌（§6.3 自持令牌）。
	 *
	 * 生产由 `wrangler secret put ADMIN_TOKEN` 注入，**不进源码、不进日志**；
	 * 缺省时本进程用随机令牌（仅本地 `wrangler dev` 冒烟用，横幅打印一次）。
	 */
	readonly ADMIN_TOKEN?: string;
	/**
	 * 同源白名单（origin 强校验），逗号分隔；缺省走 security.ts 的默认集合
	 * （站长域名 + localhost 开发用）。可配置（交付物 2）。
	 */
	readonly ADMIN_ALLOWED_ORIGINS?: string;
	/**
	 * 知识库根目录（vault 导入源）。**Workers 无文件系统**，该值在 M1a 仅用于
	 * 「是否配置」判定（未配置 → vault 路由 501）；真实读取由 M1b 防线桥接。
	 */
	readonly ADMIN_VAULT_ROOT?: string;
	/**
	 * 注入时钟（毫秒时间戳）——**仅供测试**驱动 KV 锁定期/限流窗口，不用 sleep。
	 * 生产缺省走 Date.now()。
	 */
	readonly ADMIN_NOW_MS?: number;
}

/** 取当前毫秒时间戳；测试可经 env.ADMIN_NOW_MS 注入固定/可控时钟。 */
export function nowMs(env: Env): number {
	return typeof env.ADMIN_NOW_MS === 'number' ? env.ADMIN_NOW_MS : Date.now();
}
