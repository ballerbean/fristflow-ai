import type { Metadata } from "next";
import type { Article } from "@/lib/api";
import { siteUrl } from "@/lib/site-url";

export const SITE_NAME = "Bean";
export const SITE_DESCRIPTION =
  "SAP 后勤顾问的个人门户：MM 采购与库存、SD/QM/WM·EWM 集成图谱、AI 自动化作品、学习记录与英语学习。";

/** OG 图地址：/og 路由按标题即时生成 1200×630 分享图。 */
export function ogImageUrl(title: string, kicker: string): string {
  const params = new URLSearchParams({ title, kicker });
  return `${siteUrl()}/og?${params.toString()}`;
}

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
  const image = ogImageUrl(title, SITE_NAME.toUpperCase());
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
      images: [{ url: image, width: 1200, height: 630, alt: title }],
    },
    twitter: { card: "summary_large_image", title, description, images: [image] },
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
  const image = article.cover_image
    ? /^https?:\/\//i.test(article.cover_image)
      ? article.cover_image
      : `${siteUrl()}${article.cover_image.startsWith("/") ? article.cover_image : `/${article.cover_image}`}`
    : ogImageUrl(article.title, article.category.toUpperCase());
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
      images: [{ url: image, width: 1200, height: 630, alt: article.title }],
    },
    twitter: {
      card: "summary_large_image",
      title: article.title,
      description,
      images: [image],
    },
  };
}
