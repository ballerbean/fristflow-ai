// frontmatter 编辑器 + Markdown 编辑区 + 实时预览（A11 交付物 1、2）。
//
// 布局：左编辑右预览。360px 下折为单列（预览在编辑区下方），编辑区仍是主操作。
//
// 硬约束落点：
//   - **前端 + 服务端双校验**：本视图的提交按钮由 shared/frontmatter.ts 的
//     validateDraft 判定启用/禁用（缺字段、类型错 → 按钮禁用，根本发不出请求）。
//     服务端（server/editor.ts）用**同一个** validateDraft 再校验一次——
//     前端校验只是体验优化，真正的门在服务端。
//   - **默认 draft: true**：createEmptyManifestDraft() 给的就是最严组合；
//     reviewed 复选框是唯一的「允许公开」入口（deny-by-default）。
//   - **实时预览复用 ContentCard**：经 server/preview.ts 服务端渲染真正的
//     src/components/ContentCard.astro（架构设计 §2.4 的唯一合法例外），
//     前端不另写卡片、不 import 站点组件。
//   - **360px 可用、键盘可达、focus 可见**：单列布局 + 全宽控件 + label 绑定
//     + 错误区 role=alert（沿用 A04 登录页的无障碍做法）。
//
// 预览节流：输入即渲染会给服务端造成无谓压力（本地服务也要占 CPU）。
// 用 400ms 防抖 + 「只在草稿变化时重渲」；校验失败时不请求预览（请求了也
// 渲不出有意义的卡片），但**不阻塞输入**——用户继续改，错误提示实时更新。

import { el } from './dom';
import { isError, type ApiError } from './api-error';
import { navigate, QUEUE_ROUTE } from './router';
import type { RouteContext } from './view';
import { CSRF_HEADER, refreshCsrfToken } from './auth-client';
import { getCsrfToken, getToken } from './token-store';
import {
	CONTENT_TYPES,
	createEmptyManifestDraft,
	type ContentType,
	type ManifestDraft,
} from '../../shared/types.ts';
import {
	expectedRoute,
	normalizeDraft,
	serializeFrontmatterOnly,
	serializeMarkdown,
	validateDraft,
	type FieldError,
} from '../../shared/frontmatter.ts';
import { createPreviewPlaceholder, mountPreview, renderPreview } from './preview';
import { mountThemeToggle } from './theme';

/** 草稿自动保存到 sessionStorage 的键（刷新不丢编辑内容）。 */
const DRAFT_KEY = 'admin.editor.draft.v1';

/** 正文自动保存的键。 */
const BODY_KEY = 'admin.editor.body.v1';

/** 预览防抖间隔（ms）：输入停顿这么久才请求渲染。 */
const PREVIEW_DEBOUNCE_MS = 400;

/** 表单字段 id 前缀（label 的 for 指向它）。 */
const FIELD_ID_PREFIX = 'editor-field';

/** 提交中按钮的禁用文案。 */
const SUBMITTING_TEXT = '正在提交…';

/** 未知异常的兜底文案：脱敏，不带异常细节。 */
const UNKNOWN_ERROR_TEXT = '提交失败，请重试。';

/** 提交成功后的提示文案。 */
const SUBMIT_SUCCESS_TEXT = '已提交：条目进入发布流程前会再经服务端校验。';

/**
 * 表单字段的渲染描述。
 *
 * 每项自带 id 与 label，供 label/input 绑定与错误区定位复用——
 * 加字段只改这张表，不动渲染逻辑（避免「加了字段忘了绑 label」）。
 */
interface FieldSpec {
	readonly name: keyof ManifestDraft;
	readonly label: string;
	readonly kind: 'text' | 'date' | 'select' | 'tags';
	/** 占位提示；select/tags 用不到。 */
	readonly placeholder?: string;
	/** select 的选项；仅 kind === 'select' 时有值。 */
	readonly options?: readonly string[];
	/** 帮助文案（字段下方的补充说明）。 */
	readonly hint?: string;
}

