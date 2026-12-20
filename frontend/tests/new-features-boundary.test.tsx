import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DataPage from "@/app/data/page";
import EvidencePage from "@/app/evidence/page";
import ResumeOnePage from "@/app/resume/one-page/page";
import { GET as rssGet } from "@/app/rss.xml/route";
import {
  FLASHCARDS,
  addDays,
  dueQueue,
  gradeCard,
  masterySummary,
  parseFlashcardProgress,
  sessionQueueIds,
  type ProgressMap,
} from "@/lib/flashcards";
import {
  INTERVIEW_QUESTIONS,
  parseStuckQuestionIds,
  pickQuestion,
} from "@/lib/interview";
import { DEFAULT_FS_DRAFT, buildFsMarkdown, validateFsDraft } from "@/lib/fs-template";
import {
  SNAPSHOT_ANCHORS,
  addDaysISO,
  allSnapshots,
  currentSnapshot,
  heatmapDays,
} from "@/lib/reports";
import {
  allocateAmount,
  calcTax,
  formatMoney,
  formatTaxSummary,
  fromGross,
  fromNet,
  roundMoney,
  summarizeLines,
} from "@/lib/tax";
import { parseTcodeFavorites, searchTcodes } from "@/lib/tcodes";
import { GLOSSARY, searchGlossary } from "@/lib/glossary";
import { searchTables } from "@/lib/tables";
import { evidenceCompleteness } from "@/lib/evidence";
import { searchStaticEntries } from "@/lib/search-index";
import { escapeXml, rssStaticItemsXml } from "@/lib/rss-items";
import type { WorkEntry } from "@/lib/works";

/**
 * 新功能边界回归：空输入、极值、重复、localStorage 损坏、数据不一致。
 * 每条对应一次实测发现的 bug，修法见各 lib 注释。
 */

describe("闪卡：损坏进度与会话队列", () => {
  it("localStorage 各种损坏形态都不崩、坏条目丢弃、未知 id 丢弃", () => {
    for (const raw of [null, 123, "x", [], undefined]) {
      expect(parseFlashcardProgress(raw)).toEqual({});
    }
    const id = FLASHCARDS[0]!.id;
    const cleaned = parseFlashcardProgress({
      [id]: { streak: 2.9, due: "2026-12-20", mastery: "bogus", reviews: -3, lapses: "x" },
      "no-such-card": { streak: 1, due: "2026-12-20", mastery: "learning", reviews: 1, lapses: 0 },
      [FLASHCARDS[1]!.id]: { streak: 1, due: "2026-02-30", mastery: "learning", reviews: 1, lapses: 0 },
      [FLASHCARDS[2]!.id]: "garbage",
    });
    expect(Object.keys(cleaned)).toEqual([id]);
    expect(cleaned[id]).toEqual({
      streak: 2, due: "2026-12-20", mastery: "mastered", reviews: 0, lapses: 0,
    });
  });

  it("损坏进度不污染掌握汇总（四态之和恒等于卡数）", () => {
    const bad = {
      [FLASHCARDS[0]!.id]: { streak: NaN, due: "bogus", mastery: "bogus", reviews: NaN, lapses: -1 },
    } as unknown as ProgressMap;
    const s = masterySummary(bad);
    expect(s.unseen + s.learning + s.mastered + s.teachable).toBe(FLASHCARDS.length);
    // 坏条目被丢弃后该卡回到未学队列，而不是永久消失
    expect(dueQueue(bad, "2026-12-20", FLASHCARDS.length)[0]!.id).toBe(FLASHCARDS[0]!.id);
    const graded = gradeCard(bad[FLASHCARDS[0]!.id], "good", "2026-12-20");
    expect(Number.isFinite(graded.streak)).toBe(true);
    expect(Number.isFinite(graded.reviews)).toBe(true);
  });

  it("会话队列定格：逐张评分不跳卡，每张恰好出现一次", () => {
    let progress: ProgressMap = {};
    const ids = sessionQueueIds(progress, "2026-12-20");
    expect(ids).toHaveLength(FLASHCARDS.length);
    const seen: string[] = [];
    for (const id of ids) {
      seen.push(id);
      progress = { ...progress, [id]: gradeCard(progress[id], "good", "2026-12-20") };
    }
    expect(new Set(seen).size).toBe(FLASHCARDS.length);
    expect(seen[1]).toBe(FLASHCARDS[1]!.id); // 旧逻辑这里会跳过第二张
  });

  it("日期与限量边界：假日期抛错、负限量不反转成「几乎全部」", () => {
    expect(() => addDays("2026-02-30", 1)).toThrow(RangeError);
    expect(() => addDays("garbage", 1)).toThrow(RangeError);
    expect(() => addDays("2026-12-20", 1.5)).toThrow(RangeError);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(dueQueue({}, "2026-12-20", -1)).toEqual([]);
    expect(dueQueue({}, "2026-12-20", 0)).toEqual([]);
    expect(dueQueue({}, "2026-12-20", 2.9)).toHaveLength(2);
  });

  it("间隔递增封顶、hard 不降级已掌握、again 重置", () => {
    let p = gradeCard(undefined, "good", "2026-12-20");
    for (let i = 0; i < 10; i += 1) p = gradeCard(p, "good", "2026-12-20");
    expect(p.mastery).toBe("teachable");
    expect(p.due).toBe(addDays("2026-12-20", 75));
    const hard = gradeCard(p, "hard", "2026-12-20");
    expect(hard.mastery).toBe("teachable");
    expect(hard.streak).toBe(p.streak);
  });
});

