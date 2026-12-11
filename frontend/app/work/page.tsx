import type { Metadata } from "next";
import { apiGet, type Article, type Paginated } from "@/lib/api";
import CategoryListPage from "@/lib/category-page";
import { CATEGORY_META } from "@/lib/content";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: CATEGORY_META.work.label,
  description: CATEGORY_META.work.description,
  path: "/work",
});

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { page = "1" } = await searchParams;
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  let data: Paginated<Article> | null = null;
  try {
    data = await apiGet<Paginated<Article>>(
      `/articles?category=work&page=${pageNum}&page_size=10`,
    );
  } catch {
    data = null;
  }
  return <CategoryListPage category="work" data={data} title="工作项目" />;
}
