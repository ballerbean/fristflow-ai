import Link from "next/link";
import type { CSSProperties } from "react";
import type { ArticleTeaser } from "@/lib/api";
import { articleHref, CATEGORY_META, formatDate } from "@/lib/content";

interface Props {
  article: ArticleTeaser;
  /**
   * 列表揭示序号：数字（调用方传 i % 8）→ u-reveal-item 错峰；不传 → u-reveal 整块揭示；
   * 传 null → 不加动效（文章详情的相关阅读不参与揭示）。
   */
  revealIndex?: number | null;
  /** 在单分类归档页中隐藏重复的分类标签。 */
  hideCategory?: boolean;
}

export default function ArticleRow({ article, revealIndex, hideCategory = false }: Props) {
  const category = CATEGORY_META[article.category];
  // 动效挂在链接层而非 .article-row 根：根元素承担 hover 位移，动画的 fill-mode
  // 会覆盖同一元素上的 hover transform（M02 的 2px 抬升会失效）。
  const revealClass =
    revealIndex === null ? "" : revealIndex === undefined ? " u-reveal" : " u-reveal-item";
  const revealStyle =
    typeof revealIndex === "number" ? ({ "--i": revealIndex } as CSSProperties) : undefined;

  return (
    <article className="article-row">
      <Link
        className={`article-row__link${revealClass}`}
        href={articleHref(article)}
        style={revealStyle}
      >
        <div className="article-row__content">
          <div className="article-row__meta">
            {!hideCategory && (
              <span className="article-row__category u-label-cjk">{category.label}</span>
            )}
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
            →
          </span>
        </div>
      </Link>
    </article>
  );
}
