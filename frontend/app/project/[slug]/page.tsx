import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ApiError, apiGet, type Article } from "@/lib/api";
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
  } catch (error) {
    // 只有后端明确返回 404 才是「文章不存在」；后端宕机、5xx、网络错误
    // 重新抛出交给 error boundary，不能伪装成 404 让用户以为页面没了。
    if (!(error instanceof ApiError && error.status === 404)) throw error;
    article = null;
  }
  if (!article || article.category !== "project") notFound();

  return <ArticleDetail article={article} />;
}
