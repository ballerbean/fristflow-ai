import Link from "next/link";
import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import EmptyState from "@/components/EmptyState";
import { CountUp, MagneticLink } from "@/components/motion";
import { apiGet, type HomeData, type HomeHero } from "@/lib/api";
import { CATEGORY_META, categoryChapter } from "@/lib/content";
import { pageMetadata, SITE_DESCRIPTION } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "个人门户",
  description: SITE_DESCRIPTION,
  path: "/",
});

const DEFAULT_HERO = {
  title: "你好，我是 Bean。",
  description: "后端工程师，在这里记录工作、学习与生活，也把值得留下的经验整理成一扇对外的窗。",
};

/** TODO: 后续挪进 home_hero 设置，本卡先写死。 */
const HERO_TAGLINE = "THINK LONG. GROW SLOWLY. COMPOUND QUIETLY.";

const DEFAULT_CTAS: { label: string; href: string }[] = [
  { label: "查看简历", href: "/resume" },
  { label: "浏览项目", href: "/project" },
];
const CORE_CATEGORIES = ["work", "project", "notes", "resume"] as const;

const DOMAIN_SUBLINKS: Partial<
  Record<(typeof CORE_CATEGORIES)[number], { label: string; href: string }[]>
> = {
  project: [
    { label: "功能墙", href: "/project/features" },
    { label: "Prompt Atlas", href: "/prompt-atlas" },
    { label: "AI 作品", href: "/ai/works" },
  ],
  notes: [
    { label: "AI 思考", href: "/ai" },
    { label: "英语课次", href: "/english" },
  ],
};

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

/** 首页支持最多两个文字 CTA（主/次动线），未配置时回退默认双入口。 */
function resolveCtas(hero: HomeHero | undefined): { label: string; href: string }[] {
  const buttons = (hero?.buttons ?? [])
    .filter((btn) => btn.label?.trim() || isSitePath(btn.href))
    .slice(0, 2)
    .map((btn, index) => ({
      label: btn.label.trim() || DEFAULT_CTAS[index]?.label || "了解更多",
      href: isSitePath(btn.href) ? btn.href : DEFAULT_CTAS[index]?.href || "/notes",
    }));
  return buttons.length > 0 ? buttons : DEFAULT_CTAS;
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
  const ctas = resolveCtas(home?.hero);
  const allChapters = home?.chapters ?? [];
  const totalArticles = allChapters.reduce(
    (sum, chapter) => sum + (typeof chapter.count === "number" ? chapter.count : 0),
    0,
  );
  // 首页收口为四大核心域（2×2 网格），保持工作 / 项目 / 记录 / 简历有序排布。
  const chapters = CORE_CATEGORIES.map((cat) => allChapters.find((c) => c.category === cat)).filter(
    (c): c is NonNullable<typeof c> => Boolean(c),
  );

  return (
    <>
      <section className="home-hero">
        <div className="container home-hero__inner">
          {chapters.length > 0 && (
            <p
              className="home-hero__presence u-enter-item"
              style={{ "--i": 0 } as CSSProperties}
            >
              <span aria-hidden="true" className="home-hero__presence-dot" />
              <span>PERSONAL PORTAL</span>
              <span aria-hidden="true">·</span>
              <span><CountUp value={chapters.length} /> DOMAINS</span>
              {totalArticles > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span><CountUp value={totalArticles} /> ARTICLES</span>
                </>
              )}
            </p>
          )}
          <h1 className="home-hero__title u-hero">
            <span className="u-line-mask">
              <span className="u-line-mask__inner" style={{ "--i": 0 } as CSSProperties}>
                {renderTitle(hero.title)}
              </span>
            </span>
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
          <div className="home-hero__actions u-enter-item" style={{ "--i": 3 } as CSSProperties}>
            {ctas.map((cta, index) => (
              <MagneticLink
                className={index === 0 ? "home-hero__cta" : "home-hero__cta home-hero__cta--secondary"}
                href={cta.href}
                key={`${cta.href}-${index}`}
              >
                {cta.label} <span aria-hidden="true">→</span>
              </MagneticLink>
            ))}
          </div>
          <span aria-hidden="true" className="hairline-draw home-hero__rule" />
        </div>
      </section>

      {home === null ? (
        <div className="container home-empty">
          <EmptyState
            actionHref="/"
            actionLabel="重试"
            description="请检查服务是否启动，或稍后重试。"
            title="内容暂时无法读取"
          />
        </div>
      ) : chapters.length > 0 ? (
        <div className="container chapter-grid chapter-grid--quad">
          {chapters.map((chapter, index) => {
            const meta = CATEGORY_META[chapter.category];
            const { tone } = categoryChapter(chapter.category);
            const no = String(index + 1).padStart(2, "0");
            const displayLabel = chapter.category === "notes" ? "记录" : meta.label;
            const sublinks =
              DOMAIN_SUBLINKS[chapter.category as (typeof CORE_CATEGORIES)[number]] ?? [];
            return (
              <section
                aria-label={displayLabel}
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
                  <span className="chapter__label u-label-latin">
                    {meta.latin}
                    {typeof chapter.count === "number" && chapter.count > 0 ? (
                      <span className="chapter__count"> · <CountUp value={chapter.count} /></span>
                    ) : null}
                  </span>
                  <span className="chapter__title u-chapter u-line-mask">
                    <span className="u-line-mask__inner u-line-mask__inner--scroll">{displayLabel}</span>
                  </span>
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
                <div className="chapter__footer">
                  <Link className="chapter__cta" href={`/${chapter.category}`}>
                    进入{displayLabel} <span aria-hidden="true">→</span>
                  </Link>
                  {sublinks.length > 0 && (
                    <div className="chapter__sublinks">
                      {sublinks.map((sub) => (
                        <Link className="chapter__sublink" href={sub.href} key={sub.href}>
                          {sub.label}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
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
