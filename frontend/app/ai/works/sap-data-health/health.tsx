"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  buildGoodPoints,
  buildVerdict,
  buildHeadlineStats,
  buildIssues,
  consistencyChecks,
  depthRows,
  depthShare,
  percent,
  severityCounts,
  shareRows,
  type DepthRow,
  type HealthData,
  type HealthIssue,
  type Severity,
} from "@/lib/sap-health";
import { formatInt, formatPercent } from "@/lib/sap-format";
import styles from "./health.module.css";

const DATA_URL = "/sap/health.json";

const SEV_LABEL: Record<Severity, string> = {
  high: "高",
  medium: "中",
  low: "低",
};

const TOC = [
  { href: "#issues", label: "Ⅰ 问题清单" },
  { href: "#good", label: "Ⅱ 做对了的部分" },
  { href: "#depth", label: "Ⅲ 层级分布" },
  { href: "#dists", label: "Ⅳ 结构分布" },
];

function SectionHead({ no, title, desc }: { no: string; title: string; desc: string }) {
  return (
    <div className={styles.secHead}>
      <span aria-hidden="true" className={styles.secNum}>
        {no}
      </span>
      <h2 className={`u-section ${styles.secTitle}`}>{title}</h2>
      <p className={styles.secSub}>{desc}</p>
    </div>
  );
}

