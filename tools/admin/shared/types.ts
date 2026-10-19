/**
 * admin 端共享领域类型（shared 层）——前后端契约的唯一类型来源。
 *
 * 定位（docs/admin-架构设计.md §2.3、§2.4）：
 *   shared/ 是最底层，**类型优先、零 I/O**，只被 server/ 与 web/ 单向依赖；
 *   自身不得 import server/、web/、src/ 任何模块——否则形成环或跨层泄露。
 *   本文件除类型外只含纯常量与纯谓词，不触碰 Node 或浏览器 API，
 *   因此 server 与 web 都能安全 import。
 *
 * 与站点模型、Python 侧清单是**镜像同步**关系（§2.4 禁止跨层 import 的代价，
 * 同步义务在此声明）：
 *   - `ContentType` / `COLLECTION_BY_TYPE` ↔ src/lib/content-types.ts、src/content.config.ts
 *   - `ContentType` 的取值域 ↔ scripts/publish/manifest.py 的 ALLOWED_TYPES
 *   - `ScanFinding` ↔ scripts/publish/scanner.py 的 Finding（脱敏在 Python 侧完成）
 *   改动上述任一处，必须三处一起改。
 *
 * 设计依据：docs/admin-架构设计.md §3 状态机、§4 核心功能、§8 错误码表。
 * 脱敏铁律：本文件所有「面向人」的字符串字段（ApiError.message / ScanFinding.context）
 * 只承载脱敏文本，绝不承载敏感原文、token、文件内容或命中片段（§4.3、§4.5、§5-7）。
 */

// ============================================================================
// 一、上传队列状态机（§3）
// ============================================================================

/**
 * 主干六态：pending → validating → scanning → converting → ready → published。
 * UI 的分段进度条按此顺序渲染（A10）；`failed` 不占主干一格，单独渲染失败段。
 */
export const MAINLINE_STAGES = [
	'pending',
	'validating',
	'scanning',
	'converting',
	'ready',
	'published',
] as const;

/**
 * 队列项状态（全量 7 个成员）。
 *
 * 命名澄清：设计文档 §3 所称「六态」指上面的**主干六态**；`failed` 是横切终态
 * （任一步可转 failed，见 §3.2），不算主干一格，故全量 7 个成员。
 * `UploadTask.stage` 必须能表达 `failed`，因此枚举取全量 7 个。
 */
export type Stage = (typeof MAINLINE_STAGES)[number] | 'failed';

/** 全部状态（7 个）。用于穷举「有序对全集」，供 A07 表驱动测试计算非法迁移补集。 */
export const ALL_STAGES: readonly Stage[] = [...MAINLINE_STAGES, 'failed'];

/** 终态：published（成功）与 failed（失败）。二者都没有「继续前进」的合法迁移。 */
export const TERMINAL_STAGES: readonly Stage[] = ['published', 'failed'];

/**
 * 全部合法迁移（§3.2，共 11 条）。键为源状态，值为可达目标状态列表。
 *
 * 这是状态机的**唯一权威表**：A07 的 queue.ts 必须 import 本表实现迁移校验，
 * 不得另写一份；A10 的按钮置灰规则也从本表推导。实现若与设计文档冲突，
 * 按 admin-架构设计.md 的约定先改文档再改代码。
 */
export const LEGAL_TRANSITIONS: Readonly<Record<Stage, readonly Stage[]>> = {
	pending: ['validating', 'failed'],
	validating: ['scanning', 'failed'],
	scanning: ['converting', 'failed'],
	converting: ['ready', 'failed'],
	ready: ['published', 'failed'],
	published: [],
	failed: ['pending'],
};

/**
 * 判断一次状态迁移是否合法（§3.2 / §3.3）。
 * 自环、跳步、逆流、终态越界全部落在这里返回 false，由调用方显式拒绝（E_STATE）。
 */
export function isLegalTransition(from: Stage, to: Stage): boolean {
	return LEGAL_TRANSITIONS[from].includes(to);
}

/** 是否终态。终态项不接受取消，也不接受除重试外的任何迁移。 */
export function isTerminalStage(stage: Stage): boolean {
	return TERMINAL_STAGES.includes(stage);
}

/**
 * 可取消的状态（§3.4）：pending / validating / scanning / converting，即 `ready` 之前。
 * `ready` 之后内容已就绪，撤回走 A12 的独立通道，不是队列操作。
 */
