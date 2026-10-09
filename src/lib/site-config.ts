// 站点级常量：全站导航与元信息。
// TODO(T05): 站点配置集完成后改为从配置文件读取，本文件退化为默认值。
// 本任务（T04）先以本地常量提供，供 BaseLayout 与各页面复用。

/** 站点名称，用于 <title> 与页脚。 */
export const SITE_NAME = 'my-site';

/** 一句话定位，用于首页与 SEO description。 */
export const SITE_DESCRIPTION =
	'为已有的 Obsidian 知识库开一扇对外的窗：简历、工作项目、学习记录与生活记录。';

/** 顶部导航项。href 一律使用站点根相对路径。 */
export interface NavItem {
	label: string;
	href: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
	{ label: '首页', href: '/' },
	{ label: '简历', href: '/resume' },
	{ label: '工作', href: '/work' },
	{ label: '学习', href: '/notes' },
	{ label: '生活', href: '/life' },
	{ label: '标签', href: '/tags' },
	{ label: '搜索', href: '/search' },
	{ label: '关于', href: '/about' },
];
