/**
 * 预览渲染：把当前编辑中的草稿渲染成站点**真实卡片**（A11 交付物 2）。
 *
 * 硬约束「预览直接复用 ContentCard，保证所见即站点所得」的落地方式：
 *
 * 预览不是另写一个卡片组件（那会立刻与站点漂移：标题字号、标签胶囊、日期格式
 * 各有各的写法，用户在 admin 看到的和部署后看到的不是一回事）。做法是让
 * **服务端渲染真正的 `src/components/ContentCard.astro`**，前端把返回的 HTML
 * 片段插进预览区。
 *
 * 复用路径（架构设计 §2.4 表格里 web → src 的唯一合法例外）：
 *   web/ 只通过 HTTP 取渲染结果，**不 import 站点组件**——浏览器里没有 Astro
 *   编译器，import .astro 也跑不起来。服务端（tools/admin/server/）才是那个
 *   「允许 import 复用」的一端，它在 Node 里用 @astrojs/compiler-rs 把
 *   ContentCard.astro 编译后用 Astro container 渲染。
 *
 * 安全边界：
 *   - 预览只渲染**本地草稿**的数据，数据不离开本机（服务端仅环回）。
 *   - 预览区的内容是服务端渲染的 HTML，包含站点组件的 class 与结构；
 *     插入用 innerHTML——这里的 HTML 来源是**本机服务端渲染的固定模板**，
 *     用户可控的只有 title/summary/tags 三个字段，且它们在 Astro 模板里
 *     经过默认的 HTML 转义（{title} 表达式即转义输出）。仍以本地工具为前提：
 *     预览区不是信任边界，只是减少「部署后才发现排版不对」的概率。
 */

import { el } from './dom';
import { CSRF_HEADER, refreshCsrfToken } from './auth-client';
import { getCsrfToken, getToken } from './token-store';
import type { ManifestDraft } from '../../shared/types.ts';

/** 预览渲染接口的响应体（由 admin server 提供）。 */
export interface PreviewResponse {
	/** 渲染出的卡片 HTML 片段（含 ContentCard 的 scoped <style>）。 */
	readonly html: string;
	/** 渲染失败时的脱敏说明；成功为 null。 */
	readonly error: string | null;
}

/** 预览请求体：草稿 + 使用的卡片变体。 */
export interface PreviewRequest {
	readonly draft: ManifestDraft;
	/** 卡片变体；预览默认用 default（首页瀑布流主卡）。 */
	readonly variant?: 'default' | 'compact' | 'minimal' | 'featured';
}

/**
 * 预览接口路径。
 *
 * 这个路由**不在** API_ROUTE_TABLE 里：它是 A11 新增的编辑器辅助接口，
 * 由 server/preview.ts 提供。路径前缀与其它 API 一致，便于中间件链统一处理
 * （鉴权、同源、限流都由既有中间件覆盖）。
 */
export const PREVIEW_PATH = '/api/preview';

/** 预览请求超时（ms）。本地渲染单个组件很快，给 5 秒足够。 */
const PREVIEW_TIMEOUT_MS = 5000;

/**
 * 请求服务端渲染卡片。
 *
 * 失败语义：网络层失败与服务端失败都返回 `{ html: '', error }`——预览是
 * 辅助信息，**失败不该阻塞编辑**。调用方（EditorView）把 error 显示在预览区，
 * 表单本身仍可提交。
 */
export async function renderPreview(
	draft: ManifestDraft,
	fetchImpl: typeof fetch,
	variant: PreviewRequest['variant'] = 'default',
): Promise<PreviewResponse> {
	const body: PreviewRequest = { draft, variant };
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), PREVIEW_TIMEOUT_MS);
	try {
		let response = await sendPreviewRequest(fetchImpl, body, controller.signal);
		// CSRF token 是一次性的：上一次预览已把它用掉，本次会被 403 E_CSRF。
		// 换一枚新的再试一次（只重试一次，避免服务端异常时无限循环）。
		if (response.status === 403) {
			if (await refreshCsrfToken()) {
				response = await sendPreviewRequest(fetchImpl, body, controller.signal);
			}
		}
		if (!response.ok) {
			// 预览失败不影响编辑：返回脱敏错误文案，交给调用方展示。
			return { html: '', error: `预览渲染失败（HTTP ${response.status}）。` };
		}
		const payload: unknown = await response.json();
		if (!isPreviewResponse(payload)) {
			return { html: '', error: '预览响应格式不正确。' };
		}
		return payload;
	} catch {
		return { html: '', error: '无法连接预览服务，请确认本地服务已启动。' };
	} finally {
		clearTimeout(timer);
	}
}

/**
 * 发一次预览请求。
 *
 * 预览是写操作（POST），必须同时带 Authorization 与 CSRF 两个头——
 * 少任何一个都会被中间件链挡下（401 / 403）。用相对路径而不是 API_BASE：
 * admin 的静态资源与 API 同源（4322），浏览器自动带 Origin，同源强校验天然
 * 通过；跨源反而会 403。A11 实测踩过两个坑：只带 Content-Type 时 401
 * （漏 Authorization），补上 Authorization 后 403（漏 CSRF）。
 *
 * 抽成函数是为了让「重试」能干净地重发同一份 body。
 */
async function sendPreviewRequest(
	fetchImpl: typeof fetch,
	body: PreviewRequest,
	signal: AbortSignal,
): Promise<Response> {
	const headers: Record<string, string> = { 'Content-Type': 'application/json' };
	const token = getToken();
	if (token !== null) {
		headers.Authorization = `Bearer ${token}`;
	}
	const csrf = getCsrfToken();
	if (csrf !== null) {
		headers[CSRF_HEADER] = csrf;
	}
	return fetchImpl(PREVIEW_PATH, {
		method: 'POST',
		headers,
		body: JSON.stringify(body),
		signal,
	});
}

/** 运行期判别未知值是否为合规的 PreviewResponse。 */
function isPreviewResponse(value: unknown): value is PreviewResponse {
	if (typeof value !== 'object' || value === null) {
		return false;
	}
	const candidate = value as Partial<PreviewResponse>;
	// `error` 是 `string | null`：成功时为 null。只判「是字符串或 null」，
	// 不能写成 `typeof === 'string'`——那会把每一次成功响应都判成格式错误，
	// 于是预览永远显示「预览响应格式不正确」而卡片永远不出现。
	// `html` 同理：渲染失败时服务端返回空串，空串是合法值。
	return (
		typeof candidate.html === 'string' &&
		(typeof candidate.error === 'string' || candidate.error === null)
	);
}

/**
 * 把渲染出的 HTML 装进预览容器。
 *
 * 为什么用 innerHTML 而不是 createElement 重建：HTML 是 Astro 服务端渲染的
 * 完整片段，含 scoped style 与属性顺序；手工重建等于把组件再抄一遍，那正是
 * 本模块要避免的「两份实现漂移」。
 */
export function mountPreview(container: HTMLElement, html: string): void {
	container.innerHTML = html;
}

/** 预览区的占位提示（草稿还没有可渲染内容时）。 */
export function createPreviewPlaceholder(): HTMLElement {
	return el('p', {
		class: 'editor-preview__placeholder',
		text: '填写左侧表单，这里会实时显示站点中的卡片效果。',
	});
}
