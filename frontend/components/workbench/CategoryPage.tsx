"use client";
// 类目页（UI 重做）：页头 + 卡片网格，图标/层级/hover 抬升。
import Link from "next/link";
import { Badge } from "@astryxdesign/core/Badge";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "./icons";
export interface Entry { tag: string; title: string; desc: string; href: string; icon?: string }
export default function CategoryPage({ title, intro, entries, accent = "sap" }: { title: string; intro: string; entries: Entry[]; accent?: string }) {
  return (
    <div className="wb-page">
      <header className={`wb-pagehead4 wb-accent-${accent} wb-enter`}><div className="wb-eyebrow">{accent.toUpperCase()} · 工作台</div><h1>{title}</h1><p>{intro}</p></header>
      <section className="wb-grid">
        {entries.map((e, idx) => (
          <Card key={e.href + e.title} padding={0}>
            <Link href={e.href} className="wb-entry wb-enter" style={{ animationDelay: `${idx * 60}ms` }}>
              <div className="wb-card-head"><span className="wb-icon-badge"><Icon name={e.icon ?? "grid"} size={22} /></span><Badge label={e.tag} variant="neutral" /></div>
              <h2>{e.title}</h2><p>{e.desc}</p>
              <span className="wb-entry-go">打开<Icon name="arrow" size={15} /></span>
            </Link>
          </Card>
        ))}
      </section>
    </div>
  );
}
