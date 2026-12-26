import Link from "next/link";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@/components/workbench/icons";
import { WORKS } from "@/lib/works";
import { TOOLS } from "@/lib/tools-registry";
import { ATLAS_CATEGORIES, ATLAS_PROMPTS } from "@/lib/prompt-atlas/data";

/**
 * AI 项目功能台：不是文章目录——作品、工具、提示词、晨报报表全部直达功能页，
 * 点开即用（作品进交互页、工具进工具页、提示词进可搜索复制的图书馆）。
 */
export default function AiProjectsPage() {
  return (
    <div className="wb-page">
      <header className="wb-pagehead4 wb-accent-ai wb-enter">
        <h1>AI 项目</h1>
        <p>功能台：{WORKS.length} 件可打开的作品、{TOOLS.length} 个工具、{ATLAS_PROMPTS.length} 条提示词、每日晨报报表。点开直接用。</p>
      </header>

      <section className="wb-section">
        <div className="wb-section-head"><h2>作品 · 打开即用</h2><Link href="/ai/works">全部作品<Icon name="arrow" size={16} /></Link></div>
        <div className="wb-grid">
          {WORKS.map((w) => (
            <Card key={w.slug} padding={0}>
              <Link href={w.href} className="wb-entry">
                <div className="wb-card-head"><span className="wb-icon-badge"><Icon name="ai" size={20} /></span><span className="wb-pick-tag">{w.latin}</span></div>
                <h2>{w.title}</h2><p>{w.description}</p>
                <span className="wb-entry-go">打开使用<Icon name="arrow" size={16} /></span>
              </Link>
            </Card>
          ))}
        </div>
      </section>

      <section className="wb-section">
        <div className="wb-section-head"><h2>提示词图书馆</h2><Link href="/prompt-atlas/library">搜索全部<Icon name="arrow" size={16} /></Link></div>
        <Card padding={0}><div className="wb-bento-card">
          <p>{ATLAS_PROMPTS.length} 条可复用提示词 · {ATLAS_CATEGORIES.length} 类场景，点开即可查看全文并一键复制。</p>
          <ul className="wb-card-links">
            {ATLAS_CATEGORIES.slice(0, 4).map((c) => (
              <li key={c.id}><Link href={`/prompt-atlas/library?cat=${c.id}`}>{c.name}<Icon name="arrow" size={16} /></Link></li>
            ))}
          </ul>
        </div></Card>
      </section>

      <section className="wb-section">
        <div className="wb-section-head"><h2>工具箱</h2><Link href="/tools">全部工具<Icon name="arrow" size={16} /></Link></div>
        <div className="wb-pick-list">
          {TOOLS.map((t) => (
            <Link key={t.href} href={t.href} className="wb-pick">
              <span className="wb-pick-tag">{t.meta}</span>
              <span className="wb-pick-main"><strong>{t.name}</strong><small>{t.description}</small></span>
              <Icon name="arrow" size={16} />
            </Link>
          ))}
        </div>
      </section>

      <section className="wb-section">
        <div className="wb-section-head"><h2>系统</h2></div>
        <div className="wb-pick-list">
          <Link href="/records/briefings" className="wb-pick"><span className="wb-pick-tag">报表</span><span className="wb-pick-main"><strong>晨报报表</strong><small>飞书多维表格索引站内呈现，每期云文档 + HTML 直达（登录区）</small></span><Icon name="arrow" size={16} /></Link>
          <Link href="/ai/x-picks" className="wb-pick"><span className="wb-pick-tag">精选</span><span className="wb-pick-main"><strong>X 精选</strong><small>AI 玩法帖子精选与解读</small></span><Icon name="arrow" size={16} /></Link>
          <Link href="/project" className="wb-pick"><span className="wb-pick-tag">项目</span><span className="wb-pick-main"><strong>独立项目</strong><small>项目与实验</small></span><Icon name="arrow" size={16} /></Link>
        </div>
      </section>
    </div>
  );
}
