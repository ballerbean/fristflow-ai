import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import {
  SAP_FLOW_OVERVIEW,
  SAP_KNOWLEDGE,
  SAP_KNOWLEDGE_GROUPS,
  type SapKnowledgeEntry,
} from "@/lib/sap-knowledge";
import { pageMetadata } from "@/lib/metadata";
import styles from "./sap-knowledge.module.css";

export const metadata: Metadata = pageMetadata({
  title: "SAP 知识专题 · MM / WM / QM",
  description:
    "从 SAP Community 精选整理的 MM 采购与库存、WM/EWM 仓储作业、QM 质量管理知识：结合业务场景、系统操作与行业解决方案，附原文链接。",
  path: "/ai/sap-knowledge",
});

function Field({ label, text }: { label: string; text: string }) {
  return (
    <p className={styles.why}>
      <span className={styles.whyLabel}>{label}</span>
      {text}
    </p>
  );
}

function EntryRow({ entry, index }: { entry: SapKnowledgeEntry; index: number }) {
  return (
    <article className={styles.pick} id={entry.id}>
      <p className={styles.pickNo} aria-hidden="true">
        {String(index + 1).padStart(2, "0")}
      </p>
      <div className={styles.pickBody}>
        <h3 className={styles.pickTitle}>{entry.title}</h3>
        <p className={styles.pickMeta}>
          {entry.author} · {entry.date}
          <span className={styles.pickTags}>{entry.tags.join(" / ")}</span>
        </p>
        <Field label="业务场景" text={entry.scenario} />
        <Field label="业务流程" text={entry.flow} />
        <Field label="系统操作" text={entry.operations} />
        <Field label="解决方案" text={entry.solution} />
        <Field label="集成关键点" text={entry.integration} />
        {entry.url ? (
          <p className={styles.source}>
            <a href={entry.url} target="_blank" rel="noreferrer">
              SAP Community 原文 ↗
            </a>
          </p>
        ) : (
          <p className={styles.source}>原创整理 · 场景已脱敏</p>
        )}
      </div>
    </article>
  );
}

export default function Page() {
  return (
    <div className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <p className={`u-label-latin ${styles.label}`}>SAP KNOWLEDGE · MM / WM / QM</p>
          <h1 className={`u-section ${styles.title}`}>
            <span className="u-line-mask">
              <span
                className="u-line-mask__inner"
                style={{ "--i": 0 } as CSSProperties}
              >
                SAP 知识专题
              </span>
            </span>
          </h1>
          <p className={styles.lede}>
            从 SAP Community 精选、逐篇核实原文后整理的 MM / WM(EWM) / QM
            知识：每篇结合业务场景、业务流程与系统操作，讲清一个行业问题如何用
            SAP 解决。观点归原作者，要点为转述提炼，判断请回原文核对。
            配套可交互的
            <Link href="/demos/sap-mm/"> SAP MM 知识图谱与小镇 →</Link>
          </p>
          <dl className={styles.facts}>
            <div>
              <dt>本期精选</dt>
              <dd>{SAP_KNOWLEDGE.length} 篇 · {SAP_KNOWLEDGE_GROUPS.length} 个分组</dd>
            </div>
            <div>
              <dt>整理方式</dt>
              <dd>核实原文后转述，业务 + 操作 + 集成三段式</dd>
            </div>
          </dl>
        </header>

        <section className={styles.group}>
          <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
          <p className={`u-label-latin ${styles.groupLabel}`}>END-TO-END OVERVIEW</p>
          <h2 className={styles.groupTitle}>MM-WM-QM 一体化全景</h2>
          <p className={styles.groupLede}>
            一张订单从需求到付款、从收货到发货：三模块如何分工，单据与库存状态如何流转。
            MM 管库存账与采购，WM/EWM 管仓位账与作业，QM 管库存状态的冻结与放行。
          </p>
          <div className={styles.flowTableWrap}>
            <table className={styles.flowTable}>
              <thead>
                <tr>
                  <th scope="col">阶段</th>
                  <th scope="col">模块</th>
                  <th scope="col">关键单据</th>
                  <th scope="col">库存 / 单据状态</th>
                </tr>
              </thead>
              <tbody>
                {SAP_FLOW_OVERVIEW.map((row) => (
                  <tr key={row.stage}>
                    <th scope="row">{row.stage}</th>
                    <td>{row.module}</td>
                    <td>{row.document}</td>
                    <td>{row.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {SAP_KNOWLEDGE_GROUPS.map((group) => {
          const entries = SAP_KNOWLEDGE.filter((entry) => entry.group === group.name);
          if (entries.length === 0) return null;
          return (
            <section key={group.name} className={styles.group}>
              <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
              <p className={`u-label-latin ${styles.groupLabel}`}>{group.latin}</p>
              <h2 className={styles.groupTitle}>{group.name}</h2>
              <p className={styles.groupLede}>{group.lede}</p>
            {group.name === "接口 FS 与集成" ? (
              <figure className={styles.mapFigure}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/sap-interface-knowledge-map.png"
                  alt="接口知识地图：外围系统把订单送进 SAP，谁打电话、包裹装什么、数量价格上锁、重复寄送、出错处理与每天对账"
                  width={1920}
                  height={1280}
                  loading="lazy"
                />
                <figcaption>
                  一张图看懂接口：谁生单谁打电话 · 每单有编号 · 数量价格上锁 ·
                  出错要回话 · 天天对账
                </figcaption>
              </figure>
            ) : null}
              <div>
                {entries.map((entry) => (
                  <EntryRow
                    key={entry.id}
                    entry={entry}
                    index={SAP_KNOWLEDGE.indexOf(entry)}
                  />
                ))}
              </div>
            </section>
          );
        })}

        <section className={styles.group}>
          <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
          <p className={`u-label-latin ${styles.groupLabel}`}>NOTE</p>
          <h2 className={styles.groupTitle}>说明</h2>
          <p className={styles.summary}>
            本页为个人学习整理：要点均为转述提炼，不整段复制原文；个别文章年代较早
            （ECC / 经典 WM 时代）已在文中标注适用系统，S/4HANA 落地前请对照
            SAP Help Portal 与本系统配置复核。后续按同一标准继续追加。
            想动手探索，去
            <Link href="/demos/sap-mm/"> SAP MM 知识图谱与小镇 </Link>
            里旋转图谱、下钻仓位。
          </p>
        </section>
      </div>
    </div>
  );
}
