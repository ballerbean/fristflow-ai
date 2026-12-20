import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/metadata";
import { EVIDENCE_FACTS, EVIDENCE_ITEMS } from "@/lib/evidence";
import styles from "../tools/tools.module.css";

export const metadata: Metadata = pageMetadata({
  title: "证据链",
  description: "作品证据完整度与可核查数字：每件作品能证明什么、点开哪里验证，一页看全。",
  path: "/evidence",
});

export default function Page() {
  return (
    <div className="page"><div className="container">
      <section className={styles.head}>
        <p className={`${styles.kicker} u-label-latin`}>EVIDENCE</p>
        <h1 className={styles.title}>证据链</h1>
        <p className={styles.lead}>
          面试官最爱问「你怎么证明」。这一页只放站内可核查的数字与入口：
          完整度按证据条目、站内直达、技术构成计算，不编造访问量与外部背书。
        </p>
      </section>
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>可核查数字</h2>
        <ul className={styles.toolList}>
          {EVIDENCE_FACTS.map((f) => (
            <li className={styles.toolItem} key={f.label}>
              <Link className={styles.toolLink} href={f.href}>
                <span className={styles.toolName}>{f.label} →</span>
                <span className={styles.toolMeta}>{f.value}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>作品证据（按完整度）</h2>
        <ul className={styles.toolList}>
          {EVIDENCE_ITEMS.map(({ work, completeness, star }) => (
            <li className={styles.toolItem} key={work.slug}>
              <div className={`${styles.toolLink} ${styles.toolLinkStatic}`}>
                <span className={styles.toolName}><Link href={work.href}>{work.title} →</Link></span>
                <span className={styles.toolMeta}>完整度 {completeness}%</span>
                <span className={styles.toolDesc}>
                  <strong>背景</strong>　{star.situation}<br /><strong>任务</strong>　{star.task}<br /><strong>行动</strong>　{star.action}<br /><strong>结果</strong>　{star.result}
                </span>
              </div>
            </li>
          ))}
        </ul>
        <p className={styles.note}>需要带走一页纸时，看<Link href="/resume/one-page">简历一页版</Link>（可打印为 PDF，公开版不含联系方式）。</p>
      </section>
    </div></div>
  );
}
