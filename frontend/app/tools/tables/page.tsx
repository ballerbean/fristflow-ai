import type { Metadata } from "next";
import { pageMetadata } from "@/lib/metadata";
import List from "./list";
import styles from "../tools.module.css";
export const metadata: Metadata = pageMetadata({
  title: "字段 / 表速查",
  description: "搜表名、概念或 T-Code，反查数据落在哪张表。",
  path: "/tools/tables",
});
export default function Page() {
  return (
    <div className="page"><div className="container">
      <section className={styles.head}>
        <p className={`${styles.kicker} u-label-latin`}>TABLES</p>
        <h1 className={styles.title}>字段 / 表速查</h1>
        <p className={styles.lead}>搜表名、概念或 T-Code，反查数据落在哪张表。数据由图谱与 T-Code 清单派生，通用知识，无项目信息。</p>
      </section>
      <List />
    </div></div>
  );
}
