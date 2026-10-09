// RSS 2.0 订阅源（需求文档 FR-C-04 / US-24）。
// 聚合 notes / work / life 三个集合中「公开」的条目：
//   publish !== false 且 draft !== true（复用 content-query 的 getPublicEntries，
//   与列表页、详情页、sitemap 用同一套过滤，避免公开面出现不一致）。
// resume 是常驻单页而非时序内容，不进入订阅流。
// RSS 是公开暴露面，私有/草稿条目绝不能出现（需求文档 9.1 节）。
import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { getPublicEntries } from '../lib/content-query';
import { COLLECTIONS, type CollectionName } from '../lib/content-types';
import { SITE_NAME, SITE_DESCRIPTION } from '../lib/site-config';

/** 集合 → 站点 URL 前缀，与各详情页路由（src/pages/<name>/[...slug].astro）一致。 */
const COLLECTION_PATHS: Record<CollectionName, string> = {
	[COLLECTIONS.notes]: '/notes',
	[COLLECTIONS.work]: '/work',
	[COLLECTIONS.life]: '/life',
	[COLLECTIONS.resume]: '/resume',
};

/** 订阅流纳入的集合（不含 resume）。 */
const FEED_COLLECTIONS: CollectionName[] = [
	COLLECTIONS.notes,
	COLLECTIONS.work,
	COLLECTIONS.life,
];

export async function GET(context: APIContext) {
	const groups = await Promise.all(FEED_COLLECTIONS.map((name) => getPublicEntries(name)));

	const items = groups
		.flat()
		// 跨集合按发布日期倒序（getPublicEntries 只在集合内排序）。
		.sort((a, b) => b.data.date.getTime() - a.data.date.getTime())
		.map((entry) => ({
			title: entry.data.title,
			// 相对路径由 @astrojs/rss 基于 site 解析为绝对 URL，并据此生成 guid。
			link: `${COLLECTION_PATHS[entry.collection]}/${entry.id}/`,
			description: entry.data.summary,
			pubDate: entry.data.date,
			categories: entry.data.tags,
		}));

	return rss({
		title: SITE_NAME,
		description: SITE_DESCRIPTION,
		site: context.site!,
		items,
	});
}
