/**
 * frontmatter 序列化与表单校验（A11 交付物 3）。
 *
 * 定位（docs/admin-架构设计.md §2.4）：shared/ 层模块，**零 I/O、零 Node API**，
 * 只被 server/ 与 web/ 单向依赖。它是 A11 的「前端 + 服务端双校验」的**同一份
 * 实现**：浏览器与服务端 import 的是同一个文件，因此两边规则不可能漂移。
 *
 * 三条不可协商的约束在本文件落点：
 *   1. **deny-by-default**（AGENTS.md 铁律 2、架构设计 §4.5）：`draft` 恒为 `true`，
 *      `publish` 恒为 `false`——除非人工勾选 `reviewed`。序列化输出**永远**显式写
 *      这两个字段（不依赖站点 schema 的缺省值），因为「缺省即公开」是铁律要防的
 *      失效方向：漏写一个字段就变成公开。
 *   2. **字段与站点 schema 完全对齐**（src/content.config.ts）：title / date / type /
 *      summary / tags / publish / draft 七字段，缺任一必填字段即校验失败。
 *      `type` 取值域 = CONTENT_TYPES = manifest.py 的 ALLOWED_TYPES（三处一致）。
 *   3. **type 只允许四值**：与 scripts/publish/manifest.py 的 ALLOWED_TYPES 一致，
 *      写错即失败，不做静默纠正（纠正会掩盖人为错误）。
 *
 * 为什么校验规则只有一份：admin 是本地单用户工具，前端校验只是「少一次无效请求」的
 * 体验优化，**真正的门是服务端**。若两边各写一份规则，任何一次只改一边都会退化成
 * 「前端放过、服务端拒绝」的混乱状态（用户看到的现象是「能提交但发不出去」）。
 * 因此规则函数放 shared/，web 与 server 都 import 它。
 */

import {
	CONTENT_TYPES,
	COLLECTION_BY_TYPE,
	ROUTE_PREFIX_BY_COLLECTION,
	type CollectionName,
	type ContentType,
	type ManifestDraft,
} from './types.ts';

// ============================================================================
// 一、字段约束常量（与站点 schema / manifest.py 对齐的唯一来源）
// ============================================================================

/** 标题最大长度。站点 schema 是 z.string() 不设上限，但无界标题会毁掉卡片排版。 */
export const TITLE_MAX_LENGTH = 120;

/** 摘要最大长度。列表页与 SEO 用途；与标题同量级。 */
export const SUMMARY_MAX_LENGTH = 300;

/** 标签数量上限。过多标签让标签云失去分组意义。 */
export const TAGS_MAX_COUNT = 8;

/** 单个标签最大长度。 */
export const TAG_MAX_LENGTH = 30;

/** 日期格式：YYYY-MM-DD（站点 schema 用 z.coerce.date()，收的就是这个形态）。 */
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * slug 允许字符：小写字母/数字/连字符，且必须以字母或数字开头结尾。
 *
 * 为什么不用宽松规则：slug 同时是落盘文件名与 URL 片段。宽松字符集会把
 * 空格、中文、斜杠带进文件名与路由——前者让路径难以处理，后者**可能**构造出
 * 越界路径。收紧到 `[a-z0-9-]` 后，路径穿越在字符集层面就不可能。
 */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

/**
 * route 的形态约束：以 `/` 开头，由若干段组成，每段只含小写字母/数字/连字符。
 *
 * 为什么按「段」而不是整串一个字符类：route 形如 `/notes/my-note`，
 * 含多个 `/`。若写成 `^\/(?:[a-z0-9-]|/)+$` 之类，`//`、`/a//b`、以 `/` 结尾
 * 都会被放过——而空段会让 URL 解析与落盘路径出现歧义。按段切分后，
 * 每段独立满足 `[a-z0-9-]`，空段自然被拒。
 */
export const ROUTE_PATTERN =
	/^\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

/** 必填字段清单（站点 schema 的必填项：tags/publish/draft 有 schema 缺省值）。 */
export const REQUIRED_FIELDS: readonly (keyof ManifestDraft)[] = [
	'title',
	'date',
	'type',
	'summary',
	'slug',
	'route',
];

