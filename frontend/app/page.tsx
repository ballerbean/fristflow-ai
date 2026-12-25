"use client";
// 主页 v4：hero 双栏（文案+真实预览卡）+ 不等尺寸 bento + 精选/时间线。
import Link from "next/link";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@/components/workbench/icons";
import Reveal from "@/components/workbench/Reveal";
const PICKS = [
  ["SAP 后勤知识图谱 · SAP小镇", "MM/SD/QM/WM 可玩图谱，9 个异常场景", "/sap", "图谱"],
  ["每日晨报系统", "AI 新闻 + SAP 深读 + 英语一课，每天 09:00", "/records/briefings", "系统"],
  ["接口 FS 五段式方法", "概述/逻辑/触发/字段/报文，脱敏方法论", "/ai/interface-integration", "方法"],
  ["提示词档案馆", "可复用的提示词收藏与分类", "/prompt-atlas", "收藏"],
];
const SKILLS = ["SAP MM", "P2P 全流程", "接口 FS", "MM-FI 集成", "AI 工作流", "晨报系统", "知识图谱", "提示词工程"];
export default function HomePage() {
  return (
    <div className="wb-page">
      <section className="wb-hero4">
        <div className="wb-hero4-copy">
          <div className="wb-status"><span className="wb-dot" />晨报运行中 · 每日 09:00 投递</div>
          <h1>把每天接触的一切，<br /><span className="wb-grad">AI 化</span>。</h1>
          <p>我是 Bean，SAP MM 顾问。接口 FS、晨报、知识图谱与技能系统都沉淀在这里——既是工作台，也是作品集。</p>
          <div className="wb-hero-actions">
            <Button label="进入 SAP 小镇" variant="primary" href="/sap" />
            <Button label="简历一页纸" variant="ghost" href="/resume/one-page" />
          </div>
          <div className="wb-hero-meta"><span>55 图谱节点</span><i /><span>107 知识边</span><i /><span>3 大类归档</span></div>
        </div>
        <a href="/demos/sap-logistics/" className="wb-preview" aria-label="进入 SAP 后勤知识图谱 · SAP小镇">
          <div className="wb-preview-bar"><span /><span /><span /><em>sap-logistics</em></div>
          <div className="wb-preview-media">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/sap-logistics-graph-preview.png" alt="SAP 后勤知识图谱节点图预览" />
            <span className="wb-preview-enter">进入图谱<Icon name="arrow" size={14} /></span>
          </div>
          <div className="wb-preview-foot"><strong>SAP 后勤知识图谱 · SAP小镇</strong><small>MM / SD / QM / WM · 55 节点可玩图谱，点击进入</small></div>
        </a>
      </section>
      <section className="wb-bento4">
        <Reveal className="wb-span2">
          <Card padding={0}><div className="wb-bento-card wb-card-sap">
            <div className="wb-card-head"><span className="wb-icon-badge"><Icon name="town" size={22} /></span><Badge label="SAP · 本职" variant="info" /></div>
            <h2>SAP</h2><p>后勤知识图谱·SAP小镇、接口方法论、MM 知识笔记。P2P、库存、估价、MRP、发票校验与 MM-FI 集成深读，9 个异常场景可玩。</p>
            <div className="wb-card-stat">55 节点 · 107 边 · 11 域</div>
            <ul className="wb-card-links">
              <li><Link href="/sap">SAP小镇图谱<Icon name="arrow" size={14} /></Link></li>
              <li><Link href="/ai/sap-knowledge">知识专题<Icon name="arrow" size={14} /></Link></li>
              <li><Link href="/ai/interface-integration">接口集成<Icon name="arrow" size={14} /></Link></li>
            </ul>
          </div></Card>
        </Reveal>
        <Reveal delay={70}>
          <Card padding={0}><div className="wb-bento-card wb-card-ai">
            <div className="wb-card-head"><span className="wb-icon-badge"><Icon name="ai" size={22} /></span><Badge label="AI" variant="success" /></div>
            <h2>AI 项目</h2><p>晨报系统、更新管理室、技能包与 AI 作品。</p>
            <div className="wb-card-stat">晨报每日运行</div>
            <ul className="wb-card-links">
              <li><Link href="/ai/works">AI 作品集<Icon name="arrow" size={14} /></Link></li>
              <li><Link href="/prompt-atlas">提示词档案馆<Icon name="arrow" size={14} /></Link></li>
              <li><Link href="/ai/x-picks">X 精选<Icon name="arrow" size={14} /></Link></li>
            </ul>
          </div></Card>
        </Reveal>
        <Reveal delay={120}>
          <Card padding={0}><div className="wb-bento-card wb-card-docs">
            <div className="wb-card-head"><span className="wb-icon-badge"><Icon name="docs" size={22} /></span><Badge label="DOCS" variant="neutral" /></div>
            <h2>文档归档</h2><p>全部文档按类目与标签归档，可搜索。</p>
            <div className="wb-card-stat">SAP / AI / 英语 / 阅读</div>
            <ul className="wb-card-links">
              <li><Link href="/docs">全部文档<Icon name="arrow" size={14} /></Link></li>
              <li><Link href="/records/briefings">晨报归档<Icon name="arrow" size={14} /></Link></li>
            </ul>
          </div></Card>
        </Reveal>
        <Reveal delay={160} className="wb-span2">
          <Card padding={0}><div className="wb-bento-card wb-card-skills">
            <div className="wb-card-head"><span className="wb-icon-badge"><Icon name="grid" size={22} /></span><Badge label="技能" variant="neutral" /></div>
            <h2>能力栈</h2>
            <div className="wb-skill-tags">{SKILLS.map((s) => <span key={s}>{s}</span>)}</div>
            <div className="wb-timeline">
              <div><strong>现在</strong><span>MM 核心端到端 + MM-FI，接口为差异化</span></div>
              <div><strong>每日</strong><span>晨报 09:00 · SAP 深读轮换 · 英语一课</span></div>
              <div><strong>沉淀</strong><span>图谱、方法论与技能系统持续归档</span></div>
            </div>
          </div></Card>
        </Reveal>
      </section>
      <Reveal>
        <section className="wb-section">
          <div className="wb-section-head"><h2>精选</h2><Link href="/docs">全部文档<Icon name="arrow" size={14} /></Link></div>
          <div className="wb-pick-list">
            {PICKS.map(([t, d, h, tag]) => (
              <Link key={t} href={h} className="wb-pick">
                <Badge label={tag} variant="neutral" />
                <span className="wb-pick-main"><strong>{t}</strong><small>{d}</small></span>
                <Icon name="arrow" size={16} />
              </Link>
            ))}
          </div>
        </section>
      </Reveal>
    </div>
  );
}
