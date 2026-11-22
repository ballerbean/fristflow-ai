/* eslint-disable @next/next/no-img-element */
import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import EmptyState from "@/components/EmptyState";
import Pagination from "@/components/Pagination";
import type { Article } from "@/lib/api";
import { CATEGORY_META, categoryChapter, formatDate } from "@/lib/content";
import { pageMetadata } from "@/lib/metadata";
import {
  fetchEnglishArticles,
  fetchEnglishCourses,
  fetchEnglishLessons,
  formatLessonNumber,
  type CourseBookProgress,
  type LessonIndexItem,
} from "@/lib/english-api";
import styles from "./page.module.css";

export const metadata: Metadata = pageMetadata({
  title: CATEGORY_META.english.label,
  description: CATEGORY_META.english.description,
  path: "/english",
});

const PAGE_SIZE = 9;
/**
 * 后端不可用时的降级数据：仍渲染 5 本 0 进度（本卡要求不出空态）。
 * 真相源是后端 COURSE_TOTALS，此处只是同一份课数的副本，仅用于失败兜底。
 */
const FALLBACK_COURSE_BOOKS: CourseBookProgress[] = [
  { book: "nce1", label: "新概念英语第一册", total: 72, done: 0, learning: 0, recent: [] },
  { book: "nce2", label: "新概念英语第二册", total: 96, done: 0, learning: 0, recent: [] },
  { book: "nce3", label: "新概念英语第三册", total: 60, done: 0, learning: 0, recent: [] },
  { book: "nce4", label: "新概念英语第四册", total: 48, done: 0, learning: 0, recent: [] },
  { book: "family-album-usa", label: "走遍美国", total: 78, done: 0, learning: 0, recent: [] },
];

/** 进度百分比：分母为教材固定课数，超出部分截到 100 以免填充溢出轨道。 */
function progressPercent(book: CourseBookProgress): number {
  if (book.total <= 0) return 0;
  return Math.min(100, Math.round((book.done / book.total) * 100));
}

