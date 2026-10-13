/**
 * 预览渲染服务（A11 交付物 2 的服务端一半）。
 *
 * 定位（docs/admin-架构设计.md §2.4）：server/ 层模块。它是 web → src 那条例外
 * 的**实际执行者**——在 Node 里把 `src/components/ContentCard.astro` 编译并渲染，
 * 把 HTML 片段返回给前端。前端不 import 站点组件（浏览器里也没有编译器），
 * 只通过 HTTP 拿渲染结果。
 *
 * 为什么走这条路而不是「前端另写一个卡片」：
 *   另写卡片会有两份实现。站点改一次卡片（标题字号、标签胶囊、日期格式），
 *   admin 的预览不跟着改，用户在 admin 里看到的与部署后看到的就不是一回事——
 *   「所见即站点所得」这条硬约束当场失效。复用真实组件则不存在漂移。
 *
 * 实现方式（关键约束：**零新增 npm 依赖**）：
 *   - 编译器用已在依赖树里的 `@astrojs/compiler-rs`（astro 的直接依赖）；
 *   - 渲染用 astro 的 Container API（`astro/container`），它是 Astro 官方为
 *     「在 Astro 之外渲染组件」提供的入口；
 *   - `.astro` 与无扩展名 `.ts` 的 import 由 Node 的 module 加载钩子解析
 *     （registerHooks），不需要打包器。
 *
 * 版本适配说明（本项目 astro 7.3.8）：
 *   编译时必须传 `inlineComponentAssets: true` + `resolvePath`。否则产物会
 *   `import { createMetadata } from "astro/runtime/server/index.js"`——
 *   而该入口在本版本并未导出 createMetadata，模块加载直接 SyntaxError。
 *   预览只需要 HTML 结构（样式由 admin.css 的令牌镜像提供），用不到 metadata。
 *
 * 安全边界：
 *   - 只渲染**本地草稿**的数据，不经网络；
 *   - 渲染失败返回脱敏错误，绝不把编译器异常详情（可能含本机绝对路径）抛给前端；
 *   - 本模块不写任何文件、不读 src/content/（内容集合的真实读取由 A12 负责）。
 */

import { register } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

import type { ManifestDraft } from '../shared/types.ts';

/** 仓库根目录（本文件位于 tools/admin/server/）。 */
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/** ContentCard 组件在站点源码中的路径（§2.4 唯一允许复用的站点组件）。 */
const CONTENT_CARD_PATH = join(REPO_ROOT, 'src/components/ContentCard.astro');

/** 卡片变体（与 ContentCard.astro 的 CardVariant 一致）。 */
export type CardVariant = 'default' | 'compact' | 'minimal' | 'featured';

/** 预览渲染结果。 */
export interface PreviewResult {
	/** 渲染出的 HTML 片段；失败为空串。 */
	readonly html: string;
	/** 失败时的脱敏说明；成功为 null。 */
	readonly error: string | null;
}

/** 模块加载钩子是否已注册（幂等，避免重复 register 报错）。 */
let hooksRegistered = false;

/** 已加载的 ContentCard 组件工厂（惰性加载，失败可重试）。 */
let cardFactory: unknown = null;

/** 上一次加载失败的脱敏原因；成功加载后清空。 */
let loadError: string | null = null;

/**
 * 注册 Node 模块钩子：解析 `.astro` 与无扩展名 `.ts` 相对 import。
 *
 * 实现放在 preview-hooks.mjs。用 `register()` 而不是 Node 22+ 的
 * `registerHooks()`：后者在独立线程跑钩子，对本场景（.astro 需要同步读文件
 * + 调 Rust 编译器再返回源码）实测不生效——load 钩子没被调用，Node 直接以
 * 「Unknown file extension .astro」失败。register() 在当前与 CI 的 Node 22/26
 * 上都可用（有一条 deprecation 警告，不影响行为；若将来 register 被移除，
 * 改成 registerHooks 并验证即可）。
 */
