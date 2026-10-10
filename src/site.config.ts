// 站点配置唯一来源：URL、标题、描述、作者、导航与默认语言集中于此。
// 页面层不得硬编码站点信息，一律从本文件读取（设计文档 7.2 节「配置隔离」）。
//
// canonical URL 不在此硬编码域名：生产域名由 CI 经环境变量 SITE_URL 注入
// （见 astro.config.mjs），Astro 在构建期把结果暴露为 import.meta.env.SITE，
// 本文件只消费该值。占位常量仅用于 env 缺失时的本地兜底。

/** env 缺失时的兜底 URL，仅本地开发使用，禁止当作生产 canonical。 */
const FALLBACK_URL = 'http://localhost:4321';

/** 公开邮箱占位，禁止写入真实个人联系方式（用 example.com 保留域）。 */
const PLACEHOLDER_EMAIL = 'you@example.com';

/** 社交链接占位：href 用 example.com 保留域，后续替换为真实主页。 */
const PLACEHOLDER_SOCIAL = [
	{ label: 'GitHub', href: 'https://github.com/example' },
	{ label: 'X', href: 'https://x.com/example' },
] as const;

/** 顶部导航项。href 一律使用站点根相对路径。 */
export interface NavItem {
	label: string;
	href: string;
}

/** 社交链接项。 */
export interface SocialLink {
	label: string;
	href: string;
}

/** 作者信息。 */
export interface Author {
	name: string;
	email: string;
	social: readonly SocialLink[];
}

export interface SiteConfig {
	/** 站点绝对 URL（canonical 基址），派生自环境级 site，不硬编码域名。 */
	url: string;
	/** 站点名称，用于 <title> 与页脚。 */
	title: string;
	/** 一句话定位，用于首页与 SEO description。 */
	description: string;
	/** 作者信息：姓名、公开邮箱与社交链接（均为占位，待替换）。 */
	author: Author;
	/** 顶部导航项。 */
	nav: readonly NavItem[];
	/** 默认语言标识（BCP-47），用于 <html lang>。 */
	defaultLocale: string;
}

export const site: SiteConfig = {
	url: import.meta.env.SITE ?? FALLBACK_URL,
	title: 'my-site',
	description:
		'为已有的 Obsidian 知识库开一扇对外的窗：简历、工作项目、学习记录与生活记录。',
	author: {
		name: '站长',
		email: PLACEHOLDER_EMAIL,
		social: PLACEHOLDER_SOCIAL,
	},
	nav: [
		{ label: '首页', href: '/' },
		{ label: '简历', href: '/resume' },
		{ label: '工作', href: '/work' },
		{ label: '学习', href: '/notes' },
		{ label: '生活', href: '/life' },
		{ label: '标签', href: '/tags' },
		{ label: '搜索', href: '/search' },
		{ label: '关于', href: '/about' },
	],
	defaultLocale: 'zh-CN',
};