const FIELD_SPECS: readonly FieldSpec[] = [
	{
		name: 'title',
		label: '标题',
		kind: 'text',
		placeholder: '一句话标题（站点 schema 必填）',
		hint: '对应 frontmatter 的 title，列表页与 SEO 都用它。',
	},
	{
		name: 'date',
		label: '发布日期',
		kind: 'date',
		hint: '格式 YYYY-MM-DD；不允许晚于今天。',
	},
	{
		name: 'type',
		label: '内容类型',
		kind: 'select',
		options: CONTENT_TYPES,
		hint: '决定落盘目录与站点路由前缀；case 落在 /work 下。',
	},
	{
		name: 'summary',
		label: '摘要',
		kind: 'text',
		placeholder: '一句话摘要（站点 schema 必填）',
		hint: '对应 frontmatter 的 summary，卡片与列表页展示。',
	},
	{
		name: 'tags',
		label: '标签',
		kind: 'tags',
		placeholder: '用逗号分隔，如：示例, 合成',
		hint: '对应 frontmatter 的 tags；最多 8 个，自动去重。',
	},
	{
		name: 'slug',
		label: 'slug',
		kind: 'text',
		placeholder: '小写字母、数字与连字符，如 my-note',
		hint: '决定文件名与路由；只能含小写字母、数字、连字符。',
	},
	{
		name: 'source',
		label: '来源路径',
		kind: 'text',
		placeholder: '主库相对路径，如 10_Skill/我的笔记.md',
		hint: '发布时供放行判定用；留空则发布被拒（不猜、不兜底）。',
	},
];

/** 编辑器的可变状态（表单双向绑定的工作对象）。 */
interface EditorState {
	draft: ManifestDraft;
	body: string;
}

