import type { Metadata } from "next";
import { fetchArticles } from "@/lib/api";
import ArticleRow from "@/components/ArticleRow";
import EmptyState from "@/components/EmptyState";
import Pagination from "@/components/Pagination";
import { CATEGORY_META } from "@/lib/content";
import { pageMetadata } from "@/lib/metadata";
import ProjectHeader from "./project-header";

export const metadata: Metadata = pageMetadata({
  title: CATEGORY_META.project.label,
  description: CATEGORY_META.project.description,
  path: "/project",
});

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { page = "1" } = await searchParams;
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const data = await fetchArticles({
    category: "project",
    kind: "article",
    page: pageNum,
    pageSize: 10,
  }).catch(() => null);
  const articles = data?.items ?? [];

  return (
    <div className="page">
      <div className="container">
        <ProjectHeader active="articles" />

        <section className="category-archive">
          <div className="category-archive__head">
            <p className="category-archive__label u-label-latin">
              THE ARCHIVE <span className="category-archive__zh">这个分类的内容</span>
            </p>
            <span className="category-archive__count u-meta">
              {data === null ? "—" : `${data.total} 篇`}
            </span>
          </div>

          {data === null ? (
            <EmptyState
              actionHref="/project"
              actionLabel="重试"
              description="请检查服务是否启动，或稍后重试。"
              title="内容暂时无法读取"
            />
          ) : articles.length > 0 ? (
            <>
              <div className="article-list">
                {articles.map((article, index) => (
                  <ArticleRow article={article} key={article.id} revealIndex={index % 8} />
                ))}
              </div>
              {data && (
                <Pagination
                  basePath="/project"
                  page={data.page}
                  pageSize={data.page_size}
                  total={data.total}
                />
              )}
            </>
          ) : (
            <EmptyState
              actionHref="/"
              actionLabel="返回首页"
              description="内容发布后会按时间出现在这里。"
              title="暂无公开内容"
            />
          )}
        </section>
      </div>
    </div>
  );
}
