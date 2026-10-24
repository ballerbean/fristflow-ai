import type { Metadata } from "next";
import { fetchArticles } from "@/lib/api";
import ArticleRow from "@/components/ArticleRow";
import ArtifactGrid from "@/components/ArtifactGrid";
import EmptyState from "@/components/EmptyState";
import Pagination from "@/components/Pagination";
import { CATEGORY_META } from "@/lib/content";

export const metadata: Metadata = {
  title: "AI 探索",
  description: "AI 相关的实践文章、工具与作品。",
};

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

  return (
    <div className="page">
      <div className="container">
        <header className="page-header">
          <p className="eyebrow">AI / EXPLORATIONS</p>
          <h1 className="page-title">AI 探索</h1>
          <p className="page-description">
            记录 AI 相关的实践与思考，也把做出来的工具、演示与图片整理成可浏览的作品集。
          </p>
        </header>

        <section className="category-overview">
          <p className="category-overview__label u-label-cjk">关于本分类</p>
          <p className="category-overview__text">{CATEGORY_META.ai.overview}</p>
        </section>

        <section aria-labelledby="ai-articles-title" className="ai-section">
          <div className="ai-section__header">
            <h2 className="ai-section__title" id="ai-articles-title">
              文章
            </h2>
            <p className="ai-section__description">按发布时间排列的实践记录与方法沉淀。</p>
          </div>
          {articleItems.length > 0 ? (
            <>
              <div className="article-list">
                {articleItems.map((article) => (
                  <ArticleRow article={article} key={article.id} />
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

        <section aria-labelledby="ai-artifacts-title" className="ai-section">
          <div className="ai-section__header">
            <h2 className="ai-section__title" id="ai-artifacts-title">
              作品集
            </h2>
            <p className="ai-section__description">可以直接打开的工具、可交互的演示与图片记录。</p>
          </div>
          {artifactItems.length > 0 ? (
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
