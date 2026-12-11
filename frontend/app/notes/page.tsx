import type { Metadata } from "next";
import { apiGet, type Article, type Paginated } from "@/lib/api";
import CategoryListPage from "@/lib/category-page";
import { CATEGORY_META } from "@/lib/content";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: CATEGORY_META.notes.label,
  description: CATEGORY_META.notes.description,
  path: "/notes",
});

const NOTES_SUBTABS = [
  { href: "/notes", label: "学习笔记", latin: "NOTES", active: true },
  { href: "/ai", label: "AI 思考", latin: "AI" },
  { href: "/english", label: "英语课次", latin: "ENGLISH" },
];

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
      `/articles?category=notes&page=${pageNum}&page_size=10`,
    );
  } catch {
    data = null;
  }
  return <CategoryListPage category="notes" data={data} subTabs={NOTES_SUBTABS} title="记录" />;
}
