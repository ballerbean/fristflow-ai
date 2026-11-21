/**
 * 站内作品页清单。
 *
 * 与后端 kind=artifact 记录一一对应：slug 相同，meta.entry_url 指向这里的 href。
 * 封面仍复用 public/demos/<slug>/cover.jpg（卡片封面），但页面本身已是站内原生路由。
 */
export interface WorkEntry {
  slug: string;
  title: string;
  latin: string;
  description: string;
  cover: string;
  href: string;
  tech: readonly string[];
}

export const WORKS: readonly WorkEntry[] = [
  {
    slug: "english-methodology",
    title: "英语口语方法论",
    latin: "SPOKEN ENGLISH",
    description:
      "三阶段口语路线 + 六段可直接粘贴的 ChatGPT 提示词，配过关清单与执行纪律。",
    cover: "/demos/english-methodology/cover.jpg",
    href: "/ai/works/english-methodology",
    tech: ["方法论", "提示词"],
  },
  {
    slug: "design-token-console",
    title: "设计令牌工作台",
    latin: "TOKEN CONSOLE",
    description:
      "把美观拆成可改的数字：拖动字阶、间距、圆角、阴影与主色，画布实时重绘。",
    cover: "/demos/design-token-console/cover.jpg",
    href: "/ai/works/design-token-console",
    tech: ["设计系统", "交互演示"],
  },
] as const;
