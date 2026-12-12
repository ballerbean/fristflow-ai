import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import { fetchArticles } from "@/lib/api";
import ArticleRow from "@/components/ArticleRow";
import ArtifactGrid from "@/components/ArtifactGrid";
import EmptyState from "@/components/EmptyState";
import Pagination from "@/components/Pagination";
import { CATEGORY_META, categoryChapter } from "@/lib/content";
import { pageMetadata } from "@/lib/metadata";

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
  const [articles, artifacts] = await Promise.all([
    fetchArticles({ category: "ai", kind: "article", page: pageNum, pageSize: 10 }).catch(
      () => null,
    ),
    fetchArticles({ category: "ai", kind: "artifact", pageSize: 50 }).catch(() => null),
  ]);

  const articleItems = articles?.items ?? [];
  const artifactItems = artifacts?.items ?? [];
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

        <section aria-labelledby="ai-xpicks-title" className="ai-section">
          <div className="ai-section__header">
            <h2 className="ai-section__title" id="ai-xpicks-title">
              X 精选
            </h2>
            <p className="ai-section__description">
              从 X 抓取、核实原文后整理的方法论与案例：供应链与企业软件、FDE 与企业落地、
              Agent 工程、独立开发。
              <Link href="/ai/x-picks">进入 X 精选 →</Link>
            </p>
          </div>
        </section>

        <section aria-labelledby="ai-sapknow-title" className="ai-section">
          <div className="ai-section__header">
            <h2 className="ai-section__title" id="ai-sapknow-title">
              SAP 知识专题
            </h2>
            <p className="ai-section__description">
              从 SAP Community 精选整理的 MM / WM / QM 知识：业务场景、系统操作与
              行业解决方案，与 SAP MM 知识图谱互相印证。
              <Link href="/ai/sap-knowledge">进入 SAP 知识专题 →</Link>
            </p>
          </div>
        </section>

        <section aria-labelledby="ai-artifacts-title" className="ai-section">
          <div className="ai-section__header">
            <h2 className="ai-section__title" id="ai-artifacts-title">
              作品集
            </h2>
            <p className="ai-section__description">可以直接打开的工具、可交互的演示与图片记录。</p>
          </div>
          {artifacts === null ? (
            <EmptyState
              actionHref="/ai"
              actionLabel="重试"
              description="请检查服务是否启动，或稍后重试。"
              title="内容暂时无法读取"
            />
          ) : artifactItems.length > 0 ? (
            <ArtifactGrid articles={artifactItems} />
          ) : (
            <EmptyState
              description="作品发布后会出现在这里。"
              title="暂无公开作品"
            />
          )}
        </section>
      </div>
    </div>
  );
}
