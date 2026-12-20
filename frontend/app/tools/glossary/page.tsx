import type { Metadata } from "next";
import { pageMetadata } from "@/lib/metadata";
import List from "./list";
import styles from "../tools.module.css";
export const metadata: Metadata = pageMetadata({
  title: "SAP 术语词典",
  description: "SAP 术语中英对照与一句解释，培训与面试快速查。",
  path: "/tools/glossary",
});
export default function Page() {
  return (
    <div className="page"><div className="container">
      <section className={styles.head}>
        <p className={`${styles.kicker} u-label-latin`}>GLOSSARY</p>
        <h1 className={styles.title}>SAP 术语词典</h1>
        <p className={styles.lead}>SAP 术语中英对照与一句解释，培训与面试快速查。数据由图谱与 T-Code 清单派生，通用知识，无项目信息。</p>
      </section>
      <List />
    </div></div>
  );
}