function ensureHooks(): void {
	if (hooksRegistered) {
		return;
	}
	// parentURL 必须是本模块自己的 URL：register 用它作为钩子文件里相对路径的基准。
	// 传 import.meta.url（preview.ts 自身）即可，钩子文件与它同目录。
	register('./preview-hooks.mjs', import.meta.url);
	hooksRegistered = true;
}

/**
 * 加载 ContentCard 组件（惰性、幂等）。
 *
 * 失败不抛出：返回 false 并由 getLoadError() 给出脱敏原因。
 * 这样预览接口不会因为组件加载失败而崩溃整个服务。
 */
async function ensureCard(): Promise<boolean> {
	if (cardFactory !== null) {
		return true;
	}
	if (loadError !== null) {
		return false;
	}
	try {
		ensureHooks();
		const module = (await import(pathToFileURL(CONTENT_CARD_PATH).href)) as {
			default?: unknown;
		};
		if (module.default === undefined) {
			loadError = '站点卡片组件加载失败：缺少默认导出。';
			return false;
		}
		cardFactory = module.default;
		return true;
	} catch (error) {
		// 异常详情可能含本机绝对路径，不直接上屏；但保留 message 首行供排错，
		// 由调用方决定是否展示（本模块对外只返回 loadError）。
		loadError = '站点卡片组件加载失败。';
		loadErrorDetail = error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error);
		return false;
	}
}

/** 上一次加载失败的原始异常首行（仅本进程内排错用，不进 API 响应）。 */
let loadErrorDetail: string | null = null;

/** 加载失败的原始异常首行；无失败为 null。**仅供排错，不得进 API 响应体。** */
export function getLoadErrorDetail(): string | null {
	return loadErrorDetail;
}

/** 上一次组件加载失败的脱敏原因（无失败为 null）。 */
export function getLoadError(): string | null {
	return loadError;
}

/**
 * 把草稿渲染成站点卡片 HTML。
 *
 * @param draft   已通过 validateDraft 的草稿（调用方负责校验）
 * @param variant 卡片变体，缺省 default
 */
export async function renderCard(
	draft: ManifestDraft,
	variant: CardVariant = 'default',
): Promise<PreviewResult> {
	if (!(await ensureCard())) {
		return { html: '', error: loadError ?? '预览不可用。' };
	}
	try {
		// ContentCard 的 props 是 CollectionEntry<CollectionName>。构造一个
		// **只含渲染所需字段**的最小条目对象：组件只读 entry.collection、
		// entry.id、entry.data.{title,date,summary,tags}。
		// 不读 src/content/ 真实集合——预览的对象是本地草稿，不是已发布内容。
		const entry = {
			collection: collectionOf(draft),
			id: draft.slug,
			data: {
				title: draft.title,
				date: new Date(`${draft.date}T00:00:00.000Z`),
				type: draft.type,
				summary: draft.summary,
				tags: draft.tags,
				publish: draft.publish,
				draft: draft.draft,
			},
		};
		const container = await createContainer();
		const html = await container.renderToString(cardFactory as never, {
			props: { entry, variant },
		});
		return { html, error: null };
	} catch {
		// 渲染失败（组件抛错、props 形态不符等）只给脱敏说明。
		return { html: '', error: '卡片渲染失败，请检查表单内容。' };
	}
}

/** 由草稿的 type 推出 collection 名（case → work，其余同名）。 */
function collectionOf(draft: ManifestDraft): string {
	switch (draft.type) {
		case 'case':
			return 'work';
		case 'note':
			return 'notes';
		case 'life':
			return 'life';
		case 'resume':
			return 'resume';
	}
}

/** 创建 Astro 容器（每次渲染新建，避免跨请求状态残留）。 */
async function createContainer(): Promise<{
	renderToString(component: never, options: { props: Record<string, unknown> }): Promise<string>;
}> {
	const { experimental_AstroContainer } = (await import('astro/container')) as {
		experimental_AstroContainer: {
			create(): Promise<{
				renderToString(
					component: unknown,
					options: { props: Record<string, unknown> },
				): Promise<string>;
			}>;
		};
	};
	return experimental_AstroContainer.create();
}