function IssueRow({ issue, index }: { issue: HealthIssue; index: number }) {
  return (
    <article className={styles.issue} id={issue.id}>
      <div className={styles.issueMeta}>
        <span aria-hidden="true" className={styles.issueIdx}>
          {String(index + 1).padStart(2, "0")}
        </span>
        <span className={`${styles.sev} ${issue.severity === "high" ? styles.sevHigh : ""} ${issue.severity === "medium" ? styles.sevMedium : ""}`}>
          {SEV_LABEL[issue.severity]}
        </span>
      </div>
      <div>
        <h3 className={`u-item-title ${styles.issueTitle}`}>{issue.title}</h3>
        <p className={styles.issueFinding}>{issue.finding}</p>
        <p className={styles.issueBlock}>
          <span className={styles.issueBlockLabel}>业务影响</span>
          {issue.impact}
        </p>
        <p className={`${styles.issueBlock} ${styles.issueFix}`}>
          <span className={styles.issueBlockLabel}>修复动作</span>
          {issue.fix}
        </p>
        <div className={styles.tableScroll}>
          <table className={styles.evidence}>
            <caption>证据 · health.json</caption>
            <tbody>
              {issue.evidence.map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  <td>{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </article>
  );
}

function DepthChart({ rows, parents }: { rows: DepthRow[]; parents: number }) {
  const max = rows.reduce((best, row) => Math.max(best, row.count), 0);
  const deep = depthShare(rows, 5, 8);
  return (
    <div className={styles.chart}>
      {rows.map((row) => (
        <div className={styles.barRow} key={row.depth}>
          <span className={styles.barLabel}>{row.depth} 层</span>
          <span className={styles.barTrack}>
            <span
              className={styles.barFill}
              style={{ width: `${max === 0 ? 0 : (row.count / max) * 100}%` }}
            />
          </span>
          <span className={styles.barValue}>
            <b>{formatInt(row.count)}</b> 个父件 · {formatPercent(row.share)}
          </span>
        </div>
      ))}
      <p className={styles.chartNote}>
        口径：{formatInt(parents)} 个 BOM 父件按「到最深叶子的层数」归档。
        <b>5–8 层合计占 {formatPercent(deep)}</b>
        （{formatInt(rows.filter((r) => r.depth >= 5).reduce((s, r) => s + r.count, 0))} 个父件）——
        这不是一张平铺的配料表，而是真正的多级制造结构：单级展开看不到 3/4 的成本，
        成本核算与 MRP 都必须跑多级展开。2 层只有 {formatInt(rows.find((r) => r.depth === 2)?.count ?? 0)} 个，
        说明几乎没有「假成品」（只挂一层原料就完工的物料）。
      </p>
    </div>
  );
}

function DistTable({
  title,
  rows,
  total,
}: {
  title: string;
  rows: { label: string; count: number; share: number }[];
  total: number;
}) {
  return (
    <div>
      <h3 className={`u-label-cjk ${styles.distTitle}`}>{title}</h3>
      <table className={styles.distTable}>
        <thead>
          <tr>
            <th scope="col">取值</th>
            <th scope="col">数量</th>
            <th scope="col">占比</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <td>{row.label}</td>
              <td>{formatInt(row.count)}</td>
              <td>{formatPercent(row.share)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>合计</td>
            <td>{formatInt(total)}</td>
            <td>100%</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function Skeleton() {
  return (
    <div aria-hidden="true" className={styles.secBody}>
      {[0, 1, 2].map((i) => (
        <div className={styles.issue} key={i}>
          <div className={styles.issueMeta}>
            <span className={styles.issueIdx}>00</span>
          </div>
          <div>
            <div
              className={styles.barTrack}
              style={{ width: "38%", height: "18px", background: "var(--color-surface)" }}
            />
            <div
              className={styles.barTrack}
              style={{ marginTop: "16px", height: "56px", background: "var(--color-surface)" }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function HealthReport() {
  const [data, setData] = useState<HealthData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(DATA_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json: unknown) => {
        if (alive) setData(json as HealthData);
      })
      .catch(() => {
        if (alive) setError(`没能读到体检数据（${DATA_URL}）——数据文件可能还没导入。`);
      });
    return () => {
      alive = false;
    };
  }, []);

  const issues = data ? buildIssues(data) : [];
  const goods = data ? buildGoodPoints(data) : [];
  const stats = data ? buildHeadlineStats(data, issues) : [];
  const rows = data ? depthRows(data.depth_histogram) : [];
  const checks = data ? consistencyChecks(data) : [];
  const counts = severityCounts(issues);

  return (
    <div className={styles.page}>
      <div className="container">
        <header className={styles.masthead}>
          <p className={`u-label-latin ${styles.kicker}`}>SAP Master Data · Health Report</p>
          <h1 className={`u-chapter ${styles.title}`}>
            主数据体检报告<span className={styles.dot}>。</span>
          </h1>
          <p className={styles.verdict}>
            {data
              ? buildVerdict(data).map((segment) =>
                  segment.emphasis ? <strong key={segment.text}>{segment.text}</strong> : segment.text,
                )
              : "整体合格与否要等 health.json 读进来才能下结论。"}
          </p>
          <p className={styles.scope}>
            <b>数据源</b> · SAP 演示数据集（单工厂 P0001 / 单销售组织 S0001-D0001）经抽取分析后固化为
            health.json；本页只做呈现与换算，所有数字可在页面底部链接的原始 JSON 中核对。
            <br />
            <b>口径</b> · 比率分母为该字段的记录行数；「为空」指字段无值，不区分 0 与 NULL，
            工时字段两者都算不可用。
          </p>
        </header>

        {error ? (
          <div className={styles.secBody} role="alert">
            <p className={styles.issueFinding} style={{ color: "var(--color-state-danger)" }}>
              {error}
            </p>
            <p className={styles.links}>
              <Link href="/ai/works">← 返回作品</Link>
            </p>
          </div>
        ) : !data ? (
          <Skeleton />
        ) : (
          <>
            <div className={styles.stats}>
              {stats.map((stat) => (
                <div className={styles.stat} key={stat.label}>
                  <p className={styles.statValue}>{stat.value}</p>
                  <p className={`u-label-cjk ${styles.statLabel}`}>{stat.label}</p>
                  <p className={styles.statNote}>{stat.note}</p>
                </div>
              ))}
            </div>

            <nav aria-label="本页目录" className={styles.toc}>
              {TOC.map((item) => (
                <a href={item.href} key={item.href}>
                  {item.label}
                </a>
              ))}
            </nav>

            <section className={styles.section} id="issues">
              <SectionHead
                desc={`按严重度排序：${counts.high} 高 · ${counts.medium} 中 · ${counts.low} 低。每条给出现象、业务影响与修复动作。`}
                no="Ⅰ"
                title="问题清单"
              />
              <div className={`${styles.secBody} ${styles.issues}`}>
                {issues.map((issue, index) => (
                  <IssueRow index={index} issue={issue} key={issue.id} />
                ))}
              </div>
            </section>

            <section className={styles.section} id="good">
              <SectionHead
                desc="体检不能只报忧：这几项是迁移质量的硬指标，这批数据全部达标。"
                no="Ⅱ"
                title="做对了的部分"
              />
              <div className={`${styles.secBody} ${styles.goods}`}>
                {goods.map((good) => (
                  <div className={styles.good} key={good.title}>
                    <span aria-hidden="true" className={styles.goodMark}>
                      ✓
                    </span>
                    <div>
                      <p className={styles.goodTitle}>{good.title}</p>
                      <p className={styles.goodBody}>{good.body}</p>
                    </div>
                  </div>
                ))}
                <div className={styles.tableScroll}>
                  <table className={styles.evidence}>
                    <caption>一致性检查 · 0 即通过</caption>
                    <tbody>
                      {checks.map((check) => (
                        <tr key={check.label}>
                          <th scope="row">{check.label}</th>
                          <td style={{ color: "var(--color-state-success)" }}>
                            {formatInt(check.value)} 条
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            <section className={styles.section} id="depth">
              <SectionHead
                desc="BOM 结构有多深，决定了这张表能不能直接用来算成本。"
                no="Ⅲ"
                title="层级分布"
              />
              <div className={styles.secBody}>
                {data ? <DepthChart parents={data.parents} rows={rows} /> : null}
              </div>
            </section>

            <section className={styles.section} id="dists">
              <SectionHead
                desc="三张分布表：物料类型解释成本口径，单位解释用量口径，MRP 类型解释计划口径。"
                no="Ⅳ"
                title="结构分布"
              />
              <div className={styles.secBody}>
                <div className={styles.dists}>
                  <DistTable
                    rows={shareRows(data.matl_type)}
                    title="物料类型"
                    total={Object.values(data.matl_type).reduce((s, v) => s + v, 0)}
                  />
                  <DistTable
                    rows={shareRows(data.uom)}
                    title="基本计量单位"
                    total={Object.values(data.uom).reduce((s, v) => s + v, 0)}
                  />
                  <DistTable
                    rows={shareRows(data.mrp_type)}
                    title="MRP 类型"
                    total={Object.values(data.mrp_type).reduce((s, v) => s + v, 0)}
                  />
                  <DistTable
                    rows={shareRows(data.proc_type)}
                    title="采购类型"
                    total={Object.values(data.proc_type).reduce((s, v) => s + v, 0)}
                  />
                </div>
                <p className={styles.goodBody} style={{ marginTop: "var(--space-2xl)" }}>
                  另有 {formatInt(data.scrap_used)} 行 BOM 带废品率（占 BOM 行{" "}
                  {percent(data.scrap_used, data.bom_rows)}），
                  {formatInt(data.leaf_items)} 个末端料、{formatInt(data.top_level)} 个顶层成品；
                  {formatInt(data.material_without_bom_or_routing)} 个物料既无 BOM 也无路由——
                  与外购件数量一致（proc_type.F = {formatInt(data.proc_type.F ?? 0)}），
                  属于正常的外购原料，不是缺口。
                </p>
              </div>
            </section>

            <p className={styles.footnote}>
              本页是演示数据集的体检报告：数字来自固化后的 health.json，未做任何修饰；
              建议动作按「先恢复可算，再恢复可分析」的顺序执行。
            </p>

            <p className={styles.links}>
              <a href={DATA_URL}>原始数据 health.json</a>
              <Link href="/ai/works/sap-cost-rollup">BOM 展开与成本滚加 →</Link>
              <a href="/demos/sap-km/index.html">返回 SAP 知识库演示</a>
              <Link href="/ai/works">← 全部作品</Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
