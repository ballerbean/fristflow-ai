import { apiGet, type Article, type Paginated } from "@/lib/api";
import CategoryListPage from "@/lib/category-page";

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
      `/articles?category=project&page=${pageNum}&page_size=10`,
    );
  } catch {
    data = null;
  }
  return <CategoryListPage category="project" data={data} title="项目" />;
}