export const CANCELABLE_STAGES: readonly Stage[] = [
	'pending',
	'validating',
	'scanning',
	'converting',
];

/** 可重试的状态（§3.4）：仅 `failed`，重试效果是重置为 `pending`。 */
export const RETRYABLE_STAGES: readonly Stage[] = ['failed'];

/** 可发布的状态：仅 `ready`（`ready → published` 是落盘的唯一入口）。 */
export const PUBLISHABLE_STAGES: readonly Stage[] = ['ready'];

/** 取消操作在当前状态是否被允许（A10 按钮置灰用）。 */
export function canCancel(stage: Stage): boolean {
	return CANCELABLE_STAGES.includes(stage);
}

/** 重试操作在当前状态是否被允许（A10 按钮置灰用）。 */
export function canRetry(stage: Stage): boolean {
	return RETRYABLE_STAGES.includes(stage);
}

/** 发布操作在当前状态是否被允许（A10 按钮置灰用）：仅 ready。 */
export function canPublish(stage: Stage): boolean {
	return PUBLISHABLE_STAGES.includes(stage);
}

// ============================================================================
// 二、错误码（§8 错误码表；设计文档为权威来源，本枚举从其对齐）
// ============================================================================

/**
 * 错误码枚举，共 11 个。
 * 前 8 个是四类核心功能域（认证/安全/校验/策略/流水线）的基础码（§4.5），
 * 后 3 个是队列/落盘域的补充码：`E_QUEUE_FULL`（有界，§3.5）、
 * `E_STATE`（非法迁移，§3.3）、`E_CONFLICT`（落盘目标已存在且内容不同，A15）。
 */
