import type { Metadata } from "next";
import { apiGet, type Article, type Paginated } from "@/lib/api";
import ArticleRow from "@/components/ArticleRow";
import EmptyState from "@/components/EmptyState";
import Pagination from "@/components/Pagination";
import { decodeRouteSegment } from "@/lib/content";
import { pageMetadata } from "@/lib/metadata";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tag: string }>;
}): Promise<Metadata> {
  const { tag: rawTag } = await params;
  const tag = decodeRouteSegment(rawTag);
  return pageMetadata({
    title: `标签：${tag}`,
    description: `与「${tag}」相关的公开文章与记录。`,
    path: `/tags/${encodeURIComponent(tag)}`,
  });
}

export default async function TagPage({
  params,
  searchParams,
}: {
  params: Promise<{ tag: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { tag: rawTag } = await params;
  const tag = decodeRouteSegment(rawTag);
  const { page = "1" } = await searchParams;
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const qs = new URLSearchParams({ tag, page: String(pageNum), page_size: "20" });
  let data: Paginated<Article> | null = null;
  try {
    data = await apiGet<Paginated<Article>>(`/articles?${qs.toString()}`);
  } catch {
    data = null;
  }
  const articles = data?.items ?? [];

  return (
    <div className="page">
      <div className="container">
        <header className="page-header">
          <p className="eyebrow">TAG / COLLECTION</p>
          <h1 className="page-title">标签：{tag}</h1>
          <p className="page-description">与「{tag}」相关的公开文章与记录。</p>
        </header>

        {data === null ? (
          <EmptyState
            actionHref={`/tags/${encodeURIComponent(tag)}`}
            actionLabel="重试"
            description="请检查服务是否启动，或稍后重试。"
            title="内容暂时无法读取"
          />
        ) : articles.length > 0 ? (
          <>
            <div className="article-list">
              {articles.map((article) => (
                <ArticleRow article={article} key={article.id} />
              ))}
            </div>
            {data && (
              <Pagination
                basePath={`/tags/${tag}`}
                page={data.page}
                pageSize={data.page_size}
                total={data.total}
              />
            )}
          </>
        ) : (
          <EmptyState
            actionHref="/tags"
            actionLabel="浏览全部标签"
            description="该标签下暂时没有公开内容。"
            title="暂无相关内容"
          />
        )}
      </div>
    </div>
  );
}
