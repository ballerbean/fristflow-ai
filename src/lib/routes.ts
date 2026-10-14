// 内容集合 → 站点路由的单一来源。
// 各详情页路由（src/pages/<name>/[...slug].astro）、列表页、RSS 订阅源
// 都从这里取路径，避免同一份映射散落多处后失去同步。

import type { CollectionEntry } from 'astro:content';
import { COLLECTIONS, type CollectionName } from './content-types';

/** 集合 → 站点 URL 前缀，与各详情页路由目录一一对应。 */
export const COLLECTION_PATHS: Record<CollectionName, string> = {
	[COLLECTIONS.notes]: '/notes',
	[COLLECTIONS.work]: '/work',
	[COLLECTIONS.life]: '/life',
	[COLLECTIONS.resume]: '/resume',
};

/** 条目的详情页路径，如 `/notes/example-note/`。 */
export function entryHref(entry: CollectionEntry<CollectionName>): string {
	return `${COLLECTION_PATHS[entry.collection]}/${entry.id}/`;
}
