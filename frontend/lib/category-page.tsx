import type { CSSProperties } from "react";
import Link from "next/link";
import type { Article, Paginated } from "@/lib/api";
import ArticleRow from "@/components/ArticleRow";
import EmptyState from "@/components/EmptyState";
import Pagination from "@/components/Pagination";
import { CATEGORY_META, categoryChapter } from "@/lib/content";

export interface CategorySubTab {
  href: string;
  label: string;
  latin: string;
  active?: boolean;
}

interface Props {
  category: Article["category"];
  title: string;
  data: Paginated<Article> | null;
  subTabs?: CategorySubTab[];
}

export default function CategoryListPage({ category, title, data, subTabs }: Props) {
  const meta = CATEGORY_META[category];
  /** 放宽为 string，避免字面量真值判断把 meta 收窄成 never。 */
  const overview: string = meta.overview;
  const { no, tone } = categoryChapter(category);
  const isError = data === null;
  const articles = data?.items ?? [];
  const total = data?.total ?? 0;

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
            {title}
          </h1>
          <p
            className="category-hero__lead u-enter-item"
            style={{ "--i": 3 } as CSSProperties}
          >
            {overview || meta.description}
          </p>

          {subTabs && subTabs.length > 0 && (
            <nav
              aria-label={`${title}二级目录`}
              className="project-tabs"
              style={{ "--project-tone": `var(--chapter-${tone})` } as CSSProperties}
            >
              {subTabs.map((tab) => (
                <Link
                  aria-current={tab.active ? "page" : undefined}
                  className="project-tabs__link"
                  href={tab.href}
                  key={tab.href}
                >
                  <span className="project-tabs__label">{tab.label}</span>
                  <span aria-hidden="true" className="project-tabs__latin u-label-latin">
                    {tab.latin}
                  </span>
                </Link>
              ))}
            </nav>
          )}
        </section>

        <section className="category-archive">
          <div className="category-archive__head">
            <p className="category-archive__label u-label-latin">
              THE ARCHIVE <span className="category-archive__zh">这个分类的内容</span>
            </p>
            <span className="category-archive__count u-meta">
              {isError ? "—" : `${total} 篇`}
            </span>
          </div>

          {isError ? (
            <EmptyState
              actionHref={`/${category}`}
              actionLabel="重试"
              description="请检查服务是否启动，或稍后重试。"
              title="内容暂时无法读取"
            />
          ) : articles.length > 0 ? (
            <>
              <div className="article-list">
                {articles.map((article, index) => (
                  <ArticleRow
                    article={article}
                    hideCategory
                    key={article.id}
                    revealIndex={index % 8}
                  />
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
