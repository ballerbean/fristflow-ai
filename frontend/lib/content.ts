import type { Article } from "@/lib/api";

export const CATEGORY_META = {
  notes: {
    label: "学习记录",
    short: "笔",
    latin: "LEARNING NOTES",
    description: "持续整理的学习笔记、阅读记录与方法沉淀。",
  },
  work: {
    label: "工作项目",
    short: "工",
    latin: "HARNESS WORK",
    description: "项目实践、技术复盘与工作方法记录。",
  },
  life: {
    label: "生活记录",
    short: "生",
    latin: "LIFE ARCHIVE",
    description: "日常生活、兴趣与个人成长的公开片段。",
  },
  resume: {
    label: "简历",
    short: "简",
    latin: "RESUME",
    description: "个人经历与能力概览。",
  },
  project: {
    label: "项目",
    short: "项",
    latin: "BUILD PROJECTS",
    description: "独立项目的设计、实现与迭代记录。",
  },
  ai: {
    label: "AI 探索",
    short: "AI",
    latin: "HARNESS AI",
    description: "AI 相关的实践记录、工具与作品。",
  },
  english: {
    label: "英语学习",
    short: "英",
    latin: "ENGLISH PRACTICE",
    description: "英语打卡、词汇量与口语练习记录。",
  },
} as const satisfies Record<
  Article["category"],
  { label: string; short: string; latin: string; description: string }
>;

export function articleHref(article: Pick<Article, "category" | "slug">): string {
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
