/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import type { Article } from "@/lib/api";
import { articleHref, CATEGORY_META, formatDate } from "@/lib/content";

export type ArticleCardVariant = "default" | "featured";

interface Props {
  article: Article;
  variant?: ArticleCardVariant;
}

export default function ArticleCard({ article, variant = "default" }: Props) {
  const category = CATEGORY_META[article.category];
  const date = formatDate(article.published_at);

  return (
    <article className={`article-card article-card--${variant}`}>
      <Link className="article-card__link" href={articleHref(article)}>
        <div className="article-card__media">
          {article.cover_image ? (
            <img
              alt={article.title}
              loading={variant === "featured" ? "eager" : "lazy"}
              src={article.cover_image}
            />
          ) : (
            <div className="article-card__placeholder" aria-hidden="true">
              <span>{category.short}</span>
            </div>
          )}
        </div>
        <div className="article-card__body">
          <span className="article-card__category u-label-cjk">{category.label}</span>
          <h3 className="article-card__title">{article.title}</h3>
          {article.summary && <p className="article-card__summary">{article.summary}</p>}
          <div className="article-card__meta">
            <time dateTime={article.published_at ?? undefined}>{date}</time>
            <span>{article.reading_minutes} 分钟阅读</span>
          </div>
        </div>
      </Link>
    </article>
  );
}
