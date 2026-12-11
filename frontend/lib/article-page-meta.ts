import type { Metadata } from "next";
import { apiGet, type Article } from "@/lib/api";
import { articleMetadata } from "@/lib/metadata";

/**
 * 详情页 metadata：与页面各自取一次文章。
 * 个人站规模下可接受；若 TTFB 明显变差，后续用 React cache() 合并两次取数。
 */
export async function articlePageMetadata(
  slug: string,
  category: Article["category"],
): Promise<Metadata> {
  try {
    const article = await apiGet<Article>(`/articles/${encodeURIComponent(slug)}`);
    if (article.category !== category) return {};
    return articleMetadata(article);
  } catch {
    return {};
  }
}