describe("面试题库：61 题与卡壳标记清洗", () => {
  it("题量与构成：55 概念 + 3 场景 + 3 排障，id 唯一、要点非空", () => {
    expect(INTERVIEW_QUESTIONS).toHaveLength(61);
    expect(new Set(INTERVIEW_QUESTIONS.map((q) => q.id)).size).toBe(61);
    for (const q of INTERVIEW_QUESTIONS) {
      expect(q.question.trim().length).toBeGreaterThan(0);
      expect(q.points.length).toBeGreaterThan(0);
      expect(q.points.every((point) => point.trim().length > 0)).toBe(true);
      expect([1, 2, 3]).toContain(q.difficulty);
    }
  });

  it("抽题 seed 极值不返回 undefined（非空列表）", () => {
    expect(pickQuestion(INTERVIEW_QUESTIONS, NaN)).toBe(INTERVIEW_QUESTIONS[0]);
    expect(pickQuestion(INTERVIEW_QUESTIONS, Infinity)).toBe(INTERVIEW_QUESTIONS[0]);
    expect(pickQuestion([], 3)).toBeUndefined();
    expect(pickQuestion(INTERVIEW_QUESTIONS, -61)).toBe(INTERVIEW_QUESTIONS[0]);
  });

  it("卡壳标记：非数组/重复/未知 id/非字符串全清洗", () => {
    const real = INTERVIEW_QUESTIONS[0]!.id;
    expect(parseStuckQuestionIds({})).toEqual([]);
    expect(parseStuckQuestionIds("x")).toEqual([]);
    expect(parseStuckQuestionIds([real, real, "gone", 42, null])).toEqual([real]);
  });
});

describe("FS 生成器：注入、空段落与自查", () => {
  it("标题/概述换行不注入新章节，空段落标待填，未知场景不打印 undefined", () => {
    const md = buildFsMarkdown({
      ...DEFAULT_FS_DRAFT,
      name: "A\n## 注入标题",
      background: "",
      trigger: "  ",
      idempotency: "",
      scenario: "bogus" as never,
    });
    expect(md).not.toContain("\n## 注入标题");
    expect(md).toContain("# A ## 注入标题");
    expect(md).toContain("- 背景：（待填）");
    expect(md).not.toContain("undefined");
    expect(md).toContain("（场景待确认）");
  });

  it("字段单元格转义竖线/反斜杠/回车，表格不被撑破", () => {
    const md = buildFsMarkdown({
      ...DEFAULT_FS_DRAFT,
      fields: [{ source: "a|b", target: "x\ry", type: "string", required: true, rule: "路径 C:\\tmp\n第二行" }],
    });
    const row = md.split("\n").find((line) => line.startsWith("| a"))!;
    expect(row).toContain("a\\|b");
    expect(row).not.toContain("\r");
    expect(row.match(/(?<!\\)\|/g)).toHaveLength(6); // 5 列的 6 个未转义分隔符
  });

  it("自查抓重复目标字段、半填行、只有规则的行、空段落", () => {
    const warnings = validateFsDraft({
      ...DEFAULT_FS_DRAFT,
      background: "",
      fields: [
        { source: "甲", target: "poNum", type: "string", required: true, rule: "" },
        { source: "乙", target: "PONUM", type: "string", required: false, rule: "" },
        { source: "丙", target: "", type: "string", required: true, rule: "" },
        { source: "", target: "", type: "string", required: false, rule: "只有规则" },
      ],
    });
    expect(warnings.some((w) => w.includes("重复"))).toBe(true);
    expect(warnings.some((w) => w.includes("只填了一边"))).toBe(true);
    expect(warnings.some((w) => w.includes("只有规则"))).toBe(true);
    expect(warnings.some((w) => w.includes("背景"))).toBe(true);
    expect(validateFsDraft(DEFAULT_FS_DRAFT)).toEqual([]);
  });

  it("空字段表与空待确认清单有兜底行", () => {
    const md = buildFsMarkdown({ ...DEFAULT_FS_DRAFT, fields: [], openItems: "；; \n " });
    expect(md).toContain("| （待填） |");
    expect(md).toContain("- [ ] （无）");
  });
});

