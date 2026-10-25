/* eslint-disable @next/next/no-img-element */
import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import EmptyState from "@/components/EmptyState";
import Heatmap from "@/components/Heatmap";
import LineChart from "@/components/charts/LineChart";
import Pagination from "@/components/Pagination";
import type { Article } from "@/lib/api";
import { CATEGORY_META, categoryChapter, formatDate, formatDateShort } from "@/lib/content";
import {
  fetchEnglishArticles,
  fetchEnglishCourses,
  fetchEnglishStats,
  streakDays,
  todayInShanghai,
  type CourseBookProgress,
  type EnglishVocabPoint,
} from "@/lib/english-api";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "英语学习",
  description: "英语学习文章，以及打卡、词汇量与口语记录看板。",
};

const PAGE_SIZE = 9;
/** 折线图横轴最多展示的日期标签数，避免标签重叠。 */
const MAX_AXIS_LABELS = 6;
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

function formatShortDate(value: string): string {
  const [, month, day] = value.split("-");
  return `${Number(month)}/${Number(day)}`;
}

/** 按需抽样横轴标签：首尾必留，其余等间隔，空串不渲染文字。 */
function buildVocabLabels(points: EnglishVocabPoint[]): string[] {
  const step = Math.max(1, Math.ceil(points.length / MAX_AXIS_LABELS));
  return points.map((point, index) => {
    const isEdge = index === 0 || index === points.length - 1;
    return isEdge || index % step === 0 ? formatShortDate(point.date) : "";
  });
}

function formatScore(score: number | null): string {
  if (score === null) return "—";
  return Number.isInteger(score) ? String(score) : score.toFixed(1);
}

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
  const [articles, stats, courses] = await Promise.all([
    fetchEnglishArticles(pageNum, PAGE_SIZE).catch(() => null),
    fetchEnglishStats().catch(() => null),
    fetchEnglishCourses().catch(() => null),
  ]);

  const articleItems = articles?.items ?? [];
  const speaking = stats?.speaking_recent ?? [];
  const vocab = stats?.vocab_series ?? [];
  const courseBooks = courses?.books.length ? courses.books : FALLBACK_COURSE_BOOKS;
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

        <section
          className={`${styles.section} category-archive`}
          aria-labelledby="english-articles-title"
        >
          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle} id="english-articles-title">
              文章
            </h2>
            <p className={styles.sectionDescription}>按发布时间排列的学习记录与方法沉淀。</p>
          </div>

          {articleItems.length > 0 ? (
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
              description="英语学习文章发布后会出现在这里。"
              title="暂无公开文章"
            />
          )}
        </section>

        <section className={styles.section} aria-labelledby="english-dashboard-title">
          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle} id="english-dashboard-title">
              学习看板
            </h2>
            <p className={styles.sectionDescription}>打卡、词汇量与口语练习的近期记录。</p>
          </div>

          {stats === null ? (
            <EmptyState
              description="看板数据暂时无法读取，请稍后再试。"
              title="学习数据暂时不可用"
            />
          ) : (
            <div className={styles.blocks}>
              <div className={styles.block}>
                <div className={styles.blockHead}>
                  <h3 className={styles.blockTitle}>连续打卡</h3>
                  <span className={styles.blockMeta}>自然日连续 · 上海时区</span>
                </div>
                <p className={styles.streakLine}>
                  <strong className={styles.streakNumber}>
                    {streakDays(stats.checkins, todayInShanghai())}
                  </strong>
                  <span className={styles.streakUnit}>天连续</span>
                  <span className={`u-meta ${styles.streakTotal}`}>
                    累计 {new Set(stats.checkins).size} 天
                  </span>
                </p>
              </div>

              <div className={styles.block}>
                <div className={styles.blockHead}>
                  <h3 className={styles.blockTitle}>打卡热力图</h3>
                  <span className={styles.blockMeta}>近 6 个月</span>
                </div>
                {stats.checkins.length > 0 ? (
                  <Heatmap dates={stats.checkins} />
                ) : (
                  <EmptyState
                    description="开始记录学习后，这里会显示近半年的打卡情况。"
                    title="暂无打卡记录"
                  />
                )}
              </div>

              <div className={styles.block}>
                <div className={styles.blockHead}>
                  <h3 className={styles.blockTitle}>词汇量曲线</h3>
                  <span className={styles.blockMeta}>单位：词</span>
                </div>
                {vocab.length > 0 ? (
                  <LineChart
                    ariaLabel="词汇量变化折线图"
                    labels={buildVocabLabels(vocab)}
                    series={[
                      {
                        label: "已掌握词数",
                        values: vocab.map((point) => point.known_words),
                        color: "var(--color-accent)",
                      },
                    ]}
                  />
                ) : (
                  <EmptyState
                    description="记录词汇量快照后，这里会显示变化曲线。"
                    title="暂无词汇量记录"
                  />
                )}
              </div>

              <div className={styles.block}>
                <div className={styles.blockHead}>
                  <h3 className={styles.blockTitle}>口语记录</h3>
                  <span className={styles.blockMeta}>最近 10 条</span>
                </div>
                {speaking.length > 0 ? (
                  <div className={styles.tableScroll}>
                    <table className={styles.table}>
                      <caption className="visually-hidden">最近的口语练习记录</caption>
                      <thead>
                        <tr>
                          <th scope="col">日期</th>
                          <th scope="col">材料</th>
                          <th scope="col" className={styles.numeric}>
                            时长
                          </th>
                          <th scope="col" className={styles.numeric}>
                            评分
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {speaking.map((entry, index) => (
                          <tr key={`${entry.date}-${index}`}>
                            <td className={styles.dateCell}>{formatDateShort(entry.date)}</td>
                            <td>{entry.material || "—"}</td>
                            <td className={styles.numeric}>{entry.duration_min} 分钟</td>
                            <td className={styles.numeric}>{formatScore(entry.score)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <EmptyState
                    description="记录口语练习后，这里会显示最近的练习与评分。"
                    title="暂无口语记录"
                  />
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
