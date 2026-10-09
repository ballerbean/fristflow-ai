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
const EXCLUDED_PATHS = ['/404', '/search'];

// https://astro.build/config
export default defineConfig({
	site,
	integrations: [
		sitemap({
			filter: (page) => !EXCLUDED_PATHS.some((path) => new URL(page).pathname.startsWith(path)),
		}),
	],
});
