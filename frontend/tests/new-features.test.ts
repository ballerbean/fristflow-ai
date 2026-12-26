import { describe, expect, it } from "vitest";
import { FLASHCARDS, domainMastery, dueQueue, gradeCard, masterySummary } from "@/lib/flashcards";
import { DEFAULT_FS_DRAFT, buildFsMarkdown } from "@/lib/fs-template";
import { INTERVIEW_QUESTIONS, filterQuestions, pickQuestion } from "@/lib/interview";
import { searchTables, TABLE_ENTRIES } from "@/lib/tables";
import { searchGlossary, GLOSSARY } from "@/lib/glossary";
import { EVIDENCE_ITEMS, evidenceCompleteness } from "@/lib/evidence";
import { WORKS } from "@/lib/works";
import { RSS_STATIC_ITEMS, rssStaticItemsXml } from "@/lib/rss-items";
import { PP_FI_DRAFT_EDGES, PP_FI_DRAFT_NODES } from "@/lib/sap-pp-fi";
import { SAP_GRAPH_EDGE_COUNT, SAP_GRAPH_NODE_COUNT } from "@/lib/sap-graph";
import { isPublishable, loadBriefingIndex, parseBriefingIndex } from "@/lib/briefing-index";
import { TOOLS, TOOL_COUNT } from "@/lib/tools-registry";
import { currentSnapshot } from "@/lib/reports";
import { searchStaticEntries, STATIC_SEARCH_ENTRIES } from "@/lib/search-index";
import { FS_SECTIONS, INTEGRATION_PATTERNS } from "@/lib/interface-integration";
import { config as middlewareConfig } from "@/middleware";

describe("闪卡间隔复习 + 四态", () => {
  it("卡组与图谱节点一一对应", () => {
    expect(FLASHCARDS).toHaveLength(SAP_GRAPH_NODE_COUNT);
  });
  it("答对拉长间隔并推进四态，答错重置", () => {
    let p = gradeCard(undefined, "good", "2026-12-20");
    expect(p.due).toBe("2026-12-21");
    expect(p.mastery).toBe("learning");
    p = gradeCard(p, "good", "2026-12-21");
    expect(p.mastery).toBe("mastered");
    expect(p.due).toBe("2026-12-24");
    const lapsed = gradeCard(p, "again", "2026-12-24");
    expect(lapsed.streak).toBe(0);
    expect(lapsed.mastery).toBe("learning");
  });
  it("到期队列与掌握汇总自洽", () => {
    const progress = { [FLASHCARDS[0]!.id]: gradeCard(undefined, "good", "2026-12-19") };
    expect(dueQueue(progress, "2026-12-20", 5)[0]!.id).toBe(FLASHCARDS[0]!.id);
    const s = masterySummary(progress);
    expect(s.unseen + s.learning + s.mastered + s.teachable).toBe(SAP_GRAPH_NODE_COUNT);
    expect(domainMastery(progress).reduce((a, d) => a + d.total, 0)).toBe(SAP_GRAPH_NODE_COUNT);
  });
});

describe("FS 生成器 / 题库 / 速查 / 词典", () => {
  it("五段式 Markdown 含字段表与待确认清单", () => {
    const md = buildFsMarkdown(DEFAULT_FS_DRAFT);
    for (const s of FS_SECTIONS) expect(md).toContain(s.title);
    expect(md).toContain("| 订单号 | poNum |");
    expect(md).toContain("- [ ]");
  });
  it("题库 60+ 题，筛选与抽题可用", () => {
    expect(INTERVIEW_QUESTIONS.length).toBeGreaterThanOrEqual(60);
    expect(filterQuestions("全部", "排障").length).toBeGreaterThan(0);
    expect(pickQuestion(INTERVIEW_QUESTIONS, 3)).toBe(INTERVIEW_QUESTIONS[3]);
  });
  it("表速查与术语词典可搜", () => {
    expect(TABLE_ENTRIES.length).toBeGreaterThan(20);
    expect(searchTables("EKKO").length).toBeGreaterThan(0);
    expect(GLOSSARY.length).toBeGreaterThan(SAP_GRAPH_NODE_COUNT);
    expect(searchGlossary("Purchase").length).toBeGreaterThan(0);
  });
});

