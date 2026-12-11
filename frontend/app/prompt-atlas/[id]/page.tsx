import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { CSSProperties } from "react";
import { pageMetadata } from "@/lib/metadata";
import PromptCopy from "../prompt-copy";
import {
  ATLAS_PROMPTS,
  atlasCategory,
  atlasPrompt,
  type AtlasPrompt,
} from "@/lib/prompt-atlas/data";
import styles from "./page.module.css";

/** 96 条全部静态生成；未知 id 走 notFound()。 */
export function generateStaticParams(): { id: string }[] {
  return ATLAS_PROMPTS.map((prompt) => ({ id: prompt.id }));
}

/** 同 library/page.tsx：显式抵消父段 Z1 的 force-dynamic 继承，否则 96 页不会静态生成。 */
export const dynamic = "force-static";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const prompt = atlasPrompt(id);
  if (!prompt) return { title: "提示词档案馆" };
  return pageMetadata({
    title: `${prompt.title} · 提示词档案馆`,
    description: prompt.summary,
    path: `/prompt-atlas/${encodeURIComponent(prompt.id)}`,
  });
}

/** 同分类内按 id 排序的相邻条目（数据里 id 形如 req-01，字典序即编号序）。 */
function siblings(prompt: AtlasPrompt): { prev: AtlasPrompt | null; next: AtlasPrompt | null } {
  const sameCat = ATLAS_PROMPTS.filter((item) => item.cat === prompt.cat).sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  const index = sameCat.findIndex((item) => item.id === prompt.id);
  return {
    prev: index > 0 ? sameCat[index - 1] : null,
    next: index >= 0 && index < sameCat.length - 1 ? sameCat[index + 1] : null,
  };
}

export default async function PromptPage({ params }: { params: Params }) {
  const { id } = await params;
  const prompt = atlasPrompt(id);
  if (!prompt) notFound();

  const category = atlasCategory(prompt.cat);
  const { prev, next } = siblings(prompt);

  return (
    <div className="page">
      <div className="container">
        <div className={styles.shell}>
          <nav aria-label="返回书架" className={styles.crumb}>
            <Link className="back-link" href={`/prompt-atlas/library?cat=${prompt.cat}`}>
              <span aria-hidden="true">←</span> 返回书架
            </Link>
          </nav>

          <header className={styles.head}>
            <p className={`u-meta ${styles.meta} u-enter-item`} style={{ "--i": 0 } as CSSProperties}>
              <span className={styles.metaId}>{prompt.id}</span>
              <span aria-hidden="true">·</span>
              <span>{category?.name ?? prompt.cat}</span>
              <span aria-hidden="true">·</span>
              <span>{prompt.level}</span>
            </p>
            {/* 页内唯一大字号：28px 衬线标题（正文条目字号一律无衬线） */}
            <h1 className={`u-section ${styles.title} u-enter-item`} style={{ "--i": 1 } as CSSProperties}>
              {prompt.title}
            </h1>
            <p className={`${styles.summary} u-enter-item`} style={{ "--i": 2 } as CSSProperties}>
              {prompt.summary}
            </p>
          </header>

          {/* 提示词正文块整块入场：等宽正文整体淡入上浮，不逐行飞入（DESIGN 禁止逐字飞入） */}
          <section aria-labelledby="atlas-prompt-heading" className={styles.block}>
            <div className={`${styles.blockHead} u-enter-item`} style={{ "--i": 3 } as CSSProperties}>
              <p className={`u-label-cjk ${styles.blockLabel}`} id="atlas-prompt-heading">
                提示词正文
              </p>
              <div className={styles.copyBar}>
                <PromptCopy text={prompt.prompt} />
              </div>
            </div>
            {/* 原文是多行文本，必须保格式：pre + code，横向滚动不折行 */}
            <pre className={`${styles.pre} u-enter-item`} style={{ "--i": 3 } as CSSProperties}>
              <code>{prompt.prompt}</code>
            </pre>
          </section>

          {/* 心法：滚动揭示（u-reveal 由 motion.css 提供） */}
          {prompt.tip && (
            <section aria-labelledby="atlas-tip-heading" className={`${styles.tip} u-reveal`}>
              <p className={`u-label-cjk ${styles.tipLabel}`} id="atlas-tip-heading">
                心法
              </p>
              <p className={styles.tipText}>{prompt.tip}</p>
            </section>
          )}

          {prompt.source && <p className={styles.source}>出处：{prompt.source}</p>}

          {(prev || next) && (
            <nav aria-label="同分类相邻条目" className={styles.pager}>
              {prev ? (
                <Link className={styles.pagerLink} href={`/prompt-atlas/${prev.id}`}>
                  <span className={`u-meta ${styles.pagerLabel}`}>
                    <span aria-hidden="true">←</span> 上一条
                  </span>
                  <span className={styles.pagerTitle}>{prev.title}</span>
                </Link>
              ) : (
                <span aria-hidden="true" className={styles.pagerEmpty} />
              )}
              {next ? (
                <Link className={`${styles.pagerLink} ${styles.pagerLinkNext}`} href={`/prompt-atlas/${next.id}`}>
                  <span className={`u-meta ${styles.pagerLabel}`}>
                    下一条 <span aria-hidden="true">→</span>
                  </span>
                  <span className={styles.pagerTitle}>{next.title}</span>
                </Link>
              ) : (
                <span aria-hidden="true" className={styles.pagerEmpty} />
              )}
            </nav>
          )}

          <nav aria-label="提示词档案馆" className={styles.back}>
            <Link className={styles.backLink} href="/prompt-atlas">
              提示词档案馆 <span aria-hidden="true">→</span>
            </Link>
          </nav>
        </div>
      </div>
    </div>
  );
}
