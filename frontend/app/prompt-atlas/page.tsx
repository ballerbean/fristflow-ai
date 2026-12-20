import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import { categoryChapter } from "@/lib/content";
import { pageMetadata } from "@/lib/metadata";
import {
  ATLAS_CATEGORIES,
  ATLAS_PROMPTS,
  atlasCategory,
  atlasCountByCat,
} from "@/lib/prompt-atlas/data";
import styles from "./page.module.css";

export const metadata: Metadata = pageMetadata({
  title: "提示词档案馆",
  description: "从知识库提炼的可复用提示词，按工作场景归档。",
  path: "/prompt-atlas",
});

/** 档案馆是静态数据页（数据在 lib/prompt-atlas/data.ts），不走后台；今日一签按 UTC 日序现算，故每次请求重新渲染。 */
export const dynamic = "force-dynamic";

const TITLE = "提示词档案馆";
const LATIN = "PROMPT ATLAS";
/** 概览文案写死在本页：本页不进后台发布链路。 */
const LEAD = `从知识库提炼的 ${ATLAS_PROMPTS.length} 条可复用提示词，按 ${ATLAS_CATEGORIES.length} 个工作场景归档。每条附使用心法与出处，打开即可复制。`;
const TOTAL_LABEL = `浏览全部 ${ATLAS_PROMPTS.length} 条`;

/** UTC 日序：同一自然日内取值恒定，跨日自动换签。 */
function dayOfYear(now: Date): number {
  const yearStart = Date.UTC(now.getUTCFullYear(), 0, 0);
  return Math.floor((now.getTime() - yearStart) / 86_400_000);
}

export default function Page() {
  /** 编号与章节色沿用 AI 板块的现有映射，不新造编号体系。 */
  const { no, tone } = categoryChapter("ai");
  const daily = ATLAS_PROMPTS[dayOfYear(new Date()) % ATLAS_PROMPTS.length];
  const dailyCategory = atlasCategory(daily.cat);

  return (
    <div className="page">
      <div className="container">
        {/* hero 四件套依次错峰入场（1.1s / 0.12s），与全站首屏节奏一致 */}
        <section className="category-hero">
          <p
            aria-hidden="true"
            className="category-hero__number u-enter-item"
            style={{ color: `var(--chapter-${tone})`, "--i": 0 } as CSSProperties}
          >
            {no}
          </p>
          <p className="category-hero__label u-label-latin u-enter-item" style={{ "--i": 1 } as CSSProperties}>
            {LATIN}
          </p>
          <h1 className="category-hero__title u-chapter u-enter-item" style={{ "--i": 2 } as CSSProperties}>
            {TITLE}
          </h1>
          <p className="category-hero__lead u-enter-item" style={{ "--i": 3 } as CSSProperties}>
            {LEAD}
          </p>
        </section>

        {/* 今日一签不做入场：内容按 UTC 日序现算，天天换的东西再配一次入场会互相抢注意力 */}
        <div className={styles.daily}>
          <span className={`u-label-cjk ${styles.dailyLabel}`}>今日一签</span>
          <Link className={styles.dailyLink} href={`/prompt-atlas/${daily.id}`}>
            <span className={styles.dailyTitle}>{daily.title}</span>
            <span className={styles.dailySummary}>{daily.summary}</span>
            {dailyCategory && (
              <span className={styles.dailyCategory}>{dailyCategory.name}</span>
            )}
          </Link>
        </div>

        <ul aria-label="提示词分类" className={styles.grid}>
          {ATLAS_CATEGORIES.map((cat, index) => (
            <li
              className={`${styles.item} u-reveal-item`}
              key={cat.id}
              style={{ "--i": index % 8 } as CSSProperties}
            >
              <Link className={styles.card} href={`/prompt-atlas/library?cat=${cat.id}`}>
                <span className={`u-meta ${styles.no}`}>{cat.code}</span>
                <span className={styles.name}>{cat.name}</span>
                <span className={`u-label-latin ${styles.en}`}>{cat.en}</span>
                <span className={styles.desc}>{cat.desc}</span>
                <span className={styles.count}>{atlasCountByCat(cat.id)} 条</span>
                <span className={styles.tags}>
                  {cat.tags.slice(0, 3).map((tag) => (
                    <span className={styles.tag} key={tag}>
                      {tag}
                    </span>
                  ))}
                </span>
              </Link>
            </li>
          ))}
        </ul>

        <Link className={styles.browse} href="/prompt-atlas/library">
          {TOTAL_LABEL} <span aria-hidden="true">→</span>
        </Link>
      </div>
    </div>
  );
}
