import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/metadata";
import { PP_FI_DRAFT_EDGES, PP_FI_DRAFT_NODES } from "@/lib/sap-pp-fi";
import { SAP_GRAPH_EDGE_COUNT, SAP_GRAPH_NODE_COUNT } from "@/lib/sap-graph";
import styles from "../../../tools/tools.module.css";

export const metadata: Metadata = pageMetadata({
  title: "PP / FI 节点草案（预览）",
  description: "SAP 后勤图谱向 PP 生产与 FI 财务扩容的节点草案预览，尚未并入图谱计数。",
  path: "/ai/sap-knowledge/pp-fi",
});

export default function Page() {
  return (
    <div className="page"><div className="container">
      <section className={styles.head}>
        <p className={`${styles.kicker} u-label-latin`}>PP / FI · DRAFT</p>
        <h1 className={styles.title}>PP / FI 节点草案</h1>
        <p className={styles.lead}>
          图谱现为 {SAP_GRAPH_NODE_COUNT} 节点 / {SAP_GRAPH_EDGE_COUNT} 边（MM/WM/QM/SD 后勤主线）。
          下面 {PP_FI_DRAFT_NODES.length} 个 PP/FI 节点是扩容草案预览，尚未并入图谱与小镇；
          正式入图谱时需同步 3D 主文件、概念页与计数断言，避免两处数据漂移。
        </p>
      </section>
      {(["PP", "FI"] as const).map((mod) => (
        <section className={styles.section} key={mod}>
          <h2 className={styles.sectionTitle}>{mod === "PP" ? "PP 生产计划" : "FI 财务会计"}</h2>
          <ul className={styles.toolList}>
            {PP_FI_DRAFT_NODES.filter((n) => n.module === mod).map((n) => (
              <li className={styles.toolItem} key={n.id}>
                <div className={styles.toolLink}>
                  <span className={styles.toolName}>{n.label}（{n.en}）</span>
                  <span className={styles.toolMeta}>{n.tcodes.join(" / ")}</span>
                  <span className={styles.toolDesc}>{n.description}<br />关键表：{n.tables.join("、")}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>草案边（与后勤的衔接）</h2>
        <ul className={styles.toolList}>
          {PP_FI_DRAFT_EDGES.map(([a, b, label]) => (
            <li className={styles.toolItem} key={`${a}-${b}`}>
              <div className={styles.toolLink}><span className={styles.toolDesc}>{a} → {b}：{label}</span></div>
            </li>
          ))}
        </ul>
        <p className={styles.note}>返回 <Link href="/ai/sap-knowledge">SAP 知识专题</Link> · <Link href="/ai/sap-knowledge/nodes">图谱概念页</Link></p>
      </section>
    </div></div>
  );
}
