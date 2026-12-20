import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/metadata";
import { EVIDENCE_FACTS, EVIDENCE_ITEMS } from "@/lib/evidence";
import { SAP_GRAPH_EDGE_COUNT, SAP_GRAPH_NODE_COUNT } from "@/lib/sap-graph";
import PrintButton from "../PrintButton";
import styles from "./one-page.module.css";

export const metadata: Metadata = pageMetadata({
  title: "简历一页版",
  description: "一页 A4 简历（公开版，不含联系方式），可打印或另存为 PDF，内容与站内作品同源。",
  path: "/resume/one-page",
});

/** T5 简历一页 PDF：公开版无联系方式；打印样式锁定 A4 一页。 */
export default function Page() {
  const top = EVIDENCE_ITEMS.slice(0, 3);
  return (
    <div className="page"><div className="container">
      <div className={styles.toolbar}>
        <p className={styles.toolbarText}>
          公开版一页简历（不含电话/邮箱）。点「下载 PDF」后在打印对话框选「另存为 PDF」；
          完整版见<Link href="/resume">简历页</Link>。
        </p>
        <PrintButton name="Gregory" />
      </div>
      <article className={styles.sheet}>
        <header className={styles.header}>
          <h1 className={styles.name}>Gregory · SAP 后勤顾问</h1>
          <p className={styles.role}>MM / WM / QM / SD · 接口 FS · AI 自动化</p>
        </header>
        <section>
          <h2 className={styles.h2}>能力结构</h2>
          <ul className={styles.list}>
            <li>SAP 后勤主线：采购 P2P、库存、发票校验、销售 O2C、质量检验、仓储 WM/EWM 的流程与配置排查。</li>
            <li>接口集成：外围系统与 SAP 的单据同步、字段映射、幂等/重试/对账设计与 FS 编写（五段式）。</li>
            <li>AI 自动化：把学习、报表与顾问日常工具做成可演示的站内系统，数据脱敏、证据可核查。</li>
          </ul>
        </section>
        <section>
          <h2 className={styles.h2}>代表作（站内可打开验证）</h2>
          <ul className={styles.list}>
            {top.map(({ work }) => (
              <li key={work.slug}><strong>{work.title}</strong> — {work.description}（{work.evidence.join("；")}）</li>
            ))}
            <li><strong>SAP 后勤知识图谱 · SAP 小镇</strong> — {SAP_GRAPH_NODE_COUNT} 节点 / {SAP_GRAPH_EDGE_COUNT} 边，概念页、闪卡与题库同源派生。</li>
          </ul>
        </section>
        <section>
          <h2 className={styles.h2}>可核查数字</h2>
          <p className={styles.facts}>{EVIDENCE_FACTS.map((f) => `${f.label}：${f.value}`).join(" · ")}</p>
          <p className={styles.facts}>学习与内容增长见站内「数据报表」公开聚合版；证据明细见「证据链」页。</p>
        </section>
        <footer className={styles.footer}>fristflow-ai 个人门户 · 本页与站内作品同源生成，公开版不含联系方式与真实项目信息。</footer>
      </article>
    </div></div>
  );
}
