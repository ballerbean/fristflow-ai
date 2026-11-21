import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/metadata";
import { WORKS } from "@/lib/works";
import styles from "./works.module.css";

export const metadata: Metadata = pageMetadata({
  title: "作品",
  description: "可以直接打开的两件作品：英语口语方法论与设计令牌工作台。",
  path: "/ai/works",
});

export default function Page() {
  return (
    <div className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <p className={`u-label-latin ${styles.label}`}>WORKS · INTERACTIVE</p>
          <h1 className={`u-section ${styles.title}`}>作品</h1>
          <p className={styles.lede}>
            两件可以直接在站内使用的作品：一份把英语口语拆成可执行路线的笔记，
            一个把设计令牌拆成可拖动参数的实时工作台。
          </p>
        </header>

        <ul className={styles.list}>
          {WORKS.map((work) => (
            <li className={styles.item} key={work.slug}>
              <Link aria-label={`打开作品：${work.title}`} className={styles.row} href={work.href}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img alt="" className={styles.cover} src={work.cover} />
                <span className={styles.body}>
                  <span className={`u-label-latin ${styles.itemLabel}`}>{work.latin}</span>
                  <span className={styles.itemTitle}>{work.title}</span>
                  <span className={styles.itemDesc}>{work.description}</span>
                  <span className={styles.tech}>
                    {work.tech.map((tag) => (
                      <span className={styles.techTag} key={tag}>
                        {tag}
                      </span>
                    ))}
                  </span>
                </span>
                <span aria-hidden="true" className={styles.arrow}>
                  →
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