export function renderEditor(root: HTMLElement, context: RouteContext): void {
	void context;
	const state = loadState();

	// ---- 表单控件引用（提交时统一读取，避免各处散落取值逻辑） ----
	const inputs = new Map<keyof ManifestDraft, HTMLInputElement | HTMLSelectElement>();
	const errorBoxes = new Map<keyof ManifestDraft, HTMLElement>();

	const formErrorText = el('p', { class: 'editor-form-error__text' });
	const formErrorBox = el(
		'div',
		{ class: 'editor-form-error', attrs: { role: 'alert', hidden: '' } },
		[formErrorText],
	);

	const previewBox = el('div', { class: 'editor-preview__card' }, [createPreviewPlaceholder()]);
	const previewErrorText = el('p', { class: 'editor-preview__error' });
	const previewErrorBox = el('div', { class: 'editor-preview__error-box', attrs: { hidden: '' } }, [
		previewErrorText,
	]);
	const previewPanel = el('section', { class: 'editor-preview' }, [
		el('h2', { class: 'editor-preview__title', text: '实时预览' }),
		el('p', {
			class: 'editor-preview__hint',
			text: '渲染的是站点真实的 ContentCard 组件，所见即站点所得。',
		}),
		previewErrorBox,
		previewBox,
	]);

	const submitButton = el('button', {
		class: 'editor-submit',
		attrs: { type: 'submit' },
		text: '提交',
	});

	const bodyTextarea = el('textarea', {
		class: 'editor-body__input',
		attrs: {
			id: 'editor-body-input',
			rows: '14',
			spellcheck: 'false',
			placeholder: '在这里写 Markdown 正文…',
		},
	});
	bodyTextarea.value = state.body;

	// ---- frontmatter 序列化预览（「将要写入文件的头」） ----
	const frontmatterText = el('pre', { class: 'editor-frontmatter__code' });

	// ---- reviewed 复选框（deny-by-default 的唯一放行入口） ----
	const reviewedInput = el('input', {
		class: 'editor-gate__checkbox',
		attrs: { id: 'editor-reviewed', type: 'checkbox' },
	});
	reviewedInput.checked = state.draft.reviewed;
	reviewedInput.addEventListener('change', () => {
		state.draft.reviewed = reviewedInput.checked;
		onDraftChanged();
	});

	const publishInput = el('input', {
		class: 'editor-gate__checkbox',
		attrs: { id: 'editor-publish', type: 'checkbox' },
	});
	publishInput.checked = state.draft.publish;
	publishInput.disabled = !state.draft.reviewed;
	publishInput.addEventListener('change', () => {
		state.draft.publish = publishInput.checked;
		onDraftChanged();
	});

	// ---- 表单字段渲染 ----
	const formFields = el('div', { class: 'editor-fields' });
	for (const spec of FIELD_SPECS) {
		const fieldId = `${FIELD_ID_PREFIX}-${spec.name}`;
		const input = createFieldInput(spec, fieldId);
		inputs.set(spec.name, input);

		const errorText = el('p', { class: 'editor-field__error-text' });
		const errorBox = el(
			'div',
			{ class: 'editor-field__error', attrs: { role: 'alert', hidden: '' } },
			[errorText],
		);
		errorBoxes.set(spec.name, errorBox);

		input.addEventListener('input', () => {
			readFieldIntoState(spec.name, input, state);
			// type / slug 变了 route 就得跟着变（派生字段）。
			if (spec.name === 'type' || spec.name === 'slug') {
				syncRouteFromTypeAndSlug();
			}
			onDraftChanged();
		});
		input.addEventListener('change', () => {
			readFieldIntoState(spec.name, input, state);
			if (spec.name === 'type' || spec.name === 'slug') {
				syncRouteFromTypeAndSlug();
			}
			onDraftChanged();
		});

		const hint =
			spec.hint !== undefined ? el('p', { class: 'editor-field__hint', text: spec.hint }) : null;

		formFields.append(
			el('div', { class: 'editor-field' }, [
				el('label', { class: 'editor-field__label', attrs: { for: fieldId }, text: spec.label }),
				input,
				...(hint !== null ? [hint] : []),
				errorBox,
			]),
		);
	}

	// 回填已有草稿的值（新建草稿全空）
	syncRouteFromTypeAndSlug();
	syncInputsFromState();

	const form = el('form', { class: 'editor-form', attrs: { novalidate: '' } }, [
		formFields,
		el('fieldset', { class: 'editor-gate' }, [
			el('legend', { class: 'editor-gate__legend', text: '发布门（deny-by-default）' }),
			el('div', { class: 'editor-gate__row' }, [
				reviewedInput,
				el('label', {
					class: 'editor-gate__label',
					attrs: { for: 'editor-reviewed' },
					text: '已人工审核（reviewed）',
				}),
			]),
			el('p', {
				class: 'editor-gate__hint',
				text: '只有勾选 reviewed 后，条目才允许进入发布清单；未审核条目默认 draft: true 且不公开。',
			}),
			el('div', { class: 'editor-gate__row' }, [
				publishInput,
				el('label', {
					class: 'editor-gate__label',
					attrs: { for: 'editor-publish' },
					text: '允许公开渲染（publish）',
				}),
			]),
		]),
		formErrorBox,
		submitButton,
	]);

	bodyTextarea.addEventListener('input', () => {
		state.body = bodyTextarea.value;
		saveState(state);
		schedulePreview();
	});

	const backButton = el('button', {
		class: 'editor-back',
		attrs: { type: 'button' },
		text: '返回上传队列',
	});
	backButton.addEventListener('click', () => {
		navigate(QUEUE_ROUTE);
	});

	const header = el('header', { class: 'editor-header' }, [
		el('h1', { class: 'editor-header__title', text: 'frontmatter 编辑器' }),
		el('p', {
			class: 'editor-header__lede',
			text: '生成合规 frontmatter，左编右预览。生成的 Markdown 会通过站点 schema 校验。',
		}),
		backButton,
	]);

	// R1：主题切换入口（头部右侧）。一行薄调用，不改本视图任何既有行为。
	mountThemeToggle(header);

	root.replaceChildren(
		el('div', { class: 'editor' }, [
			header,
			el('div', { class: 'editor-layout' }, [
				el('section', { class: 'editor-main' }, [
					form,
					el('section', { class: 'editor-body' }, [
						el('h2', { class: 'editor-body__title', text: '正文' }),
						el('label', {
							class: 'editor-body__label',
							attrs: { for: 'editor-body-input' },
							text: 'Markdown 正文',
						}),
						bodyTextarea,
					]),
					el('section', { class: 'editor-frontmatter' }, [
						el('h2', { class: 'editor-frontmatter__title', text: '将写入的 frontmatter' }),
						el('p', {
							class: 'editor-frontmatter__hint',
							text: '与落盘内容一致；publish/draft 恒显式写出，未审核条目不可能带着公开标记落盘。',
						}),
						frontmatterText,
					]),
				]),
				previewPanel,
			]),
		]),
	);

	// ---- 初始渲染一次 ----
	refreshValidation();
	updateFrontmatterPreview();
	void refreshPreview();

	// ============================================================================
	// 内部逻辑
	// ============================================================================

	function createFieldInput(
		spec: FieldSpec,
		fieldId: string,
	): HTMLInputElement | HTMLSelectElement {
		if (spec.kind === 'select') {
			const select = el('select', {
				class: 'editor-field__input',
				attrs: { id: fieldId },
			});
			for (const option of spec.options ?? []) {
				const optionEl = el('option', { attrs: { value: option }, text: option });
				select.append(optionEl);
			}
			return select;
		}
		const type = spec.kind === 'date' ? 'date' : 'text';
		return el('input', {
			class: 'editor-field__input',
			attrs: {
				id: fieldId,
				type,
				name: spec.name,
				// 输入框 font-size ≥16px 防 iOS 聚焦缩放（360px 不横向溢出）。
				...(spec.placeholder !== undefined ? { placeholder: spec.placeholder } : {}),
				spellcheck: 'false',
			},
		});
	}

	/** 把输入框的值读进 state。tags 字段按逗号拆分。 */
	function readFieldIntoState(
		name: keyof ManifestDraft,
		input: HTMLInputElement | HTMLSelectElement,
		current: EditorState,
	): void {
		if (name === 'tags') {
			current.draft.tags = input.value
				.split(',')
				.map((tag) => tag.trim())
				.filter((tag) => tag.length > 0);
			return;
		}
		if (name === 'type') {
			current.draft.type = input.value as ContentType;
			return;
		}
		// title/date/summary/slug 都是字符串字段。
		const draft = current.draft as unknown as Record<string, unknown>;
		draft[name] = input.value;
	}

	/**
	 * 由 type + slug 重算 route。
	 *
	 * 为什么必须在这里算：route 是**派生字段**，不由用户直接编辑（表单里没有
	 * 它的输入框）。新建草稿的 route 是空串，若不重算，validateRoute 会永远
	 * 判「路由不能为空」——提交按钮永远禁用，编辑器等于不可用。
	 * 与 normalizeDraft 同一取向：route 不信任传入值，一律按 type + slug 重算。
	 */
	function syncRouteFromTypeAndSlug(): void {
		state.draft.route = expectedRoute(state.draft.type, state.draft.slug);
	}

	/**
	 * 把 state 的值写回输入框（用于初始化与外部状态变更）。
	 *
	 * **只在值确实不同时才赋值**：给聚焦中的文本框赋相同值，某些浏览器仍会把
	 * 光标推到末尾——用户正在中间编辑时那是一次可见的跳动。用 `!==` 短路后，
	 * 「值没变」的调用（如每次 onDraftChanged）完全不触碰 DOM。
	 */
	function syncInputsFromState(): void {
		for (const spec of FIELD_SPECS) {
			const input = inputs.get(spec.name);
			if (input === undefined) {
				continue;
			}
			if (spec.name === 'tags') {
				const joined = state.draft.tags.join(', ');
				if (input.value !== joined) {
					input.value = joined;
				}
			} else if (spec.name === 'type') {
				if (input.value !== state.draft.type) {
					input.value = state.draft.type;
				}
			} else {
				const value = (state.draft as unknown as Record<string, string>)[spec.name] ?? '';
				if (input.value !== value) {
					input.value = value;
				}
			}
		}
		reviewedInput.checked = state.draft.reviewed;
		publishInput.checked = state.draft.publish;
		publishInput.disabled = !state.draft.reviewed;
	}

	/** 草稿变化后的统一处理：持久化、刷新校验、刷新 frontmatter 预览、排定预览。 */
	function onDraftChanged(): void {
		saveState(state);
		// 先同步控件再校验：reviewed 勾选会改变 publish 的 disabled 态，
		// 而 publish 的 disabled 态属于「控件状态」而非「字段错误」，
		// 放在 syncInputsFromState 里一起刷，避免两处各刷一半。
		syncInputsFromState();
		refreshValidation();
		updateFrontmatterPreview();
		schedulePreview();
	}

	/** 刷新校验：更新每字段错误、表单级错误、提交按钮可用性。 */
	function refreshValidation(): void {
		const result = validateDraft(state.draft);
		for (const spec of FIELD_SPECS) {
			const box = errorBoxes.get(spec.name);
			if (box === undefined) {
				continue;
			}
			const error = result.errors.find((e) => e.field === spec.name);
			showFieldError(box, error ?? null);
		}
		showFormError(result.errors.find((e) => e.field === 'reviewed') ?? null);
		submitButton.disabled = !result.ok;
		submitButton.textContent = result.ok ? '提交' : '请先修正表单错误';
	}

	function showFieldError(box: HTMLElement, error: FieldError | null): void {
		const text = box.firstElementChild;
		if (error === null) {
			box.hidden = true;
			if (text !== null) {
				text.textContent = '';
			}
			return;
		}
		box.hidden = false;
		if (text !== null) {
			text.textContent = error.message;
		}
	}

	function showFormError(error: FieldError | null): void {
		if (error === null) {
			formErrorBox.hidden = true;
			formErrorText.textContent = '';
			return;
		}
		formErrorBox.hidden = false;
		formErrorText.textContent = error.message;
	}

	/** 刷新「将写入的 frontmatter」预览。 */
	function updateFrontmatterPreview(): void {
		frontmatterText.textContent = serializeFrontmatterOnly(state.draft);
	}

	// ---- 预览节流 ----
	let previewTimer: number | undefined;

	function schedulePreview(): void {
		if (previewTimer !== undefined) {
			clearTimeout(previewTimer);
		}
		previewTimer = setTimeout(() => {
			previewTimer = undefined;
			void refreshPreview();
		}, PREVIEW_DEBOUNCE_MS) as unknown as number;
	}

	/**
	 * 请求服务端渲染卡片。
	 *
	 * 校验不通过时不请求：卡片渲出来也缺标题/摘要，没有信息量。
	 * 但不阻塞编辑——用户继续输入，refreshValidation 会实时更新按钮状态。
	 */
	async function refreshPreview(): Promise<void> {
		const result = validateDraft(state.draft);
		if (!result.ok) {
			// 保留上一次成功渲染的卡片（让用户看到「改坏了」的对比），只提示原因。
			previewErrorBox.hidden = false;
			previewErrorText.textContent = '表单还有错误，预览暂不更新。';
			return;
		}
		previewErrorBox.hidden = true;
		previewErrorText.textContent = '';
		const response = await renderPreview(state.draft, fetch);
		if (response.error !== null) {
			previewErrorBox.hidden = false;
			previewErrorText.textContent = response.error;
			return;
		}
		mountPreview(previewBox, response.html);
	}

	// ---- 提交 ----
	async function onSubmit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		// 双校验的前端一半：不通过就不发请求（按钮禁用已是第一道，这里再拦一次
		// 防止按钮状态与 state 不同步的竞态）。
		const result = validateDraft(state.draft);
		if (!result.ok) {
			refreshValidation();
			return;
		}

		submitButton.disabled = true;
		submitButton.textContent = SUBMITTING_TEXT;
		try {
			const markdown = serializeMarkdown(state.draft, state.body);
			let response = await postSave(markdown);
			// CSRF token 一次性：上一次预览已把它用掉，本次保存会被 403 E_CSRF。
			// 换一枚新的再试一次（只重试一次，避免异常时无限循环）。
			if (response.status === 403 && (await refreshCsrfToken())) {
				response = await postSave(markdown);
			}
			if (!response.ok) {
				const payload: unknown = await response.json().catch(() => null);
				throw toApiErrorSafe(payload);
			}
			formErrorBox.hidden = false;
			formErrorText.textContent = SUBMIT_SUCCESS_TEXT;
			clearState();
		} catch (error: unknown) {
			const apiError: ApiError = isError(error)
				? { code: 'E_UNKNOWN', message: UNKNOWN_ERROR_TEXT }
				: (error as ApiError);
			formErrorBox.hidden = false;
			formErrorText.textContent = apiError.message;
		} finally {
			submitButton.disabled = false;
			submitButton.textContent = '提交';
		}
	}

	form.addEventListener('submit', (event) => {
		void onSubmit(event);
	});

	/**
	 * 发一次保存请求。
	 *
	 * 保存是写操作，必须同时带 Authorization 与 CSRF 两个头（401 / 403 的
	 * 分界就在这两个头上）。用相对路径而不是 API_BASE：admin 的静态资源与
	 * API 同源（4322），浏览器自动带 Origin，同源强校验天然通过；跨源反而 403。
	 * 抽成函数是为了让「403 后换 CSRF token 重试」能干净地重发同一份 markdown。
	 */
	async function postSave(markdown: string): Promise<Response> {
		const headers: Record<string, string> = { 'Content-Type': 'application/json' };
		const token = getToken();
		if (token !== null) {
			headers.Authorization = `Bearer ${token}`;
		}
		const csrf = getCsrfToken();
		if (csrf !== null) {
			headers[CSRF_HEADER] = csrf;
		}
		return fetch('/api/editor/save', {
			method: 'POST',
			headers,
			body: JSON.stringify({
				draft: state.draft,
				markdown,
			}),
		});
	}
}

