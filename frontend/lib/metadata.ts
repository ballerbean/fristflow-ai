import type { Metadata } from "next";
import type { Article } from "@/lib/api";
import { siteUrl } from "@/lib/site-url";

export const SITE_NAME = "Bean";
export const SITE_DESCRIPTION =
  "个人门户：简历、工作项目、学习记录、项目、AI 探索与英语学习，以及可复用的工具与作品。";

interface PageMetaInput {
  title: string;
  description: string;
  path: string;
  noindex?: boolean;
}

/** 普通页面 metadata：统一 title/description/canonical/OG/Twitter。 */
export function pageMetadata({
  title,
  description,
  path,
  noindex = false,
}: PageMetaInput): Metadata {
  const url = `${siteUrl()}${path}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      title,
      description,
      url,
      siteName: SITE_NAME,
      locale: "zh_CN",
    },
    twitter: { card: "summary", title, description },
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
  };
}

/** 从 Markdown 提取纯文本摘要；只用于 metadata，不参与正文渲染。 */
export function excerpt(markdown: string, limit = 160): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~]/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > limit ? `${plain.slice(0, limit)}…` : plain;
}

/** 文章详情 metadata：canonical + Open Graph article + 发布时间/标签。 */
export function articleMetadata(article: Article): Metadata {
  const description =
    article.summary.trim() || excerpt(article.content_md) || SITE_DESCRIPTION;
  const path = `/${article.category}/${encodeURIComponent(article.slug)}`;
  const url = `${siteUrl()}${path}`;
  return {
    title: article.title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "article",
      title: article.title,
      description,
      url,
      siteName: SITE_NAME,
      locale: "zh_CN",
      publishedTime: article.published_at ?? undefined,
      modifiedTime: article.updated_at,
      tags: article.tags.map((tag) => tag.name),
    },
    twitter: { card: "summary", title: article.title, description },
  };
}
