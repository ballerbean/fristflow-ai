import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { pageMetadata } from "@/lib/metadata";
import { WORKS } from "@/lib/works";
import { SAP_GRAPH_EDGE_COUNT, SAP_GRAPH_NODE_COUNT } from "@/lib/sap-graph";
import WorksList from "./works-list";
import styles from "./works.module.css";

export const metadata: Metadata = pageMetadata({
  title: "AI 作品",
  description: `可以直接在站内打开的 AI 作品：英语口语方法论、设计令牌工作台、SAP 主数据体检、多级 BOM 展开、SAP 后勤知识图谱 · SAP 小镇（${SAP_GRAPH_NODE_COUNT} 节点 / ${SAP_GRAPH_EDGE_COUNT} 边，MM/SD/QM/WM·EWM）与 Claude FDE 学习路径。`,
  path: "/ai/works",
});

export default function Page() {
  return (
    <div className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <p className={`u-label-latin ${styles.label}`}>WORKS · INTERACTIVE</p>
          <h1 className={`u-section ${styles.title}`}>
            <span className="u-line-mask">
              <span className="u-line-mask__inner" style={{ "--i": 0 } as CSSProperties}>
                AI 作品
              </span>
            </span>
          </h1>
          <p className={styles.lede}>
            {WORKS.length} 件可以直接在站内打开使用的作品：口语方法论、设计令牌工作台、
            两次基于 SAP 演示数据集的真实分析（主数据体检、多级 BOM 展开）、
            可探索的 SAP 后勤知识图谱 · SAP 小镇（{SAP_GRAPH_NODE_COUNT} 个节点、{SAP_GRAPH_EDGE_COUNT} 条边），
            以及 Claude FDE 学习路径精读。
          </p>
        </header>

        <span aria-hidden="true" className={`hairline-draw ${styles.listRule}`} />
        <WorksList works={WORKS} />
      </div>
    </div>
  );
}
