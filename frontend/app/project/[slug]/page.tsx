import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { apiGet, type Article } from "@/lib/api";
import ArticleDetail from "@/components/ArticleDetail";
import { articlePageMetadata } from "@/lib/article-page-meta";
import { decodeRouteSegment } from "@/lib/content";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug: rawSlug } = await params;
  return articlePageMetadata(decodeRouteSegment(rawSlug), "project");
}

export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug: rawSlug } = await params;
  const slug = decodeRouteSegment(rawSlug);
  let article: Article | null = null;
  try {
    article = await apiGet<Article>(`/articles/${encodeURIComponent(slug)}`);
  } catch {
    article = null;
  }
  if (!article || article.category !== "project") notFound();

  return <ArticleDetail article={article} />;
}
