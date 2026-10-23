import Link from "next/link";
import ArticleCard from "@/components/ArticleCard";
import EmptyState from "@/components/EmptyState";
import SectionEntry from "@/components/SectionEntry";
import { apiGet, type Article, type HomeData, type HomeHero } from "@/lib/api";

const SECTIONS: {
  key: "notes" | "work" | "life" | "resume" | "project" | "ai" | "english";
  label: string;
  description: string;
  href: string;
}[] = [
  {
    key: "work",
    label: "工作项目",
    description: "项目实践、技术复盘与工作方法记录。",
    href: "/work",
  },
  {
    key: "project",
    label: "项目",
    description: "独立项目的设计、实现与迭代记录。",
    href: "/project",
  },
  {
    key: "notes",
    label: "学习记录",
    description: "学习笔记、阅读记录与方法沉淀。",
    href: "/notes",
  },
  {
    key: "ai",
    label: "AI 探索",
    description: "AI 相关的实践记录、工具与作品。",
    href: "/ai",
  },
  {
    key: "english",
    label: "英语学习",
    description: "英语打卡、词汇量与口语练习记录。",
    href: "/english",
  },
  {
    key: "life",
    label: "生活记录",
    description: "日常生活、兴趣与个人成长的公开片段。",
    href: "/life",
  },
  {
    key: "resume",
    label: "个人简历",
    description: "个人经历、能力与职业线索概览。",
    href: "/resume",
  },
];

const DEFAULT_HERO: HomeHero = {
  eyebrow: "PERSONAL INDEX",
  title: "你好，我是 Bean。",
  description: "后端工程师，在这里记录工作、学习与生活，也把值得留下的经验整理成一扇对外的窗。",
  buttons: [
    { label: "查看简历", href: "/resume" },
    { label: "关于我", href: "/about" },
  ],
};

function isSitePath(href: string | undefined): href is string {
  return typeof href === "string" && href.startsWith("/") && !href.startsWith("//");
}

/** 后台只填写了部分字段或接口不可用时，逐项回退到默认文案。 */
function resolveHero(hero: HomeHero | undefined): HomeHero {
  return {
    eyebrow: hero?.eyebrow?.trim() || DEFAULT_HERO.eyebrow,
    title: hero?.title?.trim() || DEFAULT_HERO.title,
    description: hero?.description?.trim() || DEFAULT_HERO.description,
    buttons: DEFAULT_HERO.buttons.map((fallback, index) => {
      const button = hero?.buttons?.[index];
      return {
        label: button?.label?.trim() || fallback.label,
        href: isSitePath(button?.href) ? button.href : fallback.href,
      };
    }),
  };
}

export default async function Page() {
  let home: HomeData | null = null;
  try {
    home = await apiGet<HomeData>("/home");
  } catch {
    home = null;
  }

  const featured = home?.featured.slice(0, 3) ?? [];
  const latest = home?.latest.slice(0, 6) ?? [];
  const counts: Partial<Record<Article["category"], number>> = home?.counts ?? {};
  // 接口缺某个板块时回退 0，避免板块卡片显示 undefined。
  const countOf = (key: string) => counts[key as Article["category"]] ?? 0;
  const hero = resolveHero(home?.hero);

  return (
    <>
      <section className="home-hero">
        <div className="container home-hero__inner">
          <p className="home-hero__eyebrow u-label-cjk">{hero.eyebrow}</p>
          <h1 className="home-hero__title">{hero.title}</h1>
          <p className="home-hero__description">{hero.description}</p>
          <div className="home-hero__links">
            {hero.buttons.map((button, index) => (
              <Link
                className={
                  index === 0
                    ? "home-hero__button--primary"
                    : "home-hero__link"
                }
                href={button.href}
                key={`${button.href}-${button.label}`}
              >
                {button.label}
              </Link>
            ))}
          </div>
        </div>
      </section>

      <div className="container home-content">
        <section className="home-section" aria-labelledby="featured-heading">
          <div className="home-section__header">
            <div>
              <p className="section-kicker u-label">SELECTED</p>
              <h2 className="section-heading" id="featured-heading">精选文章</h2>
            </div>
          </div>
          {featured.length > 0 ? (
            <div className="home-featured-grid">
              {featured.map((article, index) => (
                <ArticleCard
                  article={article}
                  key={article.id}
                  variant={index === 0 ? "featured" : "default"}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              description="新的精选内容正在整理中，也可以先浏览各内容板块。"
              title="暂无精选文章"
            />
          )}
        </section>

        <section className="home-section" aria-labelledby="sections-heading">
          <div className="home-section__header">
            <div>
              <p className="section-kicker u-label">EXPLORE</p>
              <h2 className="section-heading" id="sections-heading">内容板块</h2>
            </div>
            <span className="home-section__note">按主题浏览</span>
          </div>
          <div className="section-entries">
            {SECTIONS.map(({ key, label, description, href }, index) => (
              <SectionEntry
                count={countOf(key)}
                description={description}
                href={href}
                index={String(index + 1).padStart(2, "0")}
                key={key}
                title={label}
              />
            ))}
          </div>
        </section>

        <section className="home-section" aria-labelledby="latest-heading">
          <div className="home-section__header">
            <div>
              <p className="section-kicker u-label">RECENTLY</p>
              <h2 className="section-heading" id="latest-heading">最新文章</h2>
            </div>
            <Link className="home-section__more" href="/notes">
              查看更多 <span aria-hidden="true">→</span>
            </Link>
          </div>
          {latest.length > 0 ? (
            <div className="home-latest-grid">
              {latest.map((article) => (
                <ArticleCard article={article} key={article.id} />
              ))}
            </div>
          ) : (
            <EmptyState
              actionHref="/notes"
              actionLabel="前往学习记录"
              description="公开文章发布后会在这里按时间出现。"
              title="暂无最新文章"
            />
          )}
        </section>
      </div>
    </>
  );
}