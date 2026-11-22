import Link from "next/link";
import type { CSSProperties } from "react";
import type { Article } from "@/lib/api";
import { CATEGORY_META, extractHeadings, formatDate } from "@/lib/content";
import { formatLessonNumber, type LessonScript } from "@/lib/english-api";
import Prose from "@/components/Prose";
import TagPill from "@/components/TagPill";
import styles from "./LessonDetail.module.css";

export interface LessonNavItem {
  slug: string;
  title: string;
  lesson_no: number;
  lesson_end: number;
  title_en: string;
}

interface LessonDetailProps {
  article: Article;
  /** 教材名，如「新概念英语第一册」；后端不可用时回落到教材代码。 */
  bookLabel: string;
  prev: LessonNavItem | null;
  next: LessonNavItem | null;
  /** 课文原文与译文；未录入或未对访客开放时为 null。 */
  script?: LessonScript | null;
  /** 是否已录入课文：已录入但当前访客看不到时给一句提示。 */
  hasScript?: boolean;
}

/** 按空行切段；单行内的换行也是一个语义行（对话体一行一句）。 */
function splitBlocks(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
}

/**
 * 课文原文 + 中文译文：逐段左右对照。
 * 中英段数不一致时（译者合并了句子）退化为上下两栏，避免错位配对。
 */
function ScriptBlock({ script }: { script: LessonScript }) {
  const enBlocks = splitBlocks(script.text_en);
  const zhBlocks = splitBlocks(script.text_zh);
  const paired = enBlocks.length > 0 && enBlocks.length === zhBlocks.length;

  return (
    <section className={styles.script} aria-labelledby="lesson-script-title">
      <div className={styles.scriptHead}>
        <h2 className={styles.scriptTitle} id="lesson-script-title">
          课文原文 · 中文译文
        </h2>
        <span className={styles.scriptBadge}>
          {script.is_public ? "公开" : "仅自己可见"}
        </span>
      </div>
      {paired ? (
        <ol className={styles.scriptPairs}>
          {enBlocks.map((block, index) => (
            <li className={styles.scriptPair} key={index}>
              <p className={styles.scriptEn}>{block}</p>
              <p className={styles.scriptZh}>{zhBlocks[index]}</p>
            </li>
          ))}
        </ol>
      ) : (
        <div className={styles.scriptColumns}>
          <div className={styles.scriptColumn}>
            {enBlocks.map((block, index) => (
              <p className={styles.scriptEn} key={index}>
                {block}
              </p>
            ))}
          </div>
          <div className={styles.scriptColumn}>
            {zhBlocks.map((block, index) => (
              <p className={styles.scriptZh} key={index}>
                {block}
              </p>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/** 上一课 / 下一课：与参考站的翻页条同构，只用发丝线与箭头，不做按钮。 */
function LessonNav({ prev, next }: { prev: LessonNavItem | null; next: LessonNavItem | null }) {
  if (!prev && !next) return null;
  return (
    <nav className={styles.nav} aria-label="课次翻页">
      {prev ? (
        <Link className={`${styles.navLink} ${styles.navPrev}`} href={`/english/${prev.slug}`}>
          <span className={styles.navLabel}>
            <span aria-hidden="true">←</span> 上一课 · {formatLessonNumber(prev)}
          </span>
          <span className={styles.navTitle}>{prev.title_en || prev.title}</span>
        </Link>
      ) : (
        <span className={styles.navPlaceholder} aria-hidden="true" />
      )}
      {next ? (
        <Link className={`${styles.navLink} ${styles.navNext}`} href={`/english/${next.slug}`}>
          <span className={styles.navLabel}>
            下一课 · {formatLessonNumber(next)} <span aria-hidden="true">→</span>
          </span>
          <span className={styles.navTitle}>{next.title_en || next.title}</span>
        </Link>
      ) : (
        <span className={styles.navPlaceholder} aria-hidden="true" />
      )}
    </nav>
  );
}

export default function LessonDetail({
  article,
  bookLabel,
  prev,
  next,
  script = null,
  hasScript = false,
}: LessonDetailProps) {
  const category = CATEGORY_META[article.category];
  const headings = extractHeadings(article.content_md);
  const grammar = article.meta?.grammar_focus ?? "";
  const lessonNo = article.meta?.lesson_no;
  const lessonLabel =
    lessonNo === undefined
      ? null
      : formatLessonNumber({ lesson_no: lessonNo, lesson_end: article.meta?.lesson_end ?? lessonNo });

  return (
    <div className="article-detail">
      <div className="container article-detail__inner">
        <div className="article-detail__main">
          <Link className="back-link" href={`/${article.category}`}>
            <span aria-hidden="true">←</span> 返回{category.label}
          </Link>

          <header className="article-detail__header">
            <p className="eyebrow">
              {bookLabel}
              {lessonLabel && <> · Lesson {lessonLabel}</>}
            </p>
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
              {grammar && <span>{grammar}</span>}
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
                <span>本课目录</span>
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

          {script ? (
            <ScriptBlock script={script} />
          ) : (
            hasScript && (
              <p className={styles.scriptHint}>
                本课已录入课文原文与译文，仅作者登录后可见。
              </p>
            )
          )}

          <div
            className={`article-detail__body u-enter-item ${styles.body}`}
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

          <LessonNav prev={prev} next={next} />
        </div>

        {headings.length > 0 && (
          <nav className="article-toc-rail" aria-label="本课目录">
            <p aria-hidden="true" className="article-toc-rail__title">
              本课目录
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
