import Link from "next/link";
import type { CSSProperties } from "react";
import type { Article } from "@/lib/api";
import { CATEGORY_META, extractHeadings, formatDate } from "@/lib/content";
import ArticleReadingChrome from "@/components/ArticleReadingChrome";
import BackToTop from "@/components/BackToTop";
import ArticleRow from "@/components/ArticleRow";
import Prose from "@/components/Prose";
import TagPill from "@/components/TagPill";

export default function ArticleDetail({ article }: { article: Article }) {
  const category = CATEGORY_META[article.category];
  const headings = extractHeadings(article.content_md);
  const related = article.related ?? [];

  return (
    <div className="article-detail" id="article-top">
      <ArticleReadingChrome headings={headings} />
      <BackToTop />
      <div className="container article-detail__inner">
        <div className="article-detail__main">
          <nav aria-label="面包屑导航" className="article-breadcrumb">
            <Link className="article-breadcrumb__link" href="/">
              首页
            </Link>
            <span aria-hidden="true" className="article-breadcrumb__sep">
              /
            </span>
            <Link className="article-breadcrumb__link" href={`/${article.category}`}>
              {category.label}
            </Link>
            <span aria-hidden="true" className="article-breadcrumb__sep">
              /
            </span>
            <span aria-current="page" className="article-breadcrumb__current">
              正文
            </span>
          </nav>

          <header className="article-detail__header">
            <p className="article-detail__latin u-label-latin">{category.latin}</p>
            <h1
              className="article-detail__title u-enter-item"
              style={{ "--i": 0 } as CSSProperties}
            >
              {article.title}
            </h1>

            <dl
              className="article-meta-bar u-enter-item"
              style={{ "--i": 1 } as CSSProperties}
            >
              <div className="article-meta-bar__item">
                <dt className="article-meta-bar__label">发布</dt>
                <dd className="article-meta-bar__value">
                  <time dateTime={article.published_at ?? undefined}>
                    {formatDate(article.published_at)}
                  </time>
                </dd>
              </div>
              <div className="article-meta-bar__item">
                <dt className="article-meta-bar__label">阅读</dt>
                <dd className="article-meta-bar__value">约 {article.reading_minutes} 分钟</dd>
              </div>
              {headings.length > 0 && (
                <div className="article-meta-bar__item">
                  <dt className="article-meta-bar__label">结构</dt>
                  <dd className="article-meta-bar__value">{headings.length} 节</dd>
                </div>
              )}
            </dl>

            {article.summary && (
              <p
                className="article-detail__lead u-enter-item"
                style={{ "--i": 2 } as CSSProperties}
              >
                {article.summary}
              </p>
            )}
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

          {/* 正文整块淡入上移，不套 .u-reveal 滚动时间轴避免长文首屏半透明。 */}
          <div
            className="article-detail__body u-enter-item"
            style={{ "--i": 2 } as CSSProperties}
          >
            <Prose content={article.content_md} />
          </div>

          {article.tags.length > 0 && (
            <div className="article-detail__tags">
              <span className="article-detail__tags-label">标签</span>
              <div className="article-detail__tags-list">
                {article.tags.map((tag) => (
                  <TagPill key={tag.slug} name={tag.name} slug={tag.slug} />
                ))}
              </div>
            </div>
          )}

          {related.length > 0 && (
            <section className="article-detail__related" aria-labelledby="article-related-title">
              <div className="article-detail__related-head">
                <p className="article-detail__related-latin u-label-latin">RELATED READING</p>
                <h2 className="article-detail__related-title" id="article-related-title">
                  相关文章
                </h2>
              </div>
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
            <a className="article-toc-rail__top" href="#article-top">
              ↑ 回到顶部
            </a>
          </nav>
        )}
      </div>
    </div>
  );
}
