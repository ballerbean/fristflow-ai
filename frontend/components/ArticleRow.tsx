import Link from "next/link";
import type { ArticleTeaser } from "@/lib/api";
import { articleHref, CATEGORY_META, formatDate } from "@/lib/content";

export default function ArticleRow({ article }: { article: ArticleTeaser }) {
  const category = CATEGORY_META[article.category];

  return (
    <article className="article-row">
      <Link className="article-row__link" href={articleHref(article)}>
        <div className="article-row__content">
          <div className="article-row__meta">
            <span className="article-row__category u-label-cjk">{category.label}</span>
            <span>{article.reading_minutes} 分钟阅读</span>
          </div>
          <h2 className="article-row__title">{article.title}</h2>
          {article.summary && <p className="article-row__summary">{article.summary}</p>}
        </div>
        <div className="article-row__aside">
          <time className="article-row__date" dateTime={article.published_at ?? undefined}>
            {formatDate(article.published_at)}
          </time>
          <span className="article-row__arrow" aria-hidden="true">
            ↗
          </span>
        </div>
      </Link>
    </article>
  );
}
