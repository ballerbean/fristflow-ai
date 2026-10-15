// 站点内容模型的类型与常量，供 content.config.ts（schema）与页面层（T04）复用。
// 这里不导入任何 Astro 模块，保证页面层可以安全引用。

/** 内容类型，对应需求文档 8.2 节的 `type` 字段取值。 */
export const CONTENT_TYPES = ['note', 'case', 'life', 'resume'] as const;

export type ContentType = (typeof CONTENT_TYPES)[number];

/** content collection 名，与 src/content/<name>/ 目录一一对应。 */
export const COLLECTIONS = {
	notes: 'notes',
	work: 'work',
	life: 'life',
	resume: 'resume',
} as const;

export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS];

/** 校验后的 frontmatter（默认值已填充）。 */
export interface Frontmatter {
	title: string;
	date: Date;
	type: ContentType;
	summary: string;
	tags: string[];
	publish: boolean;
	draft: boolean;
	/** 封面图的站点根相对路径；缺省表示无封面图。 */
	image?: string;
}

/** 一条内容条目：页面层 getCollection() 的返回形状。 */
export interface SiteEntry {
	collection: CollectionName;
	id: string;
	data: Frontmatter;
	body?: string;
}
