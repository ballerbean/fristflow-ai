import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/metadata";
import { FS_SECTIONS, INTEGRATION_CHECKLIST, INTEGRATION_PATTERNS } from "@/lib/interface-integration";
import styles from "../../tools/tools.module.css";

export const metadata: Metadata = pageMetadata({
  title: "SAP 接口集成专题",
  description: "SAP 与外围系统接口的通用模式、FS 五段式写法与幂等/重试/对账清单。脱敏通用版，示例全部虚构。",
  path: "/ai/interface-integration",
});

export default function Page() {
  return (
    <div className="page"><div className="container">
      <section className={styles.head}>
        <p className={`${styles.kicker} u-label-latin`}>INTERFACE INTEGRATION</p>
        <h1 className={styles.title}>SAP 接口集成专题</h1>
        <p className={styles.lead}>
          接口工作最容易翻车的地方不在调通，而在重复建单、变更丢失和失败没人看。
          这一页把通用模式、FS 写法和联调清单沉淀成可复用的方法；全部为脱敏通用表述，
          示例虚构，不含任何真实项目、客户、单号与地址。落地工具见
          <Link href="/tools/fs-generator"> 接口 FS 模板生成器</Link>。
        </p>
      </section>
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>四种通用模式</h2>
        <ul className={styles.toolList}>
          {INTEGRATION_PATTERNS.map((p) => (
            <li className={styles.toolItem} key={p.id}>
              <div className={styles.toolLink}>
                <span className={styles.toolName}>{p.name}</span>
                <span className={styles.toolMeta}>{p.direction}</span>
                <span className={styles.toolDesc}>
                  适用：{p.when}<br />触发：{p.trigger}<br />幂等：{p.idempotency}<br />失败：{p.failure}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>FS 五段式：写什么、不写什么</h2>
        <ul className={styles.toolList}>
          {FS_SECTIONS.map((s) => (
            <li className={styles.toolItem} key={s.title}>
              <div className={styles.toolLink}>
                <span className={styles.toolName}>{s.title}</span>
                <span className={styles.toolDesc}>写：{s.write}<br />不写：{s.avoid}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>联调前清单</h2>
        <ul className={styles.toolList}>
          {INTEGRATION_CHECKLIST.map((item) => (
            <li className={styles.toolItem} key={item}>
              <div className={styles.toolLink}><span className={styles.toolDesc}>{item}</span></div>
            </li>
          ))}
        </ul>
        <p className={styles.note}>相关：<Link href="/ai/sap-knowledge">SAP 知识专题</Link> · <Link href="/tools/interview">面试题库（接口场景题）</Link> · <Link href="/evidence">证据链</Link></p>
      </section>
    </div></div>
  );
}
