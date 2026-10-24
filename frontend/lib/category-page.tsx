import type { Article, Paginated } from "@/lib/api";
import ArticleRow from "@/components/ArticleRow";
import EmptyState from "@/components/EmptyState";
import Pagination from "@/components/Pagination";
import { CATEGORY_META } from "@/lib/content";

interface Props {
  category: Article["category"];
  title: string;
  data: Paginated<Article> | null;
}

export default function CategoryListPage({ category, title, data }: Props) {
  const description = CATEGORY_META[category].description;
  const articles = data?.items ?? [];

  return (
    <div className="page">
      <div className="container">
        <header className="page-header">
          <p className="eyebrow">{category.toUpperCase()} / ARCHIVE</p>
          <h1 className="page-title">{title}</h1>
          <p className="page-description">{description}</p>
        </header>

        <section className="category-overview">
          <p className="category-overview__label u-label-cjk">关于本分类</p>
          <p className="category-overview__text">{CATEGORY_META[category].overview}</p>
        </section>

        {articles.length > 0 ? (
          <>
            <div className="article-list">
              {articles.map((article) => (
                <ArticleRow article={article} key={article.id} />
              ))}
            </div>
            {data && (
              <Pagination
                basePath={`/${category}`}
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
      </div>
    </div>
  );
}