describe("证据链 / RSS / PP-FI 草案 / 工具注册表", () => {
  it("证据完整度 0-100 且按完整度排序", () => {
    expect(EVIDENCE_ITEMS).toHaveLength(WORKS.length);
    for (const item of EVIDENCE_ITEMS) {
      expect(item.completeness).toBe(evidenceCompleteness(item.work));
      expect(item.completeness).toBeGreaterThan(0);
      expect(item.completeness).toBeLessThanOrEqual(100);
    }
  });
  it("RSS 静态条目生成合法 item 且转义", () => {
    const xml = rssStaticItemsXml("https://example.com");
    expect(xml).toContain("<item>");
    expect(RSS_STATIC_ITEMS.length).toBeGreaterThan(TOOLS.length);
  });
  it("PP/FI 草案不污染图谱计数", () => {
    expect(SAP_GRAPH_NODE_COUNT).toBe(55);
    expect(SAP_GRAPH_EDGE_COUNT).toBe(107);
    const ids = new Set(PP_FI_DRAFT_NODES.map((n) => n.id));
    for (const [a, b] of PP_FI_DRAFT_EDGES) { expect(ids.has(a)).toBe(true); expect(ids.has(b)).toBe(true); }
  });
  it("STAR 逐件具体：四字段互不重复、无模板句与待补回退", () => {
    for (const field of ["situation", "task", "action", "result"] as const) {
      const values = EVIDENCE_ITEMS.map((i) => i.star[field]);
      expect(new Set(values).size).toBe(values.length);
      for (const v of values) {
        expect(v.length).toBeGreaterThan(30);
        expect(v).not.toContain("待补");
        expect(v).not.toContain("见作品页背景");
        expect(v).not.toContain("站内可直接打开验证");
      }
    }
  });
  it("报表工具数与注册表一致", () => {
    expect(currentSnapshot("2026-12-20").tools).toBe(TOOL_COUNT);
    expect(INTEGRATION_PATTERNS).toHaveLength(4);
  });
});

describe("晨报索引草稿 + 搜索升级", () => {
  it("晨报草稿页在 middleware 鉴权范围内，未登录不可见标题", () => {
    expect(middlewareConfig.matcher).toContain("/records/briefings");
    expect(middlewareConfig.matcher).toContain("/records/briefings/:path*");
    expect(middlewareConfig.matcher).toContain("/me/:path*");
  });
  it("私有索引解析保留登录区链接、剥离 link_hash、默认草稿未公开（合成夹具）", () => {
    const parsed = parseBriefingIndex({
      source: "fixture",
      entries: [
        { date: "2026-01-01", title: "合成标题甲", link: "https://example.com/a",
          link_hash: "deadbeef", status: "draft", is_public: false, desensitized: false },
        { date: "2026-01-02", title: "合成标题乙" },
        { date: 20260103, title: "类型不对丢弃" },
        "垃圾行",
      ],
      quarantined: [{ date: "2026-01-04", title: "隔离条目不进页面" }],
    });
    expect(parsed.available).toBe(true);
    expect(parsed.entries).toHaveLength(2);
    for (const e of parsed.entries) {
      expect(isPublishable(e)).toBe(false);
      expect(e).not.toHaveProperty("link_hash");
    }
    expect(parsed.entries[1]).toMatchObject({ status: "draft", is_public: false, desensitized: false });
    expect(parsed.entries[0].link).toBe("https://example.com/a"); // 仅登录区报表渲染，公开页零泄漏另行验证
    expect(JSON.stringify(parsed)).not.toContain("隔离条目");
  });
  it("私有数据文件不存在时回退空索引不抛错（构建/页面兜底）", () => {
    const missing = loadBriefingIndex("/nonexistent/briefing_index.private.json");
    expect(missing).toEqual({ source: "", entries: [], available: false, base_url: "" });
    expect(parseBriefingIndex(null).available).toBe(false);
    expect(parseBriefingIndex("垃圾").entries).toEqual([]);
  });
  it("同义词与新入口可搜", () => {
    expect(searchStaticEntries("事务码").length).toBeGreaterThan(0);
    expect(searchStaticEntries("闪卡").some((e) => e.href === "/tools/flashcards")).toBe(true);
    expect(searchStaticEntries("证据链").some((e) => e.href === "/evidence")).toBe(true);
    expect(STATIC_SEARCH_ENTRIES.some((e) => e.kind === "T-Code")).toBe(true);
    expect(STATIC_SEARCH_ENTRIES.some((e) => e.kind === "数据表")).toBe(true);
  });
});
