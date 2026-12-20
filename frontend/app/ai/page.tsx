import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import { fetchArticles } from "@/lib/api";
import ArticleRow from "@/components/ArticleRow";
import EmptyState from "@/components/EmptyState";
import Pagination from "@/components/Pagination";
import { CATEGORY_META, categoryChapter } from "@/lib/content";
import { pageMetadata } from "@/lib/metadata";
import { WORKS } from "@/lib/works";

export const metadata: Metadata = pageMetadata({
  title: CATEGORY_META.ai.label,
  description: CATEGORY_META.ai.description,
  path: "/ai",
});

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { page = "1" } = await searchParams;
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const articles = await fetchArticles({
    category: "ai",
    kind: "article",
    page: pageNum,
    pageSize: 10,
  }).catch(() => null);

  const articleItems = articles?.items ?? [];
  const meta = CATEGORY_META.ai;
  /** 放宽为 string，避免字面量真值判断把 meta 收窄成 never。 */
  const overview: string = meta.overview;
  const { no, tone } = categoryChapter("ai");

  return (
    <div className="page">
      <div className="container">
        <section className="category-hero">
          <p
            aria-hidden="true"
            className="category-hero__number u-enter-item"
            style={{ color: `var(--chapter-${tone})`, "--i": 0 } as CSSProperties}
          >
            {no}
          </p>
          <p
            className="category-hero__label u-label-latin u-enter-item"
            style={{ "--i": 1 } as CSSProperties}
          >
            {meta.latin}
          </p>
          <h1
            className="category-hero__title u-chapter u-enter-item"
            style={{ "--i": 2 } as CSSProperties}
          >
            {meta.label}
          </h1>
          <p
            className="category-hero__lead u-enter-item"
            style={{ "--i": 3 } as CSSProperties}
          >
            {overview || meta.description}
          </p>
        </section>

        <section
          aria-labelledby="ai-articles-title"
          className="ai-section category-archive"
        >
          <div className="ai-section__header">
            <h2 className="ai-section__title" id="ai-articles-title">
              文章
            </h2>
            <p className="ai-section__description">按发布时间排列的实践记录与方法沉淀。</p>
          </div>
          {articles === null ? (
            <EmptyState
              actionHref="/ai"
              actionLabel="重试"
              description="请检查服务是否启动，或稍后重试。"
              title="内容暂时无法读取"
            />
          ) : articleItems.length > 0 ? (
            <>
              <div className="article-list">
                {articleItems.map((article, index) => (
                  <ArticleRow article={article} key={article.id} revealIndex={index % 8} />
                ))}
              </div>
              {articles && (
                <Pagination
                  basePath="/ai"
                  page={articles.page}
                  pageSize={articles.page_size}
                  total={articles.total}
                />
              )}
            </>
          ) : (
            <EmptyState
              actionHref="/"
              actionLabel="返回首页"
              description="文章发布后会按时间出现在这里。"
              title="暂无公开文章"
            />
          )}
        </section>

        {/* X 精选与 SAP 知识专题属知识区，作品清单属实验室区：
            这里不再重复聚合，只留一个去 AI 作品页的入口。
            后端 kind=artifact 只是作品卡镜像（见 lib/works.ts），
            不再在本页另渲染一份作品墙。 */}
        <section aria-labelledby="ai-works-title" className="ai-section">
          <div className="ai-section__header">
            <h2 className="ai-section__title" id="ai-works-title">
              AI 作品
            </h2>
            <p className="ai-section__description">
              {WORKS.length} 件可以直接打开的交互作品统一收在作品页：SAP 后勤知识图谱 ·
              SAP 小镇、主数据体检、BOM 展开、方法论与工具。
              <Link href="/ai/works">进入 AI 作品 →</Link>
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