// ============================================================================
// 二、字段级校验（纯函数，前端与服务端共用）
// ============================================================================

/** 单个字段的校验结果。`field` 为 null 表示表单级错误（不归属某个字段）。 */
export interface FieldError {
	/** 出错的字段名；表单级错误为 null。 */
	readonly field: keyof ManifestDraft | null;
	/** 面向人的说明文案。**绝不含用户输入的原文**（避免把敏感内容回显到屏幕上）。 */
	readonly message: string;
}

/** 校验是否通过的结论 + 全部错误（一次报全，不是报一个就停）。 */
export interface ValidationResult {
	readonly ok: boolean;
	readonly errors: readonly FieldError[];
}

function fail(field: keyof ManifestDraft | null, message: string): FieldError {
	return { field, message };
}

/** 去掉首尾空白后的有效长度（空串与纯空白都算未填）。 */
function trimmed(value: string): string {
	return value.trim();
}

/** 日期是否为真实存在的日历日（2026-02-30 这种要拒）。 */
function isRealDate(text: string): boolean {
	if (!DATE_PATTERN.test(text)) {
		return false;
	}
	const [yearText, monthText, dayText] = text.split('-');
	const year = Number(yearText);
	const month = Number(monthText);
	const day = Number(dayText);
	if (month < 1 || month > 12 || day < 1) {
		return false;
	}
	// 用 UTC 构造后用 getUTCDate 回读：溢出日期会被 Date 归一化（如 2月30日→3月2日），
	// 回读值不等即说明原日期不存在。
	const probe = new Date(Date.UTC(year, month - 1, day));
	return (
		probe.getUTCFullYear() === year &&
		probe.getUTCMonth() === month - 1 &&
		probe.getUTCDate() === day
	);
}

/** 是否未来日期（本地时区比较，允许「当天」）。 */
function isFutureDate(text: string): boolean {
	const [yearText, monthText, dayText] = text.split('-');
	const probe = Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText));
	const now = new Date();
	const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
	return probe > today;
}

/** 校验标题。 */
function validateTitle(draft: ManifestDraft): FieldError | null {
	const value = trimmed(draft.title);
	if (value.length === 0) {
		return fail('title', '标题不能为空。');
	}
	if (value.length > TITLE_MAX_LENGTH) {
		return fail('title', `标题超过 ${TITLE_MAX_LENGTH} 字符。`);
	}
	return null;
}

/** 校验日期：格式 + 真实日历日 + 不允许未来。 */
function validateDate(draft: ManifestDraft): FieldError | null {
	const value = trimmed(draft.date);
	if (value.length === 0) {
		return fail('date', '发布日期不能为空。');
	}
	if (!DATE_PATTERN.test(value)) {
		return fail('date', '日期格式必须是 YYYY-MM-DD。');
	}
	if (!isRealDate(value)) {
		return fail('date', '日期不是真实存在的日历日。');
	}
	if (isFutureDate(value)) {
		return fail('date', '发布日期不能晚于今天。');
	}
	return null;
}

/** 校验内容类型：只允许四值，与 manifest.py 的 ALLOWED_TYPES 一致。 */
function validateType(draft: ManifestDraft): FieldError | null {
	if (!(CONTENT_TYPES as readonly string[]).includes(draft.type)) {
		const allowed = CONTENT_TYPES.join(' / ');
		return fail('type', `内容类型只能是 ${allowed}。`);
	}
	return null;
}

/** 校验摘要。 */
function validateSummary(draft: ManifestDraft): FieldError | null {
	const value = trimmed(draft.summary);
	if (value.length === 0) {
		return fail('summary', '摘要不能为空。');
	}
	if (value.length > SUMMARY_MAX_LENGTH) {
		return fail('summary', `摘要超过 ${SUMMARY_MAX_LENGTH} 字符。`);
	}
	return null;
}

