import type { Metadata } from "next";
import { apiGet, type Article, type Paginated } from "@/lib/api";
import ArticleRow from "@/components/ArticleRow";
import EmptyState from "@/components/EmptyState";
import Pagination from "@/components/Pagination";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "搜索",
  description: "在当前公开内容中查找文章标题、摘要、正文与标签。",
  path: "/search",
  noindex: true,
});

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const { q = "", page = "1" } = await searchParams;
  const keyword = q.trim();
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  let data: Paginated<Article> | null = null;
  if (keyword) {
    try {
      data = await apiGet<Paginated<Article>>(
        `/search?q=${encodeURIComponent(keyword)}&page=${pageNum}&page_size=10`,
      );
    } catch {
      data = null;
    }
  }

  return (
    <div className="page">
      <div className="container">
        <header className="page-header">
          <p className="eyebrow">SEARCH / ARCHIVE</p>
          <h1 className="page-title">搜索</h1>
          <p className="page-description">在当前公开内容中查找文章标题、摘要、正文与标签。</p>
        </header>

        <form className="search-form" method="GET" action="/search">
          <label className="search-form__label" htmlFor="site-search">搜索关键词</label>
          <div className="search-form__row">
            <input
              id="site-search"
              name="q"
              placeholder="输入关键词，例如 Django、索引、阅读…"
              type="search"
              defaultValue={keyword}
            />
            <button type="submit">搜索</button>
          </div>
        </form>

        {keyword && data && data.total > 0 && data.items.length > 0 && (
          <>
            <p className="search-status">
              找到 <strong>{data.total}</strong> 条与「{keyword}」相关的结果
              {data.items.length > 0 && (
                <>
                  （第 {(data.page - 1) * data.page_size + 1}–
                  {(data.page - 1) * data.page_size + data.items.length} 条）
                </>
              )}
            </p>
            <div className="article-list">
              {data.items.map((article) => (
                <ArticleRow article={article} key={article.id} />
              ))}
            </div>
            <Pagination
              basePath="/search"
              page={data.page}
              pageSize={data.page_size}
              query={{ q: keyword }}
              total={data.total}
            />
          </>
        )}

        {keyword && data && data.total > 0 && data.items.length === 0 && (
          <EmptyState
            actionHref={`/search?q=${encodeURIComponent(keyword)}`}
            actionLabel="回到第一页"
            description="页码超出了结果范围，回到第一页继续浏览。"
            title="这一页没有结果"
          />
        )}

        {keyword && data && data.total === 0 && (
          <EmptyState
            description="换一个更短或更常见的关键词再试一次。"
            title={`没有找到与「${keyword}」相关的文章`}
          />
        )}

        {keyword && !data && (
          <EmptyState
            actionHref="/"
            actionLabel="返回首页"
            description="搜索服务暂时不可用，请稍后重试。"
            title="搜索暂时不可用"
          />
        )}

        {!keyword && (
          <EmptyState
            description="可以搜索标题、摘要、正文或标签中的关键词。"
            title="输入关键词开始搜索"
          />
        )}
      </div>
    </div>
  );
}
