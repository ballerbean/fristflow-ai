/**
 * 编辑器保存的服务端校验（A11 硬约束「前端 + 服务端双校验」的服务端一半）。
 *
 * 定位（docs/admin-架构设计.md §2.4）：server/ 层模块，只依赖 shared/。
 *
 * 为什么服务端必须再校验一遍：前端校验跑在浏览器里，**是可被绕过的**
 * （用户可以直接 curl、或改前端代码）。A11 的硬约束写明「缺字段 / 类型错 →
 * 无法提交」，而「无法提交」要成为事实，门就必须在服务端。
 *
 * 与前端共用同一份规则：shared/frontmatter.ts 的 validateDraft / serializeMarkdown。
 * 这是双校验不漂移的唯一保证——规则只有一份，两端都 import 它。
 *
 * 本模块**不落盘**：落盘 src/content/ 是 published 阶段的职责（§7 数据流第 4 步，
 * 由队列状态机驱动）。编辑器保存的对象是 `UploadTask.manifest`（A02 类型里
 * 已有这个字段：`manifest: ManifestDraft | null`），即把草稿挂到队列项上，
 * 后续仍要走 pipeline 的三层防线才能发布。
 *
 * 这样设计的理由：admin 不得成为绕过 deny-by-default 的通道（铁律 7）。
 * 「编辑器能保存」≠「能发布」——保存只是把结构化草稿交给队列，
 * 放行判定仍是 policy/scanner/convert 的职责。
 */

import type { ManifestDraft } from '../shared/types.ts';
import {
	normalizeDraft,
	serializeMarkdown,
	validateDraft,
	type FieldError,
} from '../shared/frontmatter.ts';

/** 保存请求体（POST /api/editor/save）。 */
export interface EditorSaveRequest {
	/** 前端提交的草稿。 */
	readonly draft: ManifestDraft;
	/** 前端生成的 Markdown（服务端**不信任它**，会用 draft 重新序列化）。 */
	readonly markdown?: string;
}

/** 保存结果。 */
export interface EditorSaveResult {
	readonly ok: boolean;
	/** 校验失败时的字段级错误（脱敏文案）。 */
	readonly errors: readonly FieldError[];
	/** 成功时服务端重新序列化的 Markdown（落盘与预览都用这一份）。 */
	readonly markdown: string | null;
}

/**
 * 校验并处理一次保存请求。
 *
 * 顺序即语义：
 *   1. 结构判别（draft 是否是合规对象）——不依赖前端的任何承诺；
 *   2. validateDraft 全量校验——与前端**同一份**规则；
 *   3. 通过则 normalize + serializeMarkdown 重新生成 Markdown。
 *      **不采用前端传来的 markdown**：那是用户可控的文本，可能被改成任意内容
 *      （包括绕过 frontmatter 的隐私字段）。以 draft 为唯一真相源重新序列化，
 *      输出必然只含 schema 允许的七个字段。
 */
export function handleEditorSave(request: unknown): EditorSaveResult {
	const draft = extractDraft(request);
	if (draft === null) {
		return {
			ok: false,
			errors: [{ field: null, message: '请求体缺少合规的 draft 对象。' }],
			markdown: null,
		};
	}

	const validation = validateDraft(draft);
	if (!validation.ok) {
		return { ok: false, errors: validation.errors, markdown: null };
	}

	const safe = normalizeDraft(draft);
	return { ok: true, errors: [], markdown: serializeMarkdown(safe, '') };
}

/** 从未知请求体里提取 draft；不合规返回 null。 */
function extractDraft(request: unknown): ManifestDraft | null {
	if (typeof request !== 'object' || request === null) {
		return null;
	}
	const candidate = request as { draft?: unknown };
	const draft = candidate.draft;
	if (typeof draft !== 'object' || draft === null) {
		return null;
	}
	const d = draft as Partial<ManifestDraft>;
	// 与前端 isManifestDraft 同一组必要条件（REQUIRED_FIELDS 里的字符串项 + tags）。
	const stringFieldsOk =
		typeof d.title === 'string' &&
		typeof d.date === 'string' &&
		typeof d.summary === 'string' &&
		typeof d.slug === 'string' &&
		typeof d.route === 'string' &&
		typeof d.type === 'string';
	const tagsOk = Array.isArray(d.tags) && d.tags.every((tag) => typeof tag === 'string');
	if (!stringFieldsOk || !tagsOk) {
		return null;
	}
	// 布尔字段缺省按最严值补（deny-by-default：缺省即不公开）。
	// d.tags 已由上方的 tagsOk 收窄为 string[]；d.type 是 string，转成 ContentType。
	const tags: string[] = [];
	for (const tag of d.tags as unknown[]) {
		if (typeof tag === 'string') {
			tags.push(tag);
		}
	}
	return {
		title: d.title as string,
		date: d.date as string,
		type: d.type as ManifestDraft['type'],
		summary: d.summary as string,
		tags,
		publish: d.publish === true,
		draft: d.draft !== false,
		reviewed: d.reviewed === true,
		slug: d.slug as string,
		route: d.route as string,
		// source 可选：缺失即保持 undefined（**不猜、不兜底**）——发布阶段
		// 的 preflight 会在缺失时退回 storedName 走 deny-by-default（决策 2）。
		...(typeof d.source === 'string' ? { source: d.source } : {}),
	};
}
