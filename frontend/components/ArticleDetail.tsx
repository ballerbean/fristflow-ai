import Link from "next/link";
import type { Article } from "@/lib/api";
import { CATEGORY_META, extractHeadings, formatDate } from "@/lib/content";
import Prose from "@/components/Prose";
import TagPill from "@/components/TagPill";

export default function ArticleDetail({ article }: { article: Article }) {
  const category = CATEGORY_META[article.category];
  const headings = extractHeadings(article.content_md);

  return (
    <div className="article-detail">
      <div className="container article-detail__inner">
        <Link className="back-link" href={`/${article.category}`}>
          <span aria-hidden="true">←</span> 返回{category.label}
        </Link>

        <header className="article-detail__header">
          <p className="eyebrow">{category.label}</p>
          <h1 className="article-detail__title">{article.title}</h1>
          <div className="article-detail__meta">
            <time dateTime={article.published_at ?? undefined}>
              {formatDate(article.published_at)}
            </time>
            <span aria-hidden="true">·</span>
            <span>约 {article.reading_minutes} 分钟阅读</span>
          </div>
        </header>

        {headings.length > 0 && (
          <details className="article-toc">
            <summary>
              <span>目录</span>
              <span className="article-toc__count">{headings.length} 节</span>
            </summary>
            <ol className="article-toc__list">
              {headings.map((heading) => (
                <li
                  className={`article-toc__item article-toc__item--${heading.level}`}
                  key={heading.id}
                >
                  <a className="article-toc__link" href={`#${heading.id}`}>
                    {heading.text}
                  </a>
                </li>
              ))}
            </ol>
          </details>
        )}

        <div className="article-detail__body">
          <Prose content={article.content_md} />
        </div>

        {article.tags.length > 0 && (
          <div className="article-detail__tags">
            <span className="article-detail__tags-label">标签</span>
            {article.tags.map((tag) => (
              <TagPill key={tag.slug} name={tag.name} slug={tag.slug} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
