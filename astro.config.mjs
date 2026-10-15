// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

// 站点 URL（canonical 域名）用环境级配置：docs/设计文档.md 7.2 节「配置隔离」要求
// 站点 URL、环境标识走环境级配置，禁止把测试域名/预览 URL 固化为生产 canonical URL。
// - 未设置时回落 http://localhost:4321（仅本地开发）
// - 生产由 CI 注入 SITE_URL（见 docs/配置说明.md）
const site = process.env.SITE_URL ?? 'http://localhost:4321';

// sitemap：公开页面清单（需求文档 FR-C-05）。
// 私有/草稿条目不生成页面（getPublicEntries 已过滤），故其 URL 不会出现在产物中；
// 这里再显式排除非内容页，保持 sitemap 只含可收录的公开页面。
// /archives 是公开页，不在排除列表内，按预期进入 sitemap。
const EXCLUDED_PATHS = ['/404', '/search'];

// sitemap lastmod（E10 评估结论：降级不做）。
// @astrojs/sitemap 的 serialize 在 `astro:build:done` 内执行，而该钩子属于本文件作用域——
// Astro 用不加载 content 插件的最小 Vite SSR 环境解析 astro.config，`astro:content` 在此
// 不可解析（实测 ERR_MODULE_NOT_FOUND），拿不到条目 date；绕开需读 Astro 内部数据文件或
// 另建构建期清单，属脆弱耦合且要新增依赖，故按任务卡降级：不写 lastmod，避免产物 diff 噪音。

// https://astro.build/config
export default defineConfig({
	site,
	// 站内导航预取：hover 链接即后台拉取目标页，点击近乎瞬时打开。
	// Astro 内建能力，零额外依赖；hover 策略在移动端与 prefers-reduced-motion 下
	// 自动降级为 viewport 预取。Pagefind 资源仅在访问 /search 时按需加载，
	// 与预取无交集。
	prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
	integrations: [
		sitemap({
			filter: (page) => !EXCLUDED_PATHS.some((path) => new URL(page).pathname.startsWith(path)),
		}),
	],
});
