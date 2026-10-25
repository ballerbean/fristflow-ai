import Link from "next/link";
import type { CSSProperties } from "react";
import type { Article } from "@/lib/api";
import { CATEGORY_META, extractHeadings, formatDate } from "@/lib/content";
import ArticleRow from "@/components/ArticleRow";
import Prose from "@/components/Prose";
import TagPill from "@/components/TagPill";

export default function ArticleDetail({ article }: { article: Article }) {
  const category = CATEGORY_META[article.category];
  const headings = extractHeadings(article.content_md);
  const related = article.related ?? [];

  return (
    <div className="article-detail">
      <div className="container article-detail__inner">
        <div className="article-detail__main">
          <Link className="back-link" href={`/${article.category}`}>
            <span aria-hidden="true">←</span> 返回{category.label}
          </Link>

          <header className="article-detail__header">
            <p className="eyebrow">{category.label}</p>
            <h1
              className="article-detail__title u-enter-item"
              style={{ "--i": 0 } as CSSProperties}
            >
              {article.title}
            </h1>
            <div
              className="article-detail__meta u-enter-item"
              style={{ "--i": 1 } as CSSProperties}
            >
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

          {/* 正文整块淡入上移，作为页头之后的第三拍（--i: 2）。
              这里不用卡面写的 .u-reveal：正文是数千 px 的长块，滚动时间轴的行程是
              「视口高 + 块高」，加载时只走到 30–60% 进度，正文会呈半透明、要滚 800px 以上才实。
              正文顶部本就在首屏内，属「入场」而非「滚动揭示」，故改用同位移/同时长的时间轴入场。 */}
          <div
            className="article-detail__body u-enter-item"
            style={{ "--i": 2 } as CSSProperties}
          >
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

          {related.length > 0 && (
            <section className="article-detail__related" aria-labelledby="article-related-title">
              <h2 className="article-detail__related-title" id="article-related-title">
                相关文章
              </h2>
              <div className="article-detail__related-list">
                {related.map((item) => (
                  <ArticleRow article={item} key={item.slug} revealIndex={null} />
                ))}
              </div>
            </section>
          )}
        </div>

        {headings.length > 0 && (
          <nav className="article-toc-rail" aria-label="文章目录">
            <p aria-hidden="true" className="article-toc-rail__title">
              目录
            </p>
            <ol className="article-toc-rail__list">
              {headings.map((heading) => (
                <li
                  className={`article-toc-rail__item article-toc-rail__item--${heading.level}`}
                  key={heading.id}
                >
                  <a className="article-toc-rail__link" href={`#${heading.id}`}>
                    {heading.text}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        )}
      </div>
    </div>
  );
}
