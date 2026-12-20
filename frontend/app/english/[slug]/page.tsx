import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { ApiError, apiGet, type Article } from "@/lib/api";
import ArticleDetail from "@/components/ArticleDetail";
import LessonDetail, { type LessonNavItem } from "@/components/LessonDetail";
import { articlePageMetadata } from "@/lib/article-page-meta";
import { decodeRouteSegment } from "@/lib/content";
import {
  fetchEnglishCourses,
  fetchEnglishLessons,
  fetchLessonScript,
} from "@/lib/english-api";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug: rawSlug } = await params;
  return articlePageMetadata(decodeRouteSegment(rawSlug), "english");
}

/** 课次条目 → 翻页条数据；只带渲染需要的字段。 */
function toNavItem(item: {
  slug: string;
  title: string;
  lesson_no: number;
  lesson_end: number;
  title_en: string;
}): LessonNavItem {
  return {
    slug: item.slug,
    title: item.title,
    lesson_no: item.lesson_no,
    lesson_end: item.lesson_end,
    title_en: item.title_en,
  };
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
  if (!article || article.category !== "english") notFound();

  // 课程笔记：取同册课次索引算出上一课/下一课，并解析教材名。
  if (article.kind === "lesson") {
    const book = article.meta?.book ?? "";
    // 课文原文与译文是版权内容：带登录态才走私有接口，未登录只能读到公开过的那部分。
    const sessionId = (await cookies()).get("sessionid")?.value;
    const [lessons, courses, script] = await Promise.all([
      fetchEnglishLessons(book || undefined).catch(() => null),
      fetchEnglishCourses().catch(() => null),
      fetchLessonScript(article.slug, sessionId).catch(() => null),
    ]);
    const items = lessons?.items ?? [];
    const index = items.findIndex((item) => item.slug === article.slug);
    const hasScript = index >= 0 ? Boolean(items[index].has_script) : false;
    const bookLabel =
      courses?.books.find((entry) => entry.book === book)?.label || "课程笔记";
    return (
      <LessonDetail
        article={article}
        bookLabel={bookLabel}
        prev={index > 0 ? toNavItem(items[index - 1]) : null}
        next={index >= 0 && index < items.length - 1 ? toNavItem(items[index + 1]) : null}
        script={script}
        hasScript={hasScript}
      />
    );
  }

  return <ArticleDetail article={article} />;
}
