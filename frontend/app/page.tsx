import Link from "next/link";
import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import EmptyState from "@/components/EmptyState";
import { CountUp, MagneticLink } from "@/components/motion";
import { apiGet, type HomeData, type HomeHero } from "@/lib/api";
import { articleHref, CATEGORY_META, categoryChapter } from "@/lib/content";
import { pageMetadata, SITE_DESCRIPTION } from "@/lib/metadata";
import { ATLAS_CATEGORIES, ATLAS_PROMPTS } from "@/lib/prompt-atlas/data";
import { SAP_KNOWLEDGE, SAP_KNOWLEDGE_GROUPS } from "@/lib/sap-knowledge";
import { WORKS } from "@/lib/works";
import { SAP_GRAPH_EDGE_COUNT, SAP_GRAPH_HREF, SAP_GRAPH_NODE_COUNT } from "@/lib/sap-graph";
import { X_PICKS } from "@/lib/x-picks";

export const metadata: Metadata = pageMetadata({
  title: "个人门户",
  description: SITE_DESCRIPTION,
  path: "/",
});

const DEFAULT_HERO = {
  title: "你好，我是 Bean。",
  description:
    "SAP 后勤顾问，专注 MM 采购与库存，把 SD、QM、WM/EWM 的集成关系整理成可探索的图谱；日常用 AI 做接口 FS、排障与知识沉淀的自动化。",
};

/** TODO: 后续挪进 home_hero 设置，本卡先写死。 */
const HERO_TAGLINE = "THINK LONG. GROW SLOWLY. COMPOUND QUIETLY.";

/** 首页双入口：面试官走证据链，自己走学习系统（下方 DualEntry 展开两条链）。 */
const DEFAULT_CTAS: { label: string; href: string }[] = [
  { label: "面试官从这里看证据", href: "#evidence-chain" },
  { label: "我的学习系统", href: "#learning-system" },
];

const DUAL_ENTRIES: {
  id: string;
  latin: string;
  title: string;
  description: string;
  links: { label: string; href: string; hard?: boolean }[];
}[] = [
  {
    id: "evidence-chain",
    latin: "FOR INTERVIEWERS",
    title: "面试官证据链",
    description: "按简历 → 图谱 → 作品的顺序看：先看经历，再看把后勤全链做成可探索作品的证据。",
    links: [
      { label: "简历", href: "/resume" },
      {
        label: `SAP 后勤知识图谱 · SAP 小镇（${SAP_GRAPH_NODE_COUNT} 节点 / ${SAP_GRAPH_EDGE_COUNT} 边）`,
        href: SAP_GRAPH_HREF,
        hard: true,
      },
      { label: "AI 作品", href: "/ai/works" },
    ],
  },
  {
    id: "learning-system",
    latin: "LEARNING SYSTEM",
    title: "我的学习系统",
    description: "按专题 → 英语 → 记录的顺序学：SAP 专题与概念页是知识底座，记录留下复用结论。",
    links: [
      { label: "SAP 知识专题", href: "/ai/sap-knowledge" },
      { label: "图谱概念页", href: "/ai/sap-knowledge/nodes" },
      { label: "英语学习", href: "/english" },
      { label: "学习记录", href: "/notes" },
    ],
  },
];

function DualEntry() {
  return (
    <section aria-label="双入口" className="container home-dual">
      {DUAL_ENTRIES.map((entry) => (
        <article className="home-dual__entry" id={entry.id} key={entry.id}>
          <p className="eyebrow">{entry.latin}</p>
          <h2 className="home-dual__title">{entry.title}</h2>
          <p className="home-dual__desc">{entry.description}</p>
          <ol className="home-dual__links">
            {entry.links.map((link, index) => (
              <li key={link.href}>
                <span aria-hidden="true" className="home-dual__step">
                  {String(index + 1).padStart(2, "0")}
                </span>
                {link.hard ? (
                  <a href={link.href}>{link.label} →</a>
                ) : (
                  <Link href={link.href}>{link.label} →</Link>
                )}
              </li>
            ))}
          </ol>
        </article>
      ))}
    </section>
  );
}
const CORE_CATEGORIES = ["work", "project", "notes", "resume"] as const;

