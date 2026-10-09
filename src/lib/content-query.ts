// 页面层的内容查询辅助：过滤私有条目、按日期倒序。
// work 集合默认私有，仅 publish !== false 的条目可进入公开产物
// （需求文档 9.1 节；publish 由 schema 默认填充为 true，显式 false 表示私有）。

import { getCollection, type CollectionEntry } from 'astro:content';
import type { CollectionName } from './content-types';

/** 条目是否可公开渲染。私有（publish: false）与草稿（draft: true）均不进入公开产物。 */
export function isPublic(entry: CollectionEntry<CollectionName>): boolean {
	return entry.data.publish !== false && entry.data.draft !== true;
}

/** 读取指定集合，过滤私有条目并按 date 倒序排列。 */
export async function getPublicEntries<C extends CollectionName>(
	name: C,
): Promise<CollectionEntry<C>[]> {
	const entries = await getCollection(name);
	return entries
		.filter((entry) => isPublic(entry))
		.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}
