import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { CSSProperties } from "react";
import ReviewBadge from "@/components/ReviewBadge";
import { pageMetadata } from "@/lib/metadata";
import { SAP_KNOWLEDGE } from "@/lib/sap-knowledge";
import {
  SAP_GRAPH_HREF,
  SAP_GRAPH_NODES,
  sapGraphDomainLabel,
  sapGraphIncoming,
  sapGraphNeighbors,
  sapGraphNode,
  sapGraphNodeHref,
  sapGraphOutgoing,
  sapNodeKnowledgeEntryIds,
  type SapGraphNode,
} from "@/lib/sap-graph";
import styles from "../nodes.module.css";

/** 55 个概念页全部静态生成；未知 id 走 notFound()。 */
export function generateStaticParams(): { id: string }[] {
  return SAP_GRAPH_NODES.map((node) => ({ id: node.id }));
}

export const dynamic = "force-static";
/** 55 个 id 之外一律 404，不按需生成未知概念页。 */
export const dynamicParams = false;

type Params = Promise<{ id: string }>;

export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const { id } = await params;
  const node = sapGraphNode(id);
  if (!node) return { title: "SAP 后勤图谱概念页" };
  return pageMetadata({
    title: `${node.label} · SAP 后勤图谱概念`,
    description: node.description,
    path: sapGraphNodeHref(node.id),
  });
}

function NodeLinks({
  title,
  nodes,
  emptyText,
}: {
  title: string;
  nodes: SapGraphNode[];
  emptyText: string;
}) {
  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>{title}</h2>
      {nodes.length > 0 ? (
        <ul className={styles.linkList}>
          {nodes.map((node) => (
            <li key={node.id}>
              <Link href={sapGraphNodeHref(node.id)}>
                <span className={styles.linkTitle}>{node.label}</span>
                <span className={styles.linkMeta}>
                  {sapGraphDomainLabel(node.domain)} · {node.en}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.body}>{emptyText}</p>
      )}
    </section>
  );
}

export default async function Page({ params }: { params: Params }) {
  const { id } = await params;
  const node = sapGraphNode(id);
  if (!node) notFound();

  const incoming = sapGraphIncoming(node.id);
  const outgoing = sapGraphOutgoing(node.id);
  const neighbors = sapGraphNeighbors(node.id);
  const sameDomain = SAP_GRAPH_NODES.filter(
    (item) => item.domain === node.domain && item.id !== node.id,
  );
  const entryIds = new Set(sapNodeKnowledgeEntryIds(node.id));
  const relatedEntries = SAP_KNOWLEDGE.filter((entry) => entryIds.has(entry.id));

  return (
    <div className={styles.page}>
      <div className="container">
        <nav aria-label="面包屑" className={styles.crumb}>
          <Link href="/ai/sap-knowledge">SAP 知识专题</Link>
          <Link href="/ai/sap-knowledge/nodes">图谱概念页</Link>
          <a href={SAP_GRAPH_HREF}>在图谱中打开 SAP 小镇 →</a>
        </nav>

        <header className={styles.header}>
          <p className={`u-label-latin ${styles.label}`}>
            {sapGraphDomainLabel(node.domain)} · {node.en}
          </p>
          <h1 className={`u-section ${styles.title}`}>
            <span className="u-line-mask">
              <span
                className="u-line-mask__inner"
                style={{ "--i": 0 } as CSSProperties}
              >
                {node.label}
              </span>
            </span>{" "}
            <ReviewBadge status={node.reviewStatus} />
          </h1>
          <p className={styles.lede}>{node.description}</p>
          <dl className={styles.facts}>
            <div>
              <dt>所属域</dt>
              <dd>{sapGraphDomainLabel(node.domain)}</dd>
            </div>
            <div>
              <dt>图谱层级</dt>
              <dd>
                {node.level === 1
                  ? "1 · 核心"
                  : node.level === 2
                    ? "2 · 常用"
                    : "3 · 进阶"}
              </dd>
            </div>
            <div>
              <dt>常用 T-Code</dt>
              <dd className={styles.mono}>{node.tcodes.join(" · ")}</dd>
            </div>
            <div>
              <dt>关键表</dt>
              <dd className={styles.mono}>{node.tables.join(" · ")}</dd>
            </div>
            <div>
              <dt>图谱邻居</dt>
              <dd>{neighbors.length} 个（数据来自图谱边）</dd>
            </div>
            <div>
              <dt>内容分级</dt>
              <dd>
                {node.reviewStatus}
                {node.reviewStatus === "工作稿"
                  ? "：复用图谱文案，尚未逐条审阅"
                  : "：已逐条核对"}
              </dd>
            </div>
          </dl>
        </header>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>实操与面试提示</h2>
          <p className={styles.body}>{node.tip}</p>
          <p className={styles.note}>
            本页为个人学习整理（场景已脱敏）：事务码、移动类型与配置路径以所在
            系统版本（ECC / S/4HANA）为准，上线操作以项目文档为准。
          </p>
        </section>

        <NodeLinks
          emptyText="图谱中暂无节点指向本概念。"
          nodes={incoming}
          title="反链：谁指向我"
        />
        <NodeLinks
          emptyText="图谱中本概念暂无出边。"
          nodes={outgoing}
          title="下一步：我指向谁"
        />
        <NodeLinks
          emptyText="同域暂无其他节点。"
          nodes={sameDomain}
          title={`同域节点 · ${sapGraphDomainLabel(node.domain)}`}
        />

        {relatedEntries.length > 0 ? (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>相关专题文章</h2>
            <ul className={styles.linkList}>
              {relatedEntries.map((entry) => (
                <li key={entry.id}>
                  <Link href={`/ai/sap-knowledge#${entry.id}`}>
                    <span className={styles.linkTitle}>{entry.title}</span>
                    <ReviewBadge status={entry.url ? "已审阅" : "工作稿"} />
                    <span className={styles.linkMeta}>{entry.group}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
