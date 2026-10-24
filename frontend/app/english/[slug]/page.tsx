import { notFound } from "next/navigation";
import { apiGet, type Article } from "@/lib/api";
import ArticleDetail from "@/components/ArticleDetail";
import { decodeRouteSegment } from "@/lib/content";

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
  if (!article || article.category !== "english") notFound();

  return <ArticleDetail article={article} />;
}