/**
 * 校验标签列表：数量、单项长度、去重后非空。
 *
 * `tags` 在 `ManifestDraft` 类型上是必填，但本校验器是**运行时边界**——
 * 上传路径的 `parseUploadDraft` 先 `JSON.parse` 再接 `extractEditorDraft`，
 * 后者只查六个字符串字段，**不校验 tags**。因此畸形的外部 JSON 能带着
 * 缺失/非数组的 `tags` 到达这里。此时必须返回 `fail` 而不是让
 * `draft.tags.length` 抛 TypeError——崩溃会让上传路径 500，而校验失败的
 * 取向是「拒绝该项并给出可读原因」，两者都安全，但后者可诊断。
 */
function validateTags(draft: ManifestDraft): FieldError | null {
	if (!Array.isArray(draft.tags)) {
		return fail('tags', '标签必须是数组。');
	}
	if (draft.tags.length > TAGS_MAX_COUNT) {
		return fail('tags', `标签最多 ${TAGS_MAX_COUNT} 个。`);
	}
	for (const tag of draft.tags) {
		const value = trimmed(tag);
		if (value.length === 0) {
			return fail('tags', '标签不能是空白项。');
		}
		if (value.length > TAG_MAX_LENGTH) {
			return fail('tags', `单个标签超过 ${TAG_MAX_LENGTH} 字符。`);
		}
	}
	return null;
}

/**
 * 校验 slug。
 *
 * 双重身份（§5 防护 5 的延伸）：slug 既决定落盘文件名
 * （`src/content/<collection>/<slug>.md`），也决定站点路由（`/<prefix>/<slug>/`）。
 * 字符集收紧到 `[a-z0-9-]` 后，`..`、盘符、斜杠、控制字符在**字符集层面**就无法出现。
 */
function validateSlug(draft: ManifestDraft): FieldError | null {
	const value = trimmed(draft.slug);
	if (value.length === 0) {
		return fail('slug', 'slug 不能为空。');
	}
	if (!SLUG_PATTERN.test(value)) {
		return fail('slug', 'slug 只能含小写字母、数字与连字符，且以字母或数字开头结尾。');
	}
	return null;
}

/**
 * 校验 route：必须以 / 开头，且与 type 推出的目录一致。
 *
 * 与 `validateTags` 同理，本校验器是**运行时边界**：`extractEditorDraft`
 * 只查六个字符串字段的存在性与类型，而 `route` 虽在其中，畸形 JSON 仍可能
 * 以非字符串形态穿透（如 `route: 123`）。因此 `trimmed` 之前先做类型收窄，
 * 返回 `fail` 而非让 `.trim()` 抛 TypeError。
 */
function validateRoute(draft: ManifestDraft): FieldError | null {
	if (typeof draft.route !== 'string') {
		return fail('route', '路由必须是以 / 开头的字符串。');
	}
	const value = trimmed(draft.route);
	if (value.length === 0) {
		return fail('route', '路由不能为空。');
	}
	if (!ROUTE_PATTERN.test(value)) {
		return fail('route', '路由必须以 / 开头，且只能含小写字母、数字与连字符。');
	}
	const slug = trimmed(draft.slug);
	const expected = expectedRoute(draft.type, slug);
	if (value !== expected) {
		// slug 本身非法时，expected 里含用户输入的非法字符——回显它等于把
		// 用户输入带回屏幕（脱敏取向：错误文案只说规则，不回显原文）。
		// slug 合法时才给出推导值，那种情况下它确实能帮人定位手误。
		return SLUG_PATTERN.test(slug)
			? fail('route', `路由应为 ${expected}（由内容类型与 slug 决定）。`)
			: fail('route', '路由必须与内容类型、slug 一致。');
	}
	return null;
}

/**
 * 校验 reviewed 与 publish 的一致性（deny-by-default 的表单侧落点）。
 *
 * 规则：`publish: true` 只在 `reviewed: true` 时合法。反过来 `reviewed: false`
 * 时允许 `publish: true` 但会**被强制改写成 false**（见 normalizeDraft）——
 * 这里报错是为了让人明确知道「你想发布但没勾审核」。
 */
function validateReviewGate(draft: ManifestDraft): FieldError | null {
	if (draft.publish && !draft.reviewed) {
		return fail('reviewed', '勾选 reviewed（已人工审核）后才能允许公开；未审核条目默认私有。');
	}
	return null;
}