const DOMAIN_SUBLINKS: Partial<
  Record<(typeof CORE_CATEGORIES)[number], { label: string; href: string }[]>
> = {
  // 子链接只挂本域内的子页；跨区入口（SAP 专题、AI 作品、提示词
  // 档案馆、英语学习）由四区导航与精选专题承担，不在这里重复挂。
  project: [{ label: "功能墙", href: "/project/features" }],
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


/** 精选专题：静态内容不依赖后端，首页直达核心沉淀（面试/晋升展示动线）。计数从数据源计算，不写死。 */
const FEATURED_TOPICS: {
  latin: string;
  title: string;
  href: string;
  tone: string;
  countLabel: string;
  description: string;
}[] = [
  {
    latin: "SAP KNOWLEDGE",
    title: "SAP 知识专题",
    href: "/ai/sap-knowledge",
    tone: "sky",
    countLabel: `${SAP_KNOWLEDGE.length} 篇 · ${SAP_KNOWLEDGE_GROUPS.length} 组`,
    description: `MM / SD / QM / WM·EWM 一体化全景与实战整理，含 ${SAP_GRAPH_NODE_COUNT} 个图谱概念页与接口 FS：方向、字段映射、幂等、回执与对账。`,
  },
  {
    latin: "AI WORKS",
    title: "AI 作品",
    href: "/ai/works",
    tone: "pink",
    countLabel: `${WORKS.length} 件作品`,
    description: `可直接打开体验的交互作品：SAP 后勤知识图谱 · SAP 小镇（${SAP_GRAPH_NODE_COUNT} 节点 / ${SAP_GRAPH_EDGE_COUNT} 边）、方法论页面与工具，把能力做成看得见的东西。`,
  },
  {
    latin: "PROMPT ATLAS",
    title: "提示词档案馆",
    href: "/prompt-atlas",
    tone: "lilac",
    countLabel: `${ATLAS_PROMPTS.length} 条 · ${ATLAS_CATEGORIES.length} 个场景`,
    description: "从知识库提炼的可复用提示词，按工作场景归档：每条附使用心法与出处，打开即可复制。",
  },
  {
    latin: "X PICKS",
    title: "X 精选",
    href: "/ai/x-picks",
    tone: "mint",
    countLabel: `${X_PICKS.length} 条核实整理`,
    description: "从 X 抓取并逐条核实的方法论与案例：供应链、FDE、Agent 工程与独立开发。",
  },
];

function FeaturedTopics() {
  return (
    <section aria-labelledby="home-featured-title" className="container home-featured">
      <header className="home-featured__header">
        <p className="eyebrow">FEATURED / TOPICS</p>
        <h2 className="home-featured__title" id="home-featured-title">
          精选专题
        </h2>
        <p className="home-featured__desc">
          不依赖后台发布的静态沉淀：打开就能看，是这个门户最能说明能力的部分。
        </p>
      </header>
      <div className="chapter-grid chapter-grid--quad home-featured__grid">
        {FEATURED_TOPICS.map((topic, index) => (
          <section
            aria-label={topic.title}
            className="chapter"
            key={topic.href}
            style={{ "--i": index } as CSSProperties}
          >
            <Link className="chapter__link" href={topic.href}>
              <span
                aria-hidden="true"
                className="chapter__number u-chapter"
                style={{ color: `var(--chapter-${topic.tone})` }}
              >
                {String(index + 1).padStart(2, "0")}
              </span>
              <span className="chapter__label u-label-latin">
                {topic.latin} · {topic.countLabel}
              </span>
              <span className="chapter__title u-chapter">{topic.title}</span>
            </Link>
            <p className="chapter__desc">{topic.description}</p>
            <div className="chapter__footer">
              <Link className="chapter__cta" href={topic.href}>
                进入{topic.title} <span aria-hidden="true">→</span>
              </Link>
            </div>
          </section>
        ))}
      </div>
    </section>
  );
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

      <DualEntry />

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
            const displayLabel = meta.label;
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
                      <Link href={articleHref({ category: chapter.category, slug: item.slug })}>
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
      <FeaturedTopics />
    </>
  );
}