/** 把未知值收敛为 ApiError（提交路径用，脱敏兜底）。 */
function toApiErrorSafe(payload: unknown): ApiError {
	if (typeof payload === 'object' && payload !== null) {
		const candidate = payload as { error?: { message?: unknown } };
		const message = candidate.error?.message;
		if (typeof message === 'string' && message.length > 0) {
			return { code: 'E_UNKNOWN', message };
		}
	}
	return { code: 'E_UNKNOWN', message: UNKNOWN_ERROR_TEXT };
}

// ============================================================================
// 草稿持久化（sessionStorage，刷新不丢）
// ============================================================================

function loadState(): EditorState {
	const draft = createEmptyManifestDraft();
	try {
		const rawDraft = sessionStorage.getItem(DRAFT_KEY);
		if (rawDraft !== null) {
			const parsed: unknown = JSON.parse(rawDraft);
			if (isManifestDraft(parsed)) {
				Object.assign(draft, parsed);
			}
		}
		const rawBody = sessionStorage.getItem(BODY_KEY);
		if (rawBody !== null) {
			return { draft, body: rawBody };
		}
	} catch {
		// 存储不可用/内容损坏：按新草稿开始，不阻塞编辑。
	}
	return { draft, body: '' };
}

function saveState(state: EditorState): void {
	try {
		sessionStorage.setItem(DRAFT_KEY, JSON.stringify(state.draft));
		sessionStorage.setItem(BODY_KEY, state.body);
	} catch {
		// 存储不可用（隐私模式）：编辑仍可继续，只是刷新会丢。
	}
}