/** 教材进度区：聚合计数 + 最近完成，课文与音频一律留在外链侧，本站不复制。 */
function CourseProgress({ books }: { books: CourseBookProgress[] }) {
  return (
    <ul className={styles.courseList}>
      {books.map((book) => (
        <li className={styles.courseItem} key={book.book}>
          <div className={styles.courseRow}>
            <span className={styles.courseLabel}>{book.label}</span>
            <span aria-hidden="true" className={styles.courseBar}>
              <i className={styles.courseFill} style={{ width: `${progressPercent(book)}%` }} />
            </span>
            <span className={`u-meta ${styles.courseCount}`}>
              {book.done}/{book.total}
            </span>
          </div>
          {book.recent.length > 0 && (
            <ul className={styles.courseRecent}>
              {book.recent.map((item) => (
                <li className={styles.courseRecentItem} key={item.lesson_no}>
                  <span className={`u-meta ${styles.courseRecentNo}`}>第 {item.lesson_no} 课</span>
                  {item.article_slug ? (
                    <Link className={styles.courseRecentLink} href={`/english/${item.article_slug}`}>
                      {item.title || "未命名主题"}
                    </Link>
                  ) : (
                    <span className={styles.courseRecentTitle}>{item.title || "未命名主题"}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * 课程笔记索引：按册分组、按课次序号排列。
 * 只列已发布的课次；还没写的课次不占位，避免索引里出现大片空链接。
 */
function LessonIndex({
  items,
  labels,
}: {
  items: LessonIndexItem[];
  labels: Map<string, string>;
}) {
  const groups = new Map<string, LessonIndexItem[]>();
  for (const item of items) {
    const list = groups.get(item.book) ?? [];
    list.push(item);
    groups.set(item.book, list);
  }

  return (
    <div className={styles.lessonGroups}>
      {[...groups].map(([book, list]) => (
        <section className={styles.lessonGroup} key={book} aria-labelledby={`lesson-book-${book}`}>
          <h3 className={styles.lessonGroupTitle} id={`lesson-book-${book}`}>
            {labels.get(book) ?? book}
            <span className={`u-meta ${styles.lessonGroupCount}`}>{list.length} 讲</span>
          </h3>
          <ol className={styles.lessonList}>
            {list.map((item) => (
              <li className={styles.lessonItem} key={item.slug}>
                <Link className={styles.lessonLink} href={`/english/${item.slug}`}>
                  <span className={`${styles.lessonNo} u-meta`}>
                    <span
                      aria-hidden="true"
                      className={styles.lessonMark}
                      data-status={item.status}
                    />
                    {formatLessonNumber(item)}
                  </span>
                  <span className={styles.lessonTitle}>
                    <span className={styles.lessonTitleEn}>{item.title_en || item.title}</span>
                    {item.grammar_focus && (
                      <span className={styles.lessonFocus}>{item.grammar_focus}</span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/**
 * 英语文章卡片：沿用全站 article-card 样式。
 * 共享组件 ArticleCard 依赖 lib/content.ts 的 CATEGORY_META，而后者尚未收录
 * english 分类（该文件本卡禁止改动），直接复用在真实数据下会抛错，故在此内联。
 */
function EnglishArticleCard({ article, index }: { article: Article; index: number }) {
  return (
    <article className="article-card">
      {/* 揭示挂在链接层：卡片根的 hover 位移会被动画的 fill-mode 覆盖。 */}
      <Link
        className="article-card__link u-reveal-item"
        href={`/english/${article.slug}`}
        style={{ "--i": index % 8 } as CSSProperties}
      >
        <div className="article-card__media">
          {article.cover_image ? (
            <img alt={article.title} loading="lazy" src={article.cover_image} />
          ) : (
            <div className="article-card__placeholder" aria-hidden="true">
              <span>英</span>
            </div>
          )}
        </div>
        <div className="article-card__body">
          <span className="article-card__category">英语学习</span>
          <h3 className="article-card__title">{article.title}</h3>
          {article.summary && <p className="article-card__summary">{article.summary}</p>}
          <div className="article-card__meta">
            <time dateTime={article.published_at ?? undefined}>
              {formatDate(article.published_at)}
            </time>
            <span>{article.reading_minutes} 分钟阅读</span>
          </div>
        </div>
      </Link>
    </article>
  );
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { page = "1" } = await searchParams;
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const [articles, courses, lessons] = await Promise.all([
    fetchEnglishArticles(pageNum, PAGE_SIZE).catch(() => null),
    fetchEnglishCourses().catch(() => null),
    fetchEnglishLessons().catch(() => null),
  ]);

  const articleItems = articles?.items ?? [];
  const courseBooks = courses?.books.length ? courses.books : FALLBACK_COURSE_BOOKS;
  const labels = new Map(courseBooks.map((book) => [book.book, book.label]));
  const lessonItems = lessons?.items ?? [];
  const meta = CATEGORY_META.english;
  /** 放宽为 string，避免字面量真值判断把 meta 收窄成 never。 */
  const overview: string = meta.overview;
  const { no, tone } = categoryChapter("english");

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
            {meta.label}
          </h1>
          <p
            className="category-hero__lead u-enter-item"
            style={{ "--i": 3 } as CSSProperties}
          >
            {overview || meta.description}
          </p>
        </section>

        <section className={styles.section} aria-labelledby="english-courses-title">
          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle} id="english-courses-title">
              教材进度
            </h2>
            <p className={styles.sectionDescription}>
              课号与完成进度由我自己记录，课文与音频一律在教材站阅读。
            </p>
          </div>
          <CourseProgress books={courseBooks} />
        </section>

        <section className={styles.section} aria-labelledby="english-lessons-title">
          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle} id="english-lessons-title">
              课程笔记
            </h2>
            <p className={styles.sectionDescription}>
              按课次整理的六段式笔记：重点词汇、课文理解、语法知识、单词句型、扩展知识与每日习语。
            </p>
          </div>

          {lessons === null ? (
            <EmptyState
              actionHref="/english"
              actionLabel="重试"
              description="请检查服务是否启动，或稍后重试。"
              title="课程笔记暂时无法读取"
            />
          ) : lessonItems.length > 0 ? (
            <LessonIndex items={lessonItems} labels={labels} />
          ) : (
            <EmptyState
              actionHref="/english"
              actionLabel="重试"
              description="课次笔记发布后会按教材课次出现在这里。"
              title="暂无课程笔记"
            />
          )}
        </section>

        <section
          className={`${styles.section} category-archive`}
          aria-labelledby="english-articles-title"
        >
          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle} id="english-articles-title">
              方法笔记
            </h2>
            <p className={styles.sectionDescription}>
              不属于任何课次的通用经验：工具、路径与复盘。
            </p>
          </div>

          {articles === null ? (
            <EmptyState
              actionHref="/english"
              actionLabel="重试"
              description="请检查服务是否启动，或稍后重试。"
              title="内容暂时无法读取"
            />
          ) : articleItems.length > 0 ? (
            <>
              <div className={styles.articleGrid}>
                {articleItems.map((article, index) => (
                  <EnglishArticleCard article={article} key={article.id} index={index} />
                ))}
              </div>
              {articles && (
                <Pagination
                  basePath="/english"
                  page={articles.page}
                  pageSize={articles.page_size}
                  total={articles.total}
                />
              )}
            </>
          ) : (
            <EmptyState
              actionHref="/"
              actionLabel="返回首页"
              description="英语方法笔记发布后会出现在这里。"
              title="暂无公开文章"
            />
          )}
        </section>
      </div>
    </div>
  );
}
