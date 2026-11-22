import type { Article } from "@/lib/api";

export const CATEGORY_META = {
  notes: {
    label: "学习记录",
    short: "笔",
    latin: "LEARNING NOTES",
    description: "持续整理的学习笔记、阅读记录与方法沉淀。",
    overview: "学习笔记、读书拆解与方法沉淀。这里记录正在学什么、怎么学，以及读完之后留下来的可复用结论。",
  },
  work: {
    label: "工作项目",
    short: "工",
    latin: "HARNESS WORK",
    description: "项目实践、技术复盘与工作方法记录。",
    overview: "SAP 实施与运维的项目现场记录、问题排查与复盘。文章按项目阶段与问题类型整理，持续补充实际处理过程。",
  },
  resume: {
    label: "简历",
    short: "简",
    latin: "RESUME",
    description: "个人经历与能力概览。",
    overview: "个人经历、能力结构与职业线索。当前以 Markdown 简历的形式维护，随经历变化持续更新。",
  },
  project: {
    label: "项目",
    short: "项",
    latin: "BUILD PROJECTS",
    description: "独立项目的设计、实现与迭代记录。",
    overview: "独立项目的设计、实现与迭代过程。每个项目从目标与约束写起，再记录关键取舍和后续改进。",
  },
  ai: {
    label: "AI 探索",
    short: "AI",
    latin: "HARNESS AI",
    description: "AI 相关的实践记录、工具与作品。",
    overview: "AI 相关的实践记录、工具与作品。文章记录使用与搭建过程，作品以“作品”类型单独呈现，便于直接打开。",
  },
  english: {
    label: "英语学习",
    short: "英",
    latin: "ENGLISH PRACTICE",
    description: "《新概念英语》课次学习笔记与教材进度。",
    overview:
      "按课次整理的学习笔记：先看词汇与课文理解，再落到语法结构与句型替换，最后用一条习语收尾。进度自己记，课文与音频留在教材站。",
  },
} as const satisfies Record<
  Article["category"],
  { label: string; short: string; latin: string; description: string; overview: string }
>;

/** 章节固定顺序，必须与后端 CHAPTER_ORDER 一致（work/project/notes/ai/english/resume）。 */
export const CATEGORY_ORDER = [
  "work",
  "project",
  "notes",
  "ai",
  "english",
  "resume",
] as const;

export const CATEGORY_TONES = ["sky", "pink", "lilac", "mint", "butter"] as const;

/** 首页与分类页共用同一套编号与章节色，保证同一分类在两处取值一致。 */
export function categoryChapter(category: Article["category"]): { no: string; tone: string } {
  const index = Math.max(0, CATEGORY_ORDER.indexOf(category as (typeof CATEGORY_ORDER)[number]));
  return {
    no: String(index + 1).padStart(2, "0"),
    tone: CATEGORY_TONES[index % CATEGORY_TONES.length],
  };
}

/** 只有这些分类存在 /<category>/<slug> 详情路由；sitemap/RSS 必须据此过滤。 */
export const ARTICLE_DETAIL_CATEGORIES = ["notes", "work", "project", "ai", "english"] as const;

export function hasArticleDetailPage(category: string): boolean {
  return (ARTICLE_DETAIL_CATEGORIES as readonly string[]).includes(category);
}

export function articleHref(article: Pick<Article, "category" | "slug">): string {
  // 简历没有详情页，列表/搜索结果统一回落到 /resume，避免死链。
  if (!hasArticleDetailPage(article.category)) return `/${article.category}`;
  return `/${article.category}/${article.slug}`;
}

export function decodeRouteSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const dateFormatter = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "long",
  day: "numeric",
});

export function formatDate(value: string | null | undefined): string {
  if (!value) return "未标注日期";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value.slice(0, 10) : dateFormatter.format(date);
}

export function formatDateShort(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : "未标注日期";
}

export interface TocHeading {
  id: string;
  text: string;
  level: 2 | 3;
}

function stripInlineMarkdown(value: string): string {
  return value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .replace(/<[^>]+>/g, "")
    .trim();
}

export function slugifyHeading(value: string): string {
  const slug = value
    .toLocaleLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}\-_]/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || "section";
}

export function nextHeadingId(text: string, counts: Map<string, number>): string {
  const base = slugifyHeading(text);
  const count = counts.get(base) ?? 0;
  counts.set(base, count + 1);
  return count === 0 ? base : `${base}-${count + 1}`;
}

export function extractHeadings(markdown: string): TocHeading[] {
  const headings: TocHeading[] = [];
  const counts = new Map<string, number>();
  let inFence = false;

  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) continue;

    const text = stripInlineMarkdown(match[2]);
    if (!text) continue;
    headings.push({
      id: nextHeadingId(text, counts),
      text,
      level: match[1].length as 2 | 3,
    });
  }

  return headings;
}
