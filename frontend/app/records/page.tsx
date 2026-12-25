import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/metadata";
import styles from "../tools/tools.module.css";

export const metadata: Metadata = pageMetadata({
  title: "记录",
  description:
    "记录区索引：学习记录、数据报表与标签索引——学了什么、长了多少、按什么主题找，一页直达。",
  path: "/records",
});

const ENTRIES = [
  {
    href: "/docs",
    name: "文档归档",
    meta: "DOCS · ARCHIVE",
    description: "全部已发布文档按 SAP/AI/英语/阅读/生活归档，标签与搜索筛选。",
  },
  {
    href: "/notes",
    name: "学习记录",
    meta: "NOTES",
    description: "按时间沉淀的实践记录与方法结论，发布后在这里出现。",
  },
  {
    href: "/data",
    name: "数据报表",
    meta: "DATA · REPORTS",
    description: "连续学习、晨报轮转与内容增长的公开聚合数字，不展示学习明细。",
  },
  {
    href: "/tags",
    name: "标签索引",
    meta: "TAGS",
    description: "按主题横切全部公开内容，同一个标签下的文章与记录一并列出。",
  },
] as const;

/** 记录区落地页：此前 /records 无索引页直达 404，补齐四区入口的最后一块。 */
export default function Page() {
  return (
    <div className="page">
      <div className="container">
        <section className={styles.head}>
          <p className={`${styles.kicker} u-label-latin`}>RECORDS</p>
          <h1 className={styles.title}>记录</h1>
          <p className={styles.lead}>
            学了什么、长了多少、按什么主题找——记录区的三个入口都在这里。
            明细留在学习记录里，数字只公开聚合版。
          </p>
        </section>

        <ul aria-label="记录区入口" className={styles.toolList}>
          {ENTRIES.map((entry) => (
            <li className={styles.toolItem} key={entry.href}>
              <Link className={styles.toolLink} href={entry.href}>
                <span className={styles.toolName}>{entry.name} →</span>
                <span className={styles.toolMeta}>{entry.meta}</span>
                <span className={styles.toolDesc}>{entry.description}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
