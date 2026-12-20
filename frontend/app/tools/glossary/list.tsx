"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { searchGlossary } from "@/lib/glossary";
import styles from "../tools.module.css";
export default function List() {
  const [q, setQ] = useState("");
  const all = useMemo(() => searchGlossary(q), [q]);
  const rows = all.slice(0, 120);
  return (
    <section className={styles.section}>
      <div className={styles.searchRow}>
        <input aria-label="搜索术语" className={styles.search} type="search" placeholder="搜中文或英文术语，如 采购订单 / Purchase Order" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className={styles.hits}>{all.length} 条{all.length > rows.length ? `（显示前 ${rows.length}）` : ""}</span>
      </div>
      <ul className={styles.toolList}>
        {rows.map((e) => (
          <li className={styles.toolItem} key={`${e.zh}|${e.en}|${e.source}`}>
            <div className={styles.toolLink}>
              <span className={styles.toolName}>{e.href ? <Link href={e.href}>{e.zh}</Link> : e.zh}</span>
              <span className={styles.toolMeta}>{e.en}</span>
              <span className={styles.toolDesc}>{e.note}（{e.source}）</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
