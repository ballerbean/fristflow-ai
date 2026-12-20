"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { searchTables } from "@/lib/tables";
import styles from "../tools.module.css";
export default function List() {
  const [q, setQ] = useState("");
  const rows = useMemo(() => searchTables(q), [q]);
  return (
    <section className={styles.section}>
      <div className={styles.searchRow}>
        <input aria-label="搜索数据表" className={styles.search} type="search" placeholder="搜表名 / 概念 / T-Code，如 EKKO、采购订单、Purchase Order、ME23N" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className={styles.hits}>{rows.length} 张表</span>
      </div>
      <ul className={styles.toolList}>
        {rows.map((e) => (
          <li className={styles.toolItem} key={e.table}>
            <div className={styles.toolLink}>
              <span className={styles.toolName}>{e.table}</span>
              <span className={styles.toolMeta}>{e.tcodes.join(" / ") || "—"}</span>
              <span className={styles.toolDesc}>
                {e.concepts.map((c) => <span key={c.href + c.label}><Link href={c.href}>{c.label}</Link>（{c.domain}） </span>)}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
