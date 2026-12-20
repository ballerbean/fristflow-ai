import type { Metadata } from "next";
import type { CSSProperties } from "react";
import {
  Heatmap,
  ProgressBar,
  ReportBarChart,
  ReportLineChart,
} from "@/components/charts";
import { pageMetadata } from "@/lib/metadata";
import {
  LEARNING,
  SNAPSHOT_ANCHORS,
  allSnapshots,
  currentSnapshot,
  englishFinishDate,
  englishRemaining,
  heatmapDays,
  totalContent,
} from "@/lib/reports";
import styles from "./data.module.css";

export const metadata: Metadata = pageMetadata({
  title: "数据报表",
  description:
    "学习驾驶舱与内容增长报表：连续学习天数、近 90 天热力图、SAP 深读轮转、英语进度与站点内容增长曲线。公开版只展示聚合数字。",
  path: "/data",
});

export default function Page() {
  const snapshots = allSnapshots();
  const current = currentSnapshot();
  const total = totalContent(current);
  const heat = heatmapDays();
  const activeDays = heat.filter((day) => day.count > 0).length;
  const englishPct = Math.round(
    (LEARNING.english.doneLessons / LEARNING.english.totalLessons) * 1000,
  ) / 10;
  const sapTotal = LEARNING.sapRotation.reduce((sum, item) => sum + item.count, 0);

  return (
    <div className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <p className={`u-label-latin ${styles.label}`}>DATA · REPORTS</p>
          <h1 className={`u-section ${styles.title}`}>
            <span className="u-line-mask">
              <span
                className="u-line-mask__inner"
                style={{ "--i": 0 } as CSSProperties}
              >
                数据报表
              </span>
            </span>
          </h1>
          <p className={styles.lede}>
            学了多少、内容长了多少，放在一页看全。公开版只展示聚合数字与趋势，
            不展示学习明细；当前计数由站内内容库实时派生，历史段为锚点估算并已注明。
          </p>
          <dl className={styles.facts}>
            <div>
              <dt>连续学习</dt>
              <dd>{LEARNING.briefing.streakDays} 天（{LEARNING.briefing.startDate} 起）</dd>
            </div>
            <div>
              <dt>内容总量</dt>
              <dd>{total} 条（作品 / 精选 / 知识 / 图谱节点 / 工具）</dd>
            </div>
            <div>
              <dt>SAP 图谱</dt>
              <dd>{current.graphNodes} 节点 · {current.graphEdges} 边</dd>
            </div>
            <div>
              <dt>英语进度</dt>
              <dd>
                {LEARNING.english.doneLessons} / {LEARNING.english.totalLessons} 课（{englishPct}%）
              </dd>
            </div>
          </dl>
        </header>

        <section className={styles.group}>
          <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
          <p className={`u-label-latin ${styles.groupLabel}`}>LEARNING COCKPIT</p>
          <h2 className={styles.groupTitle}>学习驾驶舱</h2>
          <p className={styles.groupLede}>
            每日晨报一期：SAP 深读一篇、《新概念英语第一册》一课、11 本书体系一节。
            数据截至 {LEARNING.asOf}，共 {LEARNING.briefing.totalDays} 期未断。
          </p>

          <div className={styles.stats}>
            <div className={styles.stat}>
              <p className={styles.statValue}>{LEARNING.briefing.streakDays} 天</p>
              <p className={styles.statLabel}>连续学习（近 {LEARNING.briefing.streakDays} 天全勤；此前无晨报记录，不做对比）</p>
            </div>
            <div className={styles.stat}>
              <p className={styles.statValue}>{sapTotal} 篇</p>
              <p className={styles.statLabel}>SAP 深读累计（MM → WM → QM → SD 轮转）</p>
            </div>
            <div className={styles.stat}>
              <p className={styles.statValue}>{LEARNING.books.totalBooks} 本</p>
              <p className={styles.statLabel}>
                阅读体系每日一节，当前进度标记 {LEARNING.books.cursorDone} 已完成，下一个 {LEARNING.books.cursorNext}
              </p>
            </div>
          </div>

          <h3 className={styles.chartTitle}>近 90 天学习热力图</h3>
          <Heatmap
            days={heat}
            ariaLabel={`近 90 天学习热力图：${activeDays} 天有学习记录，自 ${LEARNING.briefing.startDate} 起连续 ${LEARNING.briefing.streakDays} 天`}
          />
          <p className={styles.chartNote}>
            每格一天，朱橙为当日完成 SAP 深读 + 英语 + 读书三个学习单元。
            {LEARNING.briefing.startDate} 之前无晨报记录，灰格只代表无记录，不代表未学习。
          </p>

          <h3 className={styles.chartTitle}>SAP 深读模块轮转分布</h3>
          <ReportBarChart
            items={LEARNING.sapRotation.map((item) => ({
              label: item.module,
              value: item.count,
            }))}
            unit=" 篇"
            ariaLabel={`SAP 深读轮转分布：${LEARNING.sapRotation.map((item) => `${item.module} ${item.count} 篇`).join("，")}`}
          />
          <p className={styles.chartNote}>
            按 MM → WM → QM → SD 轮转顺序与 {LEARNING.asOf} 为 QM 一期回推，共 {sapTotal} 篇。
          </p>
        </section>

        <section className={styles.group}>
          <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
          <p className={`u-label-latin ${styles.groupLabel}`}>CONTENT GROWTH</p>
          <h2 className={styles.groupTitle}>内容增长</h2>
          <p className={styles.groupLede}>
            站点厚了多少、哪类内容在长。当前值由内容库实时计数；
            历史锚点中只有图谱节点数是已知事实，其余计数以当前值占位并标为估算，
            之后每周追加真实快照，曲线随时间变厚。
          </p>

          <h3 className={styles.chartTitle}>内容总量与图谱规模</h3>
          <ReportLineChart
            labels={snapshots.map((snapshot) => snapshot.date.slice(5))}
            series={[
              {
                label: "内容总量（条）",
                values: snapshots.map(totalContent),
                color: "var(--color-accent)",
              },
              {
                label: "图谱节点（个）",
                values: snapshots.map((snapshot) => snapshot.graphNodes),
                color: "var(--color-primary)",
              },
            ]}
            ariaLabel={`内容增长曲线：${snapshots.map((snapshot) => `${snapshot.date} 内容总量 ${totalContent(snapshot)} 条、图谱 ${snapshot.graphNodes} 节点`).join("；")}`}
          />
          <p className={styles.chartNote}>
            内容总量 = AI 作品 + X 精选 + SAP 知识 + 图谱节点（概念页）+ 工具；
            图谱边数是关系数，不计入内容条数。历史段除图谱节点外为锚点估算。
          </p>

          <h3 className={styles.chartTitle}>当前内容构成</h3>
          <ReportBarChart
            items={[
              { label: "图谱节点 / 概念页", value: current.concepts },
              { label: "SAP 知识专题", value: current.sapKnowledge },
              { label: "X 精选", value: current.xPicks },
              { label: "AI 作品", value: current.works },
              { label: "站内工具", value: current.tools },
            ]}
            unit=" 条"
            ariaLabel={`当前内容构成：图谱节点 ${current.concepts}、SAP 知识 ${current.sapKnowledge}、X 精选 ${current.xPicks}、AI 作品 ${current.works}、站内工具 ${current.tools}`}
          />

          <h3 className={styles.chartTitle}>图谱规模里程碑</h3>
          <ul className={styles.milestones}>
            {SNAPSHOT_ANCHORS.map((anchor) => (
              <li key={anchor.date} className={styles.milestone}>
                <span className={styles.milestoneDate}>{anchor.date}</span>
                <span>
                  图谱 {anchor.graphNodes} 节点
                  {anchor.estimated ? "（其余计数为锚点估算）" : ` / ${anchor.graphEdges} 边（真实计数）`}
                  {anchor.note ? `——${anchor.note}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className={styles.group}>
          <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
          <p className={`u-label-latin ${styles.groupLabel}`}>ENGLISH</p>
          <h2 className={styles.groupTitle}>英语学习</h2>
          <p className={styles.groupLede}>
            《新概念英语第一册》每日一课，连续 {LEARNING.briefing.streakDays} 天未断。
          </p>
          <div className={styles.stats}>
            <div className={styles.stat}>
              <p className={styles.statValue}>
                {LEARNING.english.doneLessons} / {LEARNING.english.totalLessons} 课
              </p>
              <p className={styles.statLabel}>已学课次 / 全册（{englishPct}%）</p>
            </div>
            <div className={styles.stat}>
              <p className={styles.statValue}>{englishRemaining()} 课</p>
              <p className={styles.statLabel}>剩余课次</p>
            </div>
            <div className={styles.stat}>
              <p className={styles.statValue}>{englishFinishDate()}</p>
              <p className={styles.statLabel}>按每日一课推算的学完日期</p>
            </div>
          </div>
          <ProgressBar
            value={LEARNING.english.doneLessons}
            max={LEARNING.english.totalLessons}
            ariaLabel={`英语进度 ${LEARNING.english.doneLessons} / ${LEARNING.english.totalLessons} 课，${englishPct}%`}
          />
          <p className={styles.chartNote}>
            预计学完日期按每日一课、不断更推算，仅作节奏参照。
          </p>
        </section>

        <section className={styles.group}>
          <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
          <p className={`u-label-latin ${styles.groupLabel}`}>NOTE</p>
          <h2 className={styles.groupTitle}>口径说明</h2>
          <p className={styles.summary}>
            本页为公开聚合版：只展示总量、趋势与连续天数，不展示学习明细与未学清单。
            当前内容计数由站内内容库实时派生；历史锚点中图谱节点数（41 → 47 → 55）
            为已知里程碑，其余历史计数无记录、以当前值占位并标注估算，不冒充精确历史。
            学习数据截至 {LEARNING.asOf}，随晨报推进更新。
          </p>
        </section>
      </div>
    </div>
  );
}
