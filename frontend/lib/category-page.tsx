import type { Article, Paginated } from "@/lib/api";
import ArticleRow from "@/components/ArticleRow";
import EmptyState from "@/components/EmptyState";
import Pagination from "@/components/Pagination";
import { CATEGORY_META, categoryChapter } from "@/lib/content";

interface Props {
  category: Article["category"];
  title: string;
  data: Paginated<Article> | null;
}

export default function CategoryListPage({ category, title, data }: Props) {
  const meta = CATEGORY_META[category];
  /** 放宽为 string，避免字面量真值判断把 meta 收窄成 never。 */
  const overview: string = meta.overview;
  const { no, tone } = categoryChapter(category);
  const articles = data?.items ?? [];
  const total = data?.total ?? 0;

  return (
    <div className="page">
      <div className="container">
        <section className="category-hero">
          <p
            aria-hidden="true"
            className="category-hero__number"
            style={{ color: `var(--chapter-${tone})` }}
          >
            {no}
          </p>
          <p className="category-hero__label u-label-latin">{meta.latin}</p>
          <h1 className="category-hero__title u-chapter">{title}</h1>
          <p className="category-hero__lead">{overview || meta.description}</p>
        </section>

        <section className="category-archive">
          <div className="category-archive__head">
            <p className="category-archive__label u-label-latin">
              THE ARCHIVE <span className="category-archive__zh">这个分类的内容</span>
            </p>
            <span className="category-archive__count u-meta">{total} 篇</span>
          </div>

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
        </section>
      </div>
    </div>
  );
}
