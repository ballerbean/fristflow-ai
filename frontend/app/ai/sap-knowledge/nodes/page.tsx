import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import ReviewBadge from "@/components/ReviewBadge";
import { pageMetadata } from "@/lib/metadata";
import {
  SAP_GRAPH_DOMAINS,
  SAP_GRAPH_EDGE_COUNT,
  SAP_GRAPH_HREF,
  SAP_GRAPH_NODE_COUNT,
  SAP_GRAPH_NODES,
  sapGraphNeighbors,
  sapGraphNodeHref,
} from "@/lib/sap-graph";
import styles from "./nodes.module.css";

export const metadata: Metadata = pageMetadata({
  title: "SAP 后勤图谱概念页索引",
  description: `SAP 后勤知识图谱 · SAP 小镇的 ${SAP_GRAPH_NODE_COUNT} 个概念页索引：按 11 个域列出 MM、SD、QM、WM/EWM 节点，每页含 T-Code、关键表、反链与图谱邻居。`,
  path: "/ai/sap-knowledge/nodes",
});

export default function Page() {
  return (
    <div className={styles.page}>
      <div className="container">
        <nav aria-label="面包屑" className={styles.crumb}>
          <Link href="/ai/sap-knowledge">← SAP 知识专题</Link>
          <a href={SAP_GRAPH_HREF}>打开 SAP 后勤知识图谱 · SAP 小镇 →</a>
        </nav>
        <header className={styles.header}>
          <p className={`u-label-latin ${styles.label}`}>
            SAP LOGISTICS · CONCEPTS
          </p>
          <h1 className={`u-section ${styles.title}`}>
            <span className="u-line-mask">
              <span
                className="u-line-mask__inner"
                style={{ "--i": 0 } as CSSProperties}
              >
                图谱概念页
              </span>
            </span>
          </h1>
          <p className={styles.lede}>
            SAP 后勤知识图谱的 {SAP_GRAPH_NODE_COUNT} 个节点各有一页：
            {SAP_GRAPH_EDGE_COUNT} 条边决定每页的反链（谁指向我）与邻居。
            概念文案复用图谱节点说明，尚未逐条审阅，统一标「工作稿」；
            事务码与表名以所在系统版本（ECC / S/4HANA）为准。
          </p>
        </header>

        {SAP_GRAPH_DOMAINS.map((domain) => {
          const nodes = SAP_GRAPH_NODES.filter(
            (node) => node.domain === domain.id,
          );
          if (nodes.length === 0) return null;
          return (
            <section
              aria-labelledby={`domain-${domain.id}`}
              className={styles.domainGroup}
              key={domain.id}
            >
              <h2 className={styles.domainTitle} id={`domain-${domain.id}`}>
                {domain.label}
                <span className={styles.domainCount}>{nodes.length} 个节点</span>
              </h2>
              <ul className={styles.linkList}>
                {nodes.map((node) => (
                  <li key={node.id}>
                    <Link href={sapGraphNodeHref(node.id)}>
                      <span className={styles.linkTitle}>{node.label}</span>
                      <ReviewBadge status={node.reviewStatus} />
                      <span className={styles.linkMeta}>
                        {node.en} · {node.tcodes.join(" / ")} · 邻居{" "}
                        {sapGraphNeighbors(node.id).length} 个
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