function clearState(): void {
	try {
		sessionStorage.removeItem(DRAFT_KEY);
		sessionStorage.removeItem(BODY_KEY);
	} catch {
		// 忽略：清理失败不影响已完成的提交。
	}
}

/** 运行期判别未知值是否可当 ManifestDraft 用（缺字段按缺省值兜底）。 */
function isManifestDraft(value: unknown): value is ManifestDraft {
	if (typeof value !== 'object' || value === null) {
		return false;
	}
	const candidate = value as Partial<ManifestDraft>;
	return (
		typeof candidate.title === 'string' &&
		typeof candidate.date === 'string' &&
		typeof candidate.summary === 'string' &&
		Array.isArray(candidate.tags) &&
		typeof candidate.slug === 'string' &&
		typeof candidate.route === 'string'
	);
}

// ============================================================================
// 供上传路径读取当前编辑器草稿（决策 1：上传时携带 manifest）
// ============================================================================

/**
 * 读取当前编辑器草稿（sessionStorage），供上传路径随文件携带（决策 1）。
 *
 * 返回 `normalizeDraft` 归一后的草稿，或 null：
 *   - 无草稿 / 存储不可用 / 内容损坏 → null（该批上传不带 manifest，
 *     发布时被 deny-by-default 拦下——失效方向是漏发，安全）；
 *   - 草稿存在但**未通过 validateDraft** → null（不携带一份不合规的草稿；
 *     服务端还会再校验一次，这里是「不制造已知无效输入」的早退）。
 *
 * 只读取、不修改、不清空 sessionStorage——草稿在编辑器里继续保留，
 * 用户可反复上传同一篇。route 由 normalizeDraft 重算，source 去空白。
 */
export function readEditorDraft(): ManifestDraft | null {
	const state = loadState();
	const result = validateDraft(state.draft);
	if (!result.ok) {
		return null;
	}
	return normalizeDraft(state.draft);
}
