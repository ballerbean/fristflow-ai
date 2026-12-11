import type { CSSProperties } from "react";
import Link from "next/link";
import { CATEGORY_META, categoryChapter } from "@/lib/content";

export type ProjectTab = "features" | "articles" | "prompt-atlas" | "ai-works";

const TABS: { key: ProjectTab; href: string; label: string; latin: string }[] = [
  { key: "features", href: "/project/features", label: "功能墙", latin: "FEATURES" },
  { key: "articles", href: "/project", label: "文章", latin: "ARTICLES" },
  { key: "prompt-atlas", href: "/prompt-atlas", label: "Prompt Atlas", latin: "ATLAS" },
  { key: "ai-works", href: "/ai/works", label: "AI 作品", latin: "AI WORKS" },
];

/** 项目板块共用页头：分类首屏 + 功能/文章二级目录。 */
export default function ProjectHeader({ active }: { active: ProjectTab }) {
  const meta = CATEGORY_META.project;
  /** 放宽为 string，避免字面量真值判断把 meta 收窄成 never。 */
  const overview: string = meta.overview;
  const { no, tone } = categoryChapter("project");
  const toneStyle = { "--project-tone": `var(--chapter-${tone})` } as CSSProperties;

  return (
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

      <nav aria-label="项目二级目录" className="project-tabs" style={toneStyle}>
        {TABS.map((tab) => {
          const current = tab.key === active;
          return (
            <Link
              aria-current={current ? "page" : undefined}
              className="project-tabs__link"
              href={tab.href}
              key={tab.key}
            >
              <span className="project-tabs__label">{tab.label}</span>
              <span aria-hidden="true" className="project-tabs__latin u-label-latin">
                {tab.latin}
              </span>
            </Link>
          );
        })}
      </nav>
    </section>
  );
}
