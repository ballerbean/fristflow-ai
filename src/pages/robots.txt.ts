// robots.txt 端点（上线检查清单 §5 遗留项：声明 sitemap 入口，给出搜索引擎收录指引）。
// 用端点而非 public/robots.txt 静态文件：静态文件在构建期拿不到 env 注入的 SITE_URL，
// 会把 localhost 固化成生产 sitemap 地址。这里按 rss.xml.ts 同模式，在构建期拼真实域名。
import type { APIContext } from 'astro';

export const GET = ({ site }: APIContext) => {
	// site 即 env SITE_URL 注入的构建期站点 URL（astro.config.mjs 的 site 配置）。
	// 本地未设置时 astro.config 回落 localhost——那是构建期值，不是本文件硬编码的域名。
	// site 缺失时降级为不含 Sitemap 行的内容，绝不凭空编一个地址。
	const lines = ['User-agent: *', 'Allow: /'];
	if (site) {
		// @astrojs/sitemap 的产物入口是 sitemap-index.xml。
		lines.push('', `Sitemap: ${new URL('sitemap-index.xml', site).href}`);
	}

	return new Response(`${lines.join('\n')}\n`, {
		headers: { 'Content-Type': 'text/plain; charset=utf-8' },
	});
};