export const ERROR_CODES = [
	'E_AUTH',
	'E_CSRF',
	'E_TYPE',
	'E_SIZE',
	'E_MAGIC',
	'E_POLICY',
	'E_SCAN',
	'E_CONVERT',
	'E_QUEUE_FULL',
	'E_STATE',
	'E_CONFLICT',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * 错误分类。比错误码粗一级，用于前端分组展示与审计聚合（§4.5）。
 * 分类与错误码一一对应，见 ERROR_CATEGORY_BY_CODE。
 */
export type ErrorCategory =
	'auth' | 'security' | 'validation' | 'policy' | 'pipeline' | 'queue' | 'state' | 'conflict';

/** 错误码 → 分类（§4.5、§8）。 */
export const ERROR_CATEGORY_BY_CODE: Readonly<Record<ErrorCode, ErrorCategory>> = {
	E_AUTH: 'auth',
	E_CSRF: 'security',
	E_TYPE: 'validation',
	E_SIZE: 'validation',
	E_MAGIC: 'validation',
	E_POLICY: 'policy',
	E_SCAN: 'pipeline',
	E_CONVERT: 'pipeline',
	E_QUEUE_FULL: 'queue',
	E_STATE: 'state',
	E_CONFLICT: 'conflict',
};

/** 错误码 → HTTP 状态码（§8 错误码表最后一列）。 */
export const HTTP_STATUS_BY_CODE: Readonly<Record<ErrorCode, number>> = {
	E_AUTH: 401,
	E_CSRF: 403,
	E_TYPE: 400,
	E_SIZE: 413,
	E_MAGIC: 400,
	E_POLICY: 403,
	E_SCAN: 422,
	E_CONVERT: 422,
	E_QUEUE_FULL: 429,
	E_STATE: 409,
	E_CONFLICT: 409,
};

/**
 * 服务端错误响应体（§4.5「服务端 ApiError{ code, category, message }」）。
 *
 * `message` 脱敏铁律：必须是脱敏文本，**绝不包含**敏感原文、token、文件内容、
 * 命中片段或本地绝对路径。前端（A10）只显示 `code` + `category`，
 * `message` 仅供人眼排查，不得进入任何持久化日志之外的位置。
 */
export interface ApiError {
	/** 稳定错误码，前端据此分类展示。 */
	readonly code: ErrorCode;
	/** 错误分类，用于分组与审计聚合。 */
	readonly category: ErrorCategory;
	/** 脱敏后的人类可读说明；绝不包含敏感原文。 */
	readonly message: string;
}

/** 运行时判别：未知结构的错误响应是否是合规的 ApiError。 */
export function isApiError(value: unknown): value is ApiError {
	if (typeof value !== 'object' || value === null) {
		return false;
	}
	const candidate = value as Partial<ApiError>;
	return (
		typeof candidate.code === 'string' &&
		(ERROR_CODES as readonly string[]).includes(candidate.code) &&
		typeof candidate.category === 'string' &&
		typeof candidate.message === 'string'
	);
}

// ============================================================================
// 三、进度反馈（§4.3）
// ============================================================================

/**
 * 进度事件契约（§4.3）。
 *
 * - `id`：队列项 id，与 `UploadTask.id` 对应。
 * - `stage`：当前所处阶段（全量 7 个 Stage 之一）。
 * - `percent`：**整条流水线的总体百分比**，0–100 的整数，单调不减；
 *   分段边界由前端按 `MAINLINE_STAGES` 推导（A10），服务端只给总体值，
 *   避免两端各算一份造成跳变。
 * - `message`：**必须是脱敏文本，绝不含敏感原文**。扫描命中只出「规则 id + 行号 + 计数」
 *   （见 `ScanFinding`），校验失败只出错误码 + 分类，不得回显文件内容或本地路径。
 */
export interface ProgressEvent {
	readonly id: string;
	readonly stage: Stage;
	readonly percent: number;
	readonly message: string;
}

// ============================================================================
// 四、上传任务与队列（§3.5、§4.2）
// ============================================================================

/**
 * 一次敏感扫描的命中摘要（脱敏）。
 * 镜像 scripts/publish/scanner.py 的 Finding：`context` 在 Python 侧已完成脱敏
 * （命中片段替换为 [已屏蔽]、按行截断、换行折叠），**前端不得再展开或拼接它**。
 */
export interface ScanFinding {
	/** 命中的规则 id（稳定标识，可安全展示与记录）。 */
	readonly ruleId: string;
	/** 行号，从 1 开始。 */
	readonly line: number;
	/** 已脱敏的上下文；绝不含敏感原文。 */
	readonly context: string;
	/** 严重级别，继承自规则：critical / high / medium / low。 */
	readonly severity: string;
}

/**
 * 一个队列项（服务端为唯一真相源，前端只做投影——§3.5）。
 *
 * 路径安全约定（§5 防护 5）：`originalName` 只是用户提供的原名元数据，
 * **绝不用于拼接任何落盘路径**；实际文件名是 `storedName`（UUID 重命名）。
 */
export interface UploadTask {
	/** 服务端生成的 UUID v4，队列内唯一。 */
	readonly id: string;
	/** 用户提供的原名，仅作元数据展示；绝不用于拼路径。 */
	readonly originalName: string;
	/** UUID 重命名后的落盘文件名（.staging/incoming/ 下）。 */
	readonly storedName: string;
	/** 文件字节数。 */
	readonly size: number;
	/** 白名单内的扩展名，小写、不含点（见 ALLOWED_EXTENSIONS）。 */
	readonly extension: UploadExtension;
	/** 当前阶段。 */
	readonly stage: Stage;
	/** 总体进度 0–100，语义同 ProgressEvent.percent。 */
	readonly percent: number;
	/** 失败时的错误；未失败为 null。 */
	readonly error: ApiError | null;
	/** 已重试次数（failed → pending 一次即 +1）。 */
	readonly attempts: number;
	/** 脱敏后的扫描命中列表；未到 scanning 或零命中时为空数组。 */
	readonly findings: readonly ScanFinding[];
	/** A11 编辑器产出的 frontmatter 草稿；未编辑为 null。 */
	readonly manifest: ManifestDraft | null;
	/** 创建时间，ISO-8601。 */
	readonly createdAt: string;
	/** 最近一次状态变更时间，ISO-8601。 */
	readonly updatedAt: string;
}

/**
 * 队列快照（GET /api/queue 的响应体，§4.2）。
 * 前端拿到的就是这份投影，不得在本地另维护一份队列状态。
 */
export interface QueueState {
	/** 全部队列项（含 failed 与 published），顺序即入队顺序。 */
	readonly items: readonly UploadTask[];
	/** 并发上限，默认 2，可配（§3.5）。 */
	readonly concurrency: number;
	/** 队列总量上限 20，超限拒绝入队（E_QUEUE_FULL，§3.5）。 */
	readonly capacity: number;
	/** 单次请求文件数上限 5（A05 请求级限制，§3.5）。 */
	readonly maxFilesPerRequest: number;
	/** 正在处理中的项数（stage 处于 validating/scanning/converting）。 */
	readonly inFlight: number;
	/** 快照生成时间，ISO-8601。 */
	readonly updatedAt: string;
}

/**
 * frontmatter 草稿（A11 编辑器的工作对象，也是 published 落盘时的 frontmatter 来源）。
 *
 * 与 ManifestDraft 的区别：这是**可变**的编辑态对象（表单双向绑定），
 * 而 UploadTask / QueueState / ProgressEvent / ApiError 是不可变的线上契约类型。
 *
 * 默认值取向（deny-by-default，铁律 2）：新建草稿取**最严**组合——
 * `draft: true` 且 `publish: false`，只有人工勾选 `reviewed` 才允许进入发布清单。
 * 站点 schema（src/content.config.ts）的字段默认值是 publish 缺省 true、
 * draft 缺省 false，只在**不写该字段**时生效；admin 显式写 false/true 更严，
 * 二者不冲突，也不构成对 schema 的修改。
 */
export interface ManifestDraft {
	/** 标题，对应 frontmatter 的 title（站点 schema 必填）。 */
	title: string;
	/** 发布日期，YYYY-MM-DD；站点 schema 用 z.coerce.date() 收束为 Date。 */
	date: string;
	/** 内容类型，取值与 manifest.py 的 ALLOWED_TYPES 一致。 */
	type: ContentType;
	/** 摘要，对应 frontmatter 的 summary（站点 schema 必填）。 */
	summary: string;
	/** 标签列表，对应 frontmatter 的 tags（站点 schema 缺省 []）。 */
	tags: string[];
	/** 是否允许公开渲染；默认 false，仅 reviewed 后才允许置 true。 */
	publish: boolean;
	/** 是否草稿；默认 true，草稿不进公开集合。 */
	draft: boolean;
	/** 是否已人工审核；只有 true 才允许进入发布清单（铁律 2）。 */
	reviewed: boolean;
	/** 条目 slug，同时决定落盘文件名与图片目录名。 */
	slug: string;
	/** 站点目标路由，必须以 / 开头；须与 ROUTE_PREFIX_BY_COLLECTION[collection] + '/' + slug 一致。 */
	route: string;
	/**
	 * 主库相对来源路径（如 `10_Skill/合成学习笔记.md`），发布时供 policy.decide 判定。
	 *
	 * **可选，且缺省即拒绝**：`publish()` 的 preflight 在 `source` 缺失时**不猜、不兜底**，
	 * 退回 `storedName` → 未知来源 → 被 policy 的 deny-by-default 拦下（`E_POLICY`）。
	 * 这是安全的失效方向（漏发可恢复，误发不可撤回），**不得加任何默认值推断**。
	 *
	 * 该字段是 admin 侧工作字段，与 reviewed/slug/route 同类——**不写进 front matter**
	 * （序列化输出只含站点 schema 七字段，见 frontmatter.ts）。
	 */
	source?: string;
}

// ============================================================================
// 五、内容类型与目录映射（镜像 src/lib/content-types.ts，§2.4 禁止 import 故复制）
// ============================================================================

/**
 * 内容类型取值（note / case / life / resume）。
 * 与 scripts/publish/manifest.py 的 ALLOWED_TYPES、src/lib/content-types.ts 的
 * CONTENT_TYPES 三处一致；改这里必须同步改那两处。
 */
export const CONTENT_TYPES = ['note', 'case', 'life', 'resume'] as const;

export type ContentType = (typeof CONTENT_TYPES)[number];

/** content collection 目录名，与 src/content/<name>/ 一一对应。 */
export const COLLECTION_NAMES = ['notes', 'work', 'life', 'resume'] as const;

export type CollectionName = (typeof COLLECTION_NAMES)[number];

/**
 * 内容类型 → collection 目录。
 *
 * 注意这里**不是恒等映射**：`case` 落在 `work/` 目录（站点把「工作项目案例」
 * 归到 work 集合），其余三个同名。这个映射是 A11 生成落盘路径、
 * A12 撤回时定位文件的依据，写错就会把内容写到错误的集合里。
 */
export const COLLECTION_BY_TYPE: Readonly<Record<ContentType, CollectionName>> = {
	note: 'notes',
	case: 'work',
	life: 'life',
	resume: 'resume',
};

/** collection → 路由前缀，与 src/pages/ 的实际路由一一对应（T04 交付）。 */
export const ROUTE_PREFIX_BY_COLLECTION: Readonly<Record<CollectionName, string>> = {
	notes: '/notes',
	work: '/work',
	life: '/life',
	resume: '/resume',
};

// ============================================================================
// 六、上传限制（§3.5 有界、§4.4 四道闸、§5 防护 3）
// ============================================================================

/** 扩展名白名单（§4.4 闸一）：仅 png / jpg / webp / pdf / md，其余拒（E_TYPE）。 */
export const ALLOWED_EXTENSIONS = ['png', 'jpg', 'webp', 'pdf', 'md'] as const;

export type UploadExtension = (typeof ALLOWED_EXTENSIONS)[number];

/** 队列总量上限；超限拒绝入队（E_QUEUE_FULL，§3.5）。 */
export const MAX_QUEUE_SIZE = 20;

/** 默认并发数，可配（§3.5）。 */
export const DEFAULT_CONCURRENCY = 2;

/** 单次请求文件数上限（A05 请求级限制，§3.5）。 */
export const MAX_FILES_PER_REQUEST = 5;

/** 请求体大小上限 32MB；超限拒绝而不是写一半（§5 防护 3）。 */
export const MAX_REQUEST_BODY_BYTES = 32 * 1024 * 1024;

const KIB = 1024;
const MIB = 1024 * 1024;

/**
 * 分段大小上限（§4.4 闸三）：图 ≤2MB、PDF ≤10MB、MD ≤512KB。
 * A08 的 validate.ts 必须以本表为阈值来源，不得另写一份数字。
 */
export const MAX_SIZE_BYTES_BY_EXTENSION: Readonly<Record<UploadExtension, number>> = {
	png: 2 * MIB,
	jpg: 2 * MIB,
	webp: 2 * MIB,
	pdf: 10 * MIB,
	md: 512 * KIB,
};

/** 新建一份最严默认值的 frontmatter 草稿（deny-by-default，见 ManifestDraft 注释）。 */
export function createEmptyManifestDraft(): ManifestDraft {
	return {
		title: '',
		date: '',
		type: 'note',
		summary: '',
		tags: [],
		publish: false,
		draft: true,
		reviewed: false,
		slug: '',
		route: '',
		source: '',
	};
}

// ============================================================================
// 七、知识库候选（B2：vault → admin 的导入源）
// ============================================================================

/**
 * 一个知识库公开候选（`GET /api/vault/candidates` 的一行）。
 *
 * **只含元数据，绝不含正文**——这不是「省略了些字段」，而是契约保证：
 * 列表阶段不读 vault 正文（私有内容连内存都不进），因此本类型**没有**
 * body / summary / text / markdown 之类的字段，服务端也无法通过「多返一个字段」
 * 把正文送到前端（前端只认这四个键，见 web/src/VaultView.ts 的投影函数）。
 *
 * 标题取 front matter 的 `title` 元数据或文件名主干；正文 H1 → title 的归一
 * 发生在**入队时**（彼时该篇已再次通过放行判定），与 B1 的 promote.py 同一套映射。
 *
 * 镜像关系：`source` 能否成为候选由 scripts/publish/policy.py 的目录默认值表
 * 决定（唯一真相源，`DEFAULT_PUBLIC_PREFIXES`）；本类型不复制那张表。
 */
export interface VaultCandidate {
	/** 知识库相对路径（POSIX 分隔），如 `10_Skill/示例笔记.md`；放行判定的依据。 */
	readonly source: string;
	/** 候选标题（元数据）：front matter `title` 或文件名主干。 */
	readonly title: string;
	/** 发布日期 `YYYY-MM-DD`（来自 front matter `created` 的日期部分）；取不到为空串。 */
	readonly date: string;
	/** 放行判定的可读原因（来自 policy.decide，不含正文）。 */
	readonly reason: string;
}

/** `POST /api/vault/import` 的一个入队请求（勾选一行 + 填 slug）。 */
export interface VaultImportRequest {
	/** 候选的知识库相对路径；服务端会**再判一次**放行，不信任前端传来的列表。 */
	readonly source: string;
	/** 条目 slug：同时决定落盘文件名与路由末段，规则见 frontmatter.ts 的 SLUG_PATTERN。 */
	readonly slug: string;
	/** 内容类型；缺省 `note`（两个公开候选目录都是学习记录 → notes 集合）。 */
	readonly type?: ContentType;
}

/** 一个被拒的入队请求。`error` 是脱敏 ApiError，绝不含正文。 */
export interface VaultImportRejection {
	readonly source: string;
	readonly error: ApiError;
}
