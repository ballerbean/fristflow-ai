// 内容展示层的纯函数：日期格式化、条目/标签链接生成。
// 供 ContentCard 组件与各页面复用，避免在 .astro 里重复拼字符串与散落日期格式。

import type { CollectionEntry } from 'astro:content';
import type { CollectionName } from './content-types';

/**
 * 中文本地化日期（如 `2024年10月9日`）。
 *
 * 用 UTC 取值而非本地时区：frontmatter 的 `date` 由 schema 以 UTC 解析，
 * 若按本地时区读取，构建机时区不同会得到不同的「日」，破坏构建可复现性
 * （设计文档 2.1 节：相同输入应生成相同产物）。
 */
export function formatDate(date: Date): string {
	const year = date.getUTCFullYear();
	const month = date.getUTCMonth() + 1;
	const day = date.getUTCDate();
	return `${year}年${month}月${day}日`;
}

/** 条目的详情页路径，如 `/notes/example-note/`。 */
export function entryHref(entry: CollectionEntry<CollectionName>): string {
	return `/${entry.collection}/${entry.id}/`;
}

/** 标签筛选页路径，如 `/tags/示例/`（中文标签需 URL 编码）。 */
export function tagHref(tag: string): string {
	return `/tags/${encodeURIComponent(tag)}/`;
}