/**
 * 由内容类型与 slug 推出站点路由。
 *
 * 与 ManifestDraft.route 的注释同一语义：route 必须等于
 * `ROUTE_PREFIX_BY_COLLECTION[collection] + '/' + slug`。
 */
export function expectedRoute(type: ContentType, slug: string): string {
	const collection: CollectionName = COLLECTION_BY_TYPE[type];
	return `${ROUTE_PREFIX_BY_COLLECTION[collection]}/${slug}`;
}

// ============================================================================
// 三、草稿归一化（提交前的最后一道门）
// ============================================================================

/**
 * 把草稿收敛为「可安全序列化」的形态。
 *
 * 做三件事，每一件都是**单向收紧**（宁可漏发，不可误发）：
 *   1. 去首尾空白；标签去空白、去重、保序；
 *   2. `draft` 恒置 `true`、`publish` 恒置 `false`——除非 `reviewed` 为真。
 *      **这是 deny-by-default 在序列化层的最终落点**：即便调用方漏设、误设，
 *      未审核条目也不可能带着 `publish: true` 落盘。
 *   3. route 按 type + slug **重算**，不信任传入值（传入值可能是过期快照的残留）。
 *
 * 注意本函数**不做校验**：它负责「能过校验的东西怎样安全落地」，
 * 「能不能过」由 validateDraft 判定。两者分离，调用顺序固定为
 * 先 validate（不 ok 就拒）后 normalize。
 */
export function normalizeDraft(draft: ManifestDraft): ManifestDraft {
	const slug = trimmed(draft.slug);
	const reviewed = draft.reviewed === true;
	return {
		title: trimmed(draft.title),
		date: trimmed(draft.date),
		type: draft.type,
		summary: trimmed(draft.summary),
		tags: dedupeTags(draft.tags),
		// deny-by-default：只有人工审核过才允许公开与解除草稿态。
		publish: reviewed ? draft.publish === true : false,
		draft: reviewed ? draft.draft !== false : true,
		reviewed,
		slug,
		route: expectedRoute(draft.type, slug),
		// source 只做去空白；**缺失保持缺失**（不填默认值）——发布阶段的
		// preflight 会在 source 为空时退回 storedName 走 deny-by-default（决策 2）。
		source: trimmed(draft.source ?? ''),
	};
}

/** 标签去空白、去重、保序（首个出现的顺序）。 */
function dedupeTags(tags: readonly string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of tags) {
		const value = trimmed(raw);
		if (value.length === 0 || seen.has(value)) {
			continue;
		}
		seen.add(value);
		out.push(value);
	}
	return out;
}

/**
 * 全量校验一份草稿。一次报全部错误（不报一个就停），让表单一次性标完所有字段。
 *
 * 校验顺序即优先级：字段级规则先跑，reviewed/publish 的一致性最后判——
 * 因为前者决定「这份草稿有没有资格被考虑」，后者决定「有没有资格公开」。
 */
export function validateDraft(draft: ManifestDraft): ValidationResult {
	const errors: FieldError[] = [];
	const checks: readonly (() => FieldError | null)[] = [
		() => validateTitle(draft),
		() => validateDate(draft),
		() => validateType(draft),
		() => validateSummary(draft),
		() => validateTags(draft),
		() => validateSlug(draft),
		() => validateRoute(draft),
		() => validateReviewGate(draft),
	];
	for (const check of checks) {
		const error = check();
		if (error !== null) {
			errors.push(error);
		}
	}
	return { ok: errors.length === 0, errors };
}

// ============================================================================
// 四、序列化（ManifestDraft → Markdown 文本）
// ============================================================================

/**
 * YAML 双引号字符串的转义。
 *
 * 只处理双引号字符串里必须转的三个字符：反斜杠、双引号、换行。
 * 其它控制字符直接拒（在 validate 前的 sanitize 里已过滤，见 escapeYamlString）。
 */