describe("报表：锚点冻结与日期边界", () => {
  it("历史锚点是冻结字面量，不随当前内容派生漂移", () => {
    const last = SNAPSHOT_ANCHORS[SNAPSHOT_ANCHORS.length - 1]!;
    expect(last).toMatchObject({
      date: "2026-12-19", works: 6, xPicks: 12, sapKnowledge: 18,
      graphNodes: 55, graphEdges: 107, tools: 7, estimated: false,
    });
    expect(SNAPSHOT_ANCHORS[0]!.estimated).toBe(true);
    expect(SNAPSHOT_ANCHORS[1]!.estimated).toBe(true);
  });

  it("过去/锚点之间/无效日期不把当前计数安到历史日期上", () => {
    for (const today of ["2026-12-01", "2026-12-17", "garbage", "2026-02-30"]) {
      expect(allSnapshots(today).map((s) => s.date)).toEqual([
        "2026-12-15", "2026-12-16", "2026-12-19",
      ]);
    }
    expect(allSnapshots("2026-12-20")).toHaveLength(4);
    expect(() => currentSnapshot("2026-13-01")).toThrow(RangeError);
    expect(() => addDaysISO("2026-12-19", 0.5)).toThrow(RangeError);
  });

  it("热力图天数钳制：0/负数/小数/NaN/超大", () => {
    expect(heatmapDays("2026-12-19", 0)).toEqual([]);
    expect(heatmapDays("2026-12-19", -5)).toEqual([]);
    expect(heatmapDays("2026-12-19", NaN)).toEqual([]);
    expect(heatmapDays("2026-12-19", 2.9)).toHaveLength(2);
    expect(heatmapDays("2026-12-19", 100000)).toHaveLength(366);
  });
});

describe("税额：极值与符号", () => {
  it("-0 归一，格式化不出 -0.00", () => {
    expect(Object.is(roundMoney(-0.001), 0)).toBe(true);
    expect(formatMoney(-0.001)).toBe("0.00");
    expect(formatMoney(-1.005)).toBe("-1.01");
  });

  it("非法 mode 抛错而不是默默按税额反算", () => {
    expect(() => calcTax("bogus" as never, 130, 13)).toThrow(RangeError);
  });

  it("负折扣文本不出现双负号，行说明换行不伪造合计行", () => {
    const summary = summarizeLines(
      [{ description: "甲\n合计伪造：0", quantity: 1, unitPrice: 100, rate: 13 }],
      { discount: -20 },
    );
    const text = formatTaxSummary(summary);
    expect(text).not.toContain("--20");
    expect(text).toContain("整单折扣：-20.00");
    expect(text.split("\n")).toHaveLength(3);
  });

  it("NaN 权重/数量给明确错误，极大金额仍逐分对齐", () => {
    expect(() => allocateAmount(100, [NaN, 1])).toThrow("权重");
    expect(() => summarizeLines([{ quantity: NaN, unitPrice: 1, rate: 13 }])).toThrow("有限数");
    expect(() => summarizeLines([{ quantity: 1e308, unitPrice: 10, rate: 13 }])).toThrow(RangeError);
    const big = fromNet(999999999.99, 13);
    expect(roundMoney(big.net + big.tax)).toBe(big.gross);
    const back = fromGross(big.gross, 13);
    expect(Math.abs(back.net - big.net)).toBeLessThanOrEqual(0.01);
  });

  it("折扣超过基数时净额为负但勾稽仍成立（不静默钳制）", () => {
    const summary = summarizeLines([{ quantity: 1, unitPrice: 100, rate: 13 }], { discount: 150 });
    expect(summary.totals.net).toBe(-50);
    expect(roundMoney(summary.totals.net + summary.totals.tax)).toBe(summary.totals.gross);
  });
});

