import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Heatmap,
  ProgressBar,
  ReportBarChart,
  ReportLineChart,
} from "@/components/charts";
import { activeNavZoneId, NAV_ZONES } from "@/lib/navigation";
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
import { SAP_KNOWLEDGE } from "@/lib/sap-knowledge";
import { SAP_GRAPH_EDGES, SAP_GRAPH_NODES } from "@/lib/sap-graph";
import { STATIC_SEARCH_ENTRIES } from "@/lib/search-index";
import { WORKS } from "@/lib/works";
import { X_PICKS } from "@/lib/x-picks";

/**
 * 报表组（R1+R2+R3+R7 简版）防回归：
 * 当前计数必须与内容 lib 一致，历史锚点只认已知图谱节点数并标估算，
 * 学习聚合数字自洽，/data 入口在导航与搜索中各挂一次。
 */
describe("报表快照地基", () => {
  it("currentSnapshot 从各 lib 真实派生", () => {
    const snapshot = currentSnapshot("2026-12-19");
    expect(snapshot.date).toBe("2026-12-19");
    expect(snapshot.works).toBe(WORKS.length);
    expect(snapshot.xPicks).toBe(X_PICKS.length);
    expect(snapshot.sapKnowledge).toBe(SAP_KNOWLEDGE.length);
    expect(snapshot.graphNodes).toBe(SAP_GRAPH_NODES.length);
    expect(snapshot.graphEdges).toBe(SAP_GRAPH_EDGES.length);
    expect(snapshot.concepts).toBe(SAP_GRAPH_NODES.length);
    expect(snapshot.tools).toBe(7); // 工具箱注册表 7 件
  });

  it("历史锚点：图谱节点 41 → 47 → 55，历史段标估算", () => {
    expect(SNAPSHOT_ANCHORS.map((anchor) => anchor.date)).toEqual([
      "2026-12-15",
      "2026-12-16",
      "2026-12-19",
    ]);
    expect(SNAPSHOT_ANCHORS.map((anchor) => anchor.graphNodes)).toEqual([
      41, 47, 55,
    ]);
    expect(SNAPSHOT_ANCHORS[0].estimated).toBe(true);
    expect(SNAPSHOT_ANCHORS[1].estimated).toBe(true);
    expect(SNAPSHOT_ANCHORS[2].estimated).toBe(false);
    expect(SNAPSHOT_ANCHORS[2].graphEdges).toBe(107);
  });

  it("allSnapshots 按日期升序且同日不重复", () => {
    const snapshots = allSnapshots("2026-12-19");
    expect(snapshots.map((snapshot) => snapshot.date)).toEqual([
      "2026-12-15",
      "2026-12-16",
      "2026-12-19",
    ]);
    const later = allSnapshots("2026-12-26");
    expect(later).toHaveLength(4);
    expect(later[3].date).toBe("2026-12-26");
    expect(later[3].graphNodes).toBe(SAP_GRAPH_NODES.length);
  });

  it("totalContent 不重复计概念页与边数", () => {
    const snapshot = currentSnapshot("2026-12-19");
    expect(totalContent(snapshot)).toBe(
      WORKS.length + X_PICKS.length + SAP_KNOWLEDGE.length + SAP_GRAPH_NODES.length + snapshot.tools,
    );
  });
});

describe("学习聚合数据", () => {
  it("晨报连续 7 天，SAP 轮转篇数合计与期数一致", () => {
    expect(LEARNING.briefing.streakDays).toBe(7);
    expect(LEARNING.briefing.totalDays).toBe(7);
    const sapTotal = LEARNING.sapRotation.reduce(
      (sum, item) => sum + item.count,
      0,
    );
    expect(sapTotal).toBe(LEARNING.briefing.totalDays);
    expect(LEARNING.sapRotation.map((item) => item.module)).toEqual([
      "MM",
      "WM",
      "QM",
      "SD",
    ]);
  });

  it("英语 97/144，剩余与预计学完日期自洽", () => {
    expect(LEARNING.english.doneLessons).toBe(97);
    expect(LEARNING.english.totalLessons).toBe(144);
    expect(englishRemaining()).toBe(47);
    expect(englishFinishDate()).toBe("2027-02-04");
  });

  it("热力图近 90 天，只有晨报期内的 7 天有记录", () => {
    const days = heatmapDays();
    expect(days).toHaveLength(90);
    expect(days[days.length - 1].date).toBe(LEARNING.asOf);
    const active = days.filter((day) => day.count > 0);
    expect(active).toHaveLength(7);
    expect(active[0].date).toBe(LEARNING.briefing.startDate);
    expect(active.every((day) => day.count === 3)).toBe(true);
  });
});

describe("报表入口与图表", () => {
  it("/data 挂在记录区，搜索索引有且仅有一条", () => {
    const records = NAV_ZONES.find((zone) => zone.id === "records");
    expect(records?.links.some((link) => link.href === "/data")).toBe(true);
    expect(activeNavZoneId("/data")).toBe("records");
    const entries = STATIC_SEARCH_ENTRIES.filter(
      (entry) => entry.href === "/data",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe("数据报表");
  });

  it("四种图表均为纯 SVG 且带无障碍标签", () => {
    const line = renderToStaticMarkup(
      createElement(ReportLineChart, {
        labels: ["12-15", "12-19"],
        series: [{ label: "总量", values: [77, 91], color: "var(--color-accent)" }],
        ariaLabel: "折线测试",
      }),
    );
    expect(line).toContain("<svg");
    expect(line).toContain('aria-label="折线测试"');
    expect(line).toContain("91");

    const bar = renderToStaticMarkup(
      createElement(ReportBarChart, {
        items: [{ label: "MM", value: 2 }],
        unit: " 篇",
        ariaLabel: "柱状测试",
      }),
    );
    expect(bar).toContain("<svg");
    expect(bar).toContain("2 篇");

    const heat = renderToStaticMarkup(
      createElement(Heatmap, { days: heatmapDays(), ariaLabel: "热力图测试" }),
    );
    expect(heat).toContain("<svg");
    expect(heat).toContain("2026-12-19 · 3 个学习单元");

    const progress = renderToStaticMarkup(
      createElement(ProgressBar, { value: 97, max: 144, ariaLabel: "进度测试" }),
    );
    expect(progress).toContain('role="progressbar"');
    expect(progress).toContain('aria-valuenow="97"');
  });
});
