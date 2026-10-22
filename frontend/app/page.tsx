import Link from "next/link";
import ArticleCard from "@/components/ArticleCard";
import EmptyState from "@/components/EmptyState";
import SectionEntry from "@/components/SectionEntry";
import { apiGet, type HomeData } from "@/lib/api";

const SECTIONS: {
  key: "notes" | "work" | "life" | "resume";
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
    key: "notes",
    label: "学习记录",
    description: "学习笔记、阅读记录与方法沉淀。",
    href: "/notes",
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

export default async function Page() {
  let home: HomeData | null = null;
  try {
    home = await apiGet<HomeData>("/home");
  } catch {
    home = null;
  }

  const featured = home?.featured.slice(0, 3) ?? [];
  const latest = home?.latest.slice(0, 6) ?? [];
  const counts = home?.counts ?? { notes: 0, work: 0, life: 0, resume: 0 };

  return (
    <>
      <section className="home-hero">
        <div className="container home-hero__inner">
          <p className="eyebrow">PERSONAL INDEX</p>
          <h1 className="home-hero__title">你好，我是 Bean。</h1>
          <p className="home-hero__description">
            后端工程师，在这里记录工作、学习与生活，也把值得留下的经验整理成一扇对外的窗。
          </p>
          <div className="home-hero__links">
            <Link className="button button--primary" href="/resume">
              查看简历 <span aria-hidden="true">↗</span>
            </Link>
            <Link className="button button--secondary" href="/about">
              关于我
            </Link>
          </div>
        </div>
      </section>

      <div className="container home-content">
        <section className="home-section" aria-labelledby="featured-heading">
          <div className="home-section__header">
            <div>
              <p className="section-kicker">SELECTED</p>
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
              <p className="section-kicker">EXPLORE</p>
              <h2 className="section-heading" id="sections-heading">内容板块</h2>
            </div>
            <span className="home-section__note">按主题浏览</span>
          </div>
          <div className="section-entries">
            {SECTIONS.map(({ key, label, description, href }) => (
              <SectionEntry
                count={counts[key]}
                description={description}
                href={href}
                key={key}
                title={label}
              />
            ))}
          </div>
        </section>

        <section className="home-section" aria-labelledby="latest-heading">
          <div className="home-section__header">
            <div>
              <p className="section-kicker">RECENTLY</p>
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
