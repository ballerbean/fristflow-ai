import { apiGet, type Article, type Paginated } from "@/lib/api";
import ArticleRow from "@/components/ArticleRow";
import EmptyState from "@/components/EmptyState";

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q = "" } = await searchParams;
  const keyword = q.trim();
  let data: Paginated<Article> | null = null;
  if (keyword) {
    try {
      data = await apiGet<Paginated<Article>>(`/search?q=${encodeURIComponent(keyword)}`);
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
          <p className="page-description">在当前公开内容中查找文章标题、摘要与正文。</p>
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

        {keyword && data && data.total > 0 && (
          <>
            <p className="search-status">
              找到 <strong>{data.total}</strong> 条与「{keyword}」相关的结果
            </p>
            <div className="article-list">
              {data.items.map((article) => (
                <ArticleRow article={article} key={article.id} />
              ))}
            </div>
          </>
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
