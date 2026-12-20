import type { Metadata } from "next";
import { pageMetadata } from "@/lib/metadata";
import Interview from "./interview";
import styles from "../tools.module.css";
export const metadata: Metadata = pageMetadata({
  title: "面试题库",
  description: "SAP 后勤与 AI 面试题库：概念、场景、排障三类，先答再看要点，自评卡壳自动标记。",
  path: "/tools/interview",
});
export default function Page() {
  return (
    <div className="page"><div className="container">
      <section className={styles.head}>
        <p className={`${styles.kicker} u-label-latin`}>INTERVIEW</p>
        <h1 className={styles.title}>面试题库</h1>
        <p className={styles.lead}>练的是表达不是记忆：先口头答一遍，再展开要点对照。自评「卡壳」的题只标记在本机，方便回炉；要点只给框架，不编造项目经历。</p>
      </section>
      <Interview />
    </div></div>
  );
}
