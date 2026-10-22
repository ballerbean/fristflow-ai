/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import type { Article } from "@/lib/api";
import { articleHref, CATEGORY_META, formatDate } from "@/lib/content";

export default function ArticleRow({ article }: { article: Article }) {
  const category = CATEGORY_META[article.category];

  return (
    <article className="article-row">
      <Link className="article-row__link" href={articleHref(article)}>
        <div className="article-row__media">
          {article.cover_image ? (
            <img alt={article.title} loading="lazy" src={article.cover_image} />
          ) : (
            <span className="article-row__placeholder" aria-hidden="true">
              {category.short}
            </span>
          )}
        </div>
        <div className="article-row__content">
          <div className="article-row__meta">
            <span className="article-row__category">{category.label}</span>
            <time className="article-row__date" dateTime={article.published_at ?? undefined}>
              {formatDate(article.published_at)}
            </time>
            <span>{article.reading_minutes} 分钟阅读</span>
          </div>
          <h2 className="article-row__title">{article.title}</h2>
          {article.summary && <p className="article-row__summary">{article.summary}</p>}
        </div>
        <span className="article-row__aside" aria-hidden="true">
          <span>阅读</span>
          <span className="article-row__arrow">↗</span>
        </span>
      </Link>
    </article>
  );
}
