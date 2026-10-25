import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import EmptyState from "@/components/EmptyState";
import { apiGet, type HomeData, type HomeHero } from "@/lib/api";
import { CATEGORY_META, categoryChapter } from "@/lib/content";

const DEFAULT_HERO = {
  title: "你好，我是 Bean。",
  description: "后端工程师，在这里记录工作、学习与生活，也把值得留下的经验整理成一扇对外的窗。",
};

/** TODO: 后续挪进 home_hero 设置，本卡先写死。 */
const HERO_TAGLINE = "THINK LONG. GROW SLOWLY. COMPOUND QUIETLY.";

const DEFAULT_CTA = { label: "从这里开始", href: "/notes" };
const MAX_CHAPTERS = 6;

function isSitePath(href: string | undefined): href is string {
  return typeof href === "string" && href.startsWith("/") && !href.startsWith("//");
}

/** 后台只填写了部分字段或接口不可用时，逐项回退到默认文案。 */
function resolveHero(hero: HomeHero | undefined): { title: string; description: string } {
  return {
    title: hero?.title?.trim() || DEFAULT_HERO.title,
    description: hero?.description?.trim() || DEFAULT_HERO.description,
  };
}

/** 首页只保留一个文字 CTA：取设置里的第一个按钮，没有则回退到 /notes。 */
function resolveCta(hero: HomeHero | undefined): { label: string; href: string } {
  const button = hero?.buttons?.[0];
  if (!button) return DEFAULT_CTA;
  return {
    label: button.label.trim() || DEFAULT_CTA.label,
    href: isSitePath(button.href) ? button.href : DEFAULT_CTA.href,
  };
}

/** 标题里的「Bean」用朱橙强调（Hero 字号 ≥28px，符合强调规则）。 */
function renderTitle(title: string): ReactNode {
  const index = title.indexOf("Bean");
  if (index === -1) return title;
  return (
    <>
      {title.slice(0, index)}
      <strong>Bean</strong>
      {title.slice(index + "Bean".length)}
    </>
  );
}

/** 章节条目日期固定 MM.DD，缺失时用破折号占位。 */
function formatMonthDay(value: string | null): string {
  if (!value || value.length < 10) return "——";
  return `${value.slice(5, 7)}.${value.slice(8, 10)}`;
}

export default async function Page() {
  let home: HomeData | null = null;
  try {
    home = await apiGet<HomeData>("/home");
  } catch {
    home = null;
  }

  const hero = resolveHero(home?.hero);
  const cta = resolveCta(home?.hero);
  // 首页最多 6 章，保持三栏两行的整齐栅格。
  const chapters = (home?.chapters ?? []).slice(0, MAX_CHAPTERS);

  return (
    <>
      <section className="home-hero">
        <div className="container home-hero__inner">
          <h1
            className="home-hero__title u-hero u-enter-item"
            style={{ "--i": 0 } as CSSProperties}
          >
            {renderTitle(hero.title)}
          </h1>
          <p
            className="home-hero__tagline u-label-latin u-enter-item"
            style={{ "--i": 1 } as CSSProperties}
          >
            {HERO_TAGLINE}
          </p>
          <p
            className="home-hero__lead u-enter-item"
            style={{ "--i": 2 } as CSSProperties}
          >
            {hero.description}
          </p>
          <Link
            className="home-hero__cta u-enter-item"
            href={cta.href}
            style={{ "--i": 3 } as CSSProperties}
          >
            {cta.label} <span aria-hidden="true">→</span>
          </Link>
        </div>
      </section>

      {chapters.length > 0 ? (
        <div className="container chapter-grid">
          {chapters.map((chapter, index) => {
            const meta = CATEGORY_META[chapter.category];
            const { no, tone } = categoryChapter(chapter.category);
            return (
              <section
                aria-label={meta.label}
                className="chapter"
                key={chapter.category}
                style={{ "--i": index } as CSSProperties}
              >
                <Link className="chapter__link" href={`/${chapter.category}`}>
                  <span
                    aria-hidden="true"
                    className="chapter__number u-chapter"
                    style={{ color: `var(--chapter-${tone})` }}
                  >
                    {no}
                  </span>
                  <span className="chapter__label u-label-latin">{meta.latin}</span>
                  <span className="chapter__title u-chapter">{meta.label}</span>
                </Link>
                <p className="chapter__desc">{meta.description}</p>
                <ul className="chapter__items">
                  {chapter.recent.map((item, itemIndex) => (
                    <li
                      className="u-reveal-item"
                      key={item.slug}
                      style={{ "--i": itemIndex } as CSSProperties}
                    >
                      <Link href={`/${chapter.category}/${item.slug}`}>
                        <span className="chapter__date u-meta">
                          {formatMonthDay(item.published_at)}
                        </span>
                        <span className="chapter__item-title u-item-title">{item.title}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <Link className="chapter__cta" href={`/${chapter.category}`}>
                  进入{meta.label} <span aria-hidden="true">→</span>
                </Link>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="container home-empty">
          <EmptyState title="暂无公开内容" />
        </div>
      )}
    </>
  );
}