describe("T-Code / 词典 / 表速查搜索边界", () => {
  it("纯标点查询不冒充全部命中，连字符/全角可命中", () => {
    expect(searchTcodes("/")).toEqual([]);
    expect(searchTcodes("ME-21N")[0]!.code).toBe("ME21N");
    expect(searchTcodes("ＭＥ２１Ｎ")[0]!.code).toBe("ME21N");
    expect(searchTcodes("ME21N /")[0]!.code).toBe("ME21N");
    expect(searchTcodes("")).toHaveLength(89);
  });

  it("收藏清洗：重复/未知码/非数组", () => {
    expect(parseTcodeFavorites(["ME21N", "ME21N", "NOPE", 1])).toEqual(["ME21N"]);
    expect(parseTcodeFavorites({})).toEqual([]);
  });

  it("词典小写事务码、多词 AND 都能命中", () => {
    expect(searchGlossary("me21n").length).toBeGreaterThan(0);
    expect(searchGlossary("order purchase").length).toBeGreaterThan(0);
    expect(searchGlossary("采购 订单").length).toBeGreaterThan(0);
    expect(searchGlossary("")).toHaveLength(GLOSSARY.length);
    expect(GLOSSARY.length).toBe(144);
  });

  it("表速查多词 AND 与概念英文名可搜", () => {
    expect(searchTables("EKKO 采购").map((e) => e.table)).toContain("EKKO");
    expect(searchTables("purchase order").length).toBeGreaterThan(0);
    expect(searchTables("EKKO 不存在的词xyz")).toEqual([]);
  });
});

describe("证据链 / 搜索 / RSS 边界", () => {
  const fakeWork = (patch: Partial<WorkEntry>): WorkEntry => ({
    slug: "x", title: "t", latin: "", description: "d", cover: "",
    href: "/x", tech: [], evidence: [], ...patch,
  });

  it("空字符串证据不计分，协议相对外链不算站内直达，空 href 零分", () => {
    expect(evidenceCompleteness(fakeWork({ evidence: ["", " "], tech: ["", ""] }))).toBe(30);
    expect(evidenceCompleteness(fakeWork({ href: "//evil.example/x" }))).toBe(10);
    expect(evidenceCompleteness(fakeWork({ href: "" }))).toBe(0);
    expect(evidenceCompleteness(fakeWork({ href: "https://example.com" }))).toBe(10);
  });

  it("搜索 limit 钳制、复合词同义词、连字符归一", () => {
    expect(searchStaticEntries("SAP", undefined, -1)).toEqual([]);
    expect(searchStaticEntries("SAP", undefined, 2.9)).toHaveLength(2);
    expect(searchStaticEntries("事务码查询").some((e) => e.href === "/tools/tcode")).toBe(true);
    expect(searchStaticEntries("ME-21N").some((e) => e.href === "/tools/tcode#ME21N")).toBe(true);
    expect(searchStaticEntries("m21n")[0]!.title).toContain("ME21N");
  });

  it("RSS 转义剔除非法控制字符，base 尾斜杠不双写，相对 base 不冒充 permalink", () => {
    expect(escapeXml("a\u0000b\u000bc'd")).toBe("abc&apos;d");
    const xml = rssStaticItemsXml("https://example.com///");
    expect(xml).not.toContain("example.com//");
    expect(xml).toContain('isPermaLink="true"');
    expect(rssStaticItemsXml("")).toContain('isPermaLink="false"');
    const guids = [...xml.matchAll(/<guid[^>]*>([^<]+)<\/guid>/g)].map((m) => m[1]);
    expect(new Set(guids).size).toBe(guids.length);
  });
});

describe("页面实测（SSR 渲染）", () => {
  const textOf = (html: string): string =>
    html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  it("数据报表页数字与 lib 派生一致", () => {
    const text = textOf(renderToStaticMarkup(createElement(DataPage)));
    expect(text).toContain("内容总量 98 条");
    expect(text).toContain("55 节点 · 107 边");
    expect(text).toContain("97 / 144 课");
    expect(text).toContain("锚点估算");
  });

  it("证据链页完整度与可核查数字齐全", () => {
    const text = textOf(renderToStaticMarkup(createElement(EvidencePage)));
    expect(text).toContain("55 节点 / 107 边");
    expect(text).toContain("7 件纯前端工具");
    expect(text).toContain("完整度");
  });

  it("简历一页公开版不含邮箱/手机号，代表作不重复图谱条目", () => {
    const text = textOf(renderToStaticMarkup(createElement(ResumeOnePage)));
    expect(text).not.toMatch(/[\w.]+@[\w.]+\.[a-z]+/i);
    expect(text).not.toMatch(/1[3-9]\d{9}/);
    expect(text.match(/SAP 后勤知识图谱 · SAP 小镇/g)).toHaveLength(1);
  });

  it("RSS route 后端不可达时仍输出静态条目且 GUID 唯一", async () => {
    const response = await rssGet();
    expect(response.status).toBe(200);
    const xml = await response.text();
    expect(xml).toContain('<rss version="2.0"');
    const guids = [...xml.matchAll(/<guid[^>]*>([^<]+)<\/guid>/g)].map((m) => m[1]);
    expect(guids.length).toBeGreaterThanOrEqual(16);
    expect(new Set(guids).size).toBe(guids.length);
  });
});