function escapeYamlString(value: string): string {
	return value
		.replace(/\\/g, '\\\\')
		.replace(/"/g, '\\"')
		.replace(/\r/g, '\\r')
		.replace(/\n/g, '\\n')
		.replace(/\t/g, '\\t');
}

/**
 * 把 frontmatter 的一个字段序列化为 YAML 行。
 *
 * 用**双引号**而不是裸标量：标题/摘要常含 `:`、`#`、`-` 等 YAML 元字符，
 * 裸写会让下一次解析得到不同的值（或直接解析失败）。双引号 + 转义是确定的。
 * 布尔与数字按 YAML 原生命名写（true/false 不加引号，加了反而是字符串）。
 */
function yamlLine(key: string, value: string | boolean): string {
	if (typeof value === 'boolean') {
		return `${key}: ${value ? 'true' : 'false'}`;
	}
	return `${key}: "${escapeYamlString(value)}"`;
}

/** tags 的 YAML 行：空数组写 `[]`，非空写行内数组。 */
function tagsLine(tags: readonly string[]): string {
	if (tags.length === 0) {
		return 'tags: []';
	}
	const items = tags.map((tag) => `"${escapeYamlString(tag)}"`).join(', ');
	return `tags: [${items}]`;
}

/**
 * frontmatter 块的**字段行清单**（不含首尾 `---`）。
 *
 * 抽成函数是为了让 serializeMarkdown 与 serializeFrontmatterOnly 共用同一份
 * 字段定义——两处若各写一遍，「预览看到的头」与「落盘的头」就可能不一致，
 * 而那正是 A11 要消除的偏差来源。
 *
 * `date` **不加引号**：YAML 原生日期类型，站点 schema 用 z.coerce.date() 收。
 * 加引号会变成字符串（仍能 coerce，但产物里混着两种写法，可读性差）。
 * 其余字符串字段一律双引号（见 yamlLine 的说明）。
 */
function frontmatterLines(draft: ManifestDraft): string[] {
	return [
		yamlLine('title', draft.title),
		`date: ${draft.date}`,
		yamlLine('type', draft.type),
		yamlLine('summary', draft.summary),
		tagsLine(draft.tags),
		yamlLine('publish', draft.publish),
		yamlLine('draft', draft.draft),
	];
}

/**
 * 序列化一份**已校验**的草稿为完整 Markdown 文本。
 *
 * 输出形如：
 * ```md
 * ---
 * title: "…"
 * date: 2026-10-13
 * type: note
 * summary: "…"
 * tags: ["a", "b"]
 * publish: false
 * draft: true
 * ---
 *
 * 正文…
 * ```
 *
 * 铁律落点：
 *   - `publish` / `draft` **恒显式写出**，不依赖站点 schema 的缺省值。
 *     站点 schema 的缺省是 publish=true / draft=false（「缺省即公开」），
 *     而 admin 的取向相反——显式写 false/true 才是 deny-by-default。
 *   - **不含 reviewed / slug / route**：这三个是 admin 侧的工作字段，不属于
 *     站点 schema。写进去会让 Astro 的 schema 校验失败（严格对象），
 *     也把管理态元数据泄进公开产物。
 *
 * @param draft 已通过 validateDraft 的草稿（本函数会再 normalize 一次兜底）
 * @param body   Markdown 正文；为空时输出一个空行占位，保证 frontmatter 后有分隔
 */
export function serializeMarkdown(draft: ManifestDraft, body: string): string {
	const safe = normalizeDraft(draft);
	// frontmatter 后必须有一个空行：Markdown 规范要求 `---` 结束符与正文之间
	// 空一行，否则某些解析器会把首行正文并进 frontmatter。
	const head = ['---', ...frontmatterLines(safe), '---', ''].join('\n');
	const trimmedBody = body.replace(/^\s+/, '').replace(/\s+$/, '');
	return trimmedBody.length === 0 ? `${head}\n` : `${head}${trimmedBody}\n`;
}

/**
 * 只取 frontmatter 块（不含正文），供预览面板展示「将要写入文件的头」。
 *
 * 与 serializeMarkdown 共用同一实现，避免两处序列化逻辑漂移——
 * 预览看到的头与落盘的头必然一致。
 */
export function serializeFrontmatterOnly(draft: ManifestDraft): string {
	const safe = normalizeDraft(draft);
	return ['---', ...frontmatterLines(safe), '---'].join('\n');
}
