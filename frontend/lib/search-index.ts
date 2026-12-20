import { WORKS } from "@/lib/works";
import { X_PICKS } from "@/lib/x-picks";
import { SAP_KNOWLEDGE } from "@/lib/sap-knowledge";
import { TOOLS } from "@/lib/tools-registry";
import { TCODES } from "@/lib/tcodes";
import { TABLE_ENTRIES } from "@/lib/tables";
import {
  SAP_GRAPH_NODE_COUNT,
  SAP_GRAPH_NODES,
  sapGraphDomainLabel,
  sapGraphNodeHref,
} from "@/lib/sap-graph";

/**
 * 搜索降级索引：后端不可达时，浮层仍能搜到站内固定页面与作品。
 * 文章正文搜索始终走后端 /api/search，这里只兜底导航级内容。
 */
export interface SearchEntry {
  title: string;
  href: string;
  summary: string;
  tags: string[];
  kind: string;
}

const ROUTES: SearchEntry[] = [
  { title: "工作项目", href: "/work", summary: "SAP 实施与运维的项目现场记录、问题排查与复盘。", tags: ["SAP", "工作"], kind: "栏目" },
  { title: "项目", href: "/project", summary: "独立项目的设计、实现与迭代记录。", tags: ["项目", "开发"], kind: "栏目" },
  { title: "学习记录", href: "/notes", summary: "学习笔记、读书拆解与方法沉淀。", tags: ["笔记", "学习"], kind: "栏目" },
  { title: "AI 探索", href: "/ai", summary: "AI 工具、作品与实践记录。", tags: ["AI"], kind: "栏目" },
  { title: "AI 作品", href: "/ai/works", summary: "可交互的 AI 作品与演示清单。", tags: ["AI", "作品"], kind: "栏目" },
  { title: "X 精选", href: "/ai/x-picks", summary: "从 X 抓取核实的方法论与案例整理：供应链、FDE、Agent 工程、独立开发。", tags: ["X", "精选", "FDE", "Agent"], kind: "栏目" },
  { title: "SAP 知识专题", href: "/ai/sap-knowledge", summary: "SAP Community 精选整理的 MM / SD / QM / WM·EWM 知识：业务场景、系统操作与集成方案。", tags: ["SAP", "MM", "SD", "WM", "EWM", "QM"], kind: "栏目" },
  { title: "图谱概念页", href: "/ai/sap-knowledge/nodes", summary: `SAP 后勤知识图谱 ${SAP_GRAPH_NODE_COUNT} 个概念页索引：按域列出节点、T-Code、反链与邻居。`, tags: ["SAP", "知识图谱", "概念页", "SAP 小镇"], kind: "栏目" },
  { title: "英语学习", href: "/english", summary: "英语学习课次与复习记录。", tags: ["英语", "学习", "课次"], kind: "栏目" },
  { title: "提示词档案馆", href: "/prompt-atlas", summary: "Prompt Atlas：按工作场景归档的可复用提示词，打开即可复制。", tags: ["提示词", "Prompt", "Prompt Atlas"], kind: "栏目" },
  { title: "功能墙", href: "/project/features", summary: "已上线与建设中的功能入口、技术栈一览。", tags: ["项目", "功能"], kind: "栏目" },
  { title: "数据报表", href: "/data", summary: "学习驾驶舱与内容增长报表：连续学习天数、学习热力图、SAP 深读轮转、英语进度与内容增长曲线，公开版只展示聚合数字。", tags: ["数据", "报表", "学习", "增长", "英语进度"], kind: "栏目" },
  { title: "标签索引", href: "/tags", summary: "按标签浏览全部公开内容。", tags: ["标签"], kind: "栏目" },
  { title: "工具箱", href: "/tools", summary: "SAP 后勤顾问的日常小工具：速查、计算器、闪卡、FS 生成器、题库与术语词典，纯前端运行。", tags: ["工具箱", "工具", "SAP"], kind: "栏目" },
  { title: "简历", href: "/resume", summary: "个人经历与能力概览。", tags: ["简历", "经历"], kind: "栏目" },
  { title: "简历一页版", href: "/resume/one-page", summary: "一页 A4 简历公开版，可打印为 PDF，不含联系方式。", tags: ["简历", "PDF", "一页"], kind: "栏目" },
  { title: "证据链", href: "/evidence", summary: "作品证据完整度与可核查数字一页看全。", tags: ["证据", "作品", "面试"], kind: "栏目" },
  { title: "SAP 接口集成专题", href: "/ai/interface-integration", summary: "接口模式、FS 五段式与幂等/重试/对账清单，脱敏通用版。", tags: ["接口", "FS", "集成", "幂等"], kind: "专题" },
  { title: "PP / FI 节点草案", href: "/ai/sap-knowledge/pp-fi", summary: "图谱向 PP 生产与 FI 财务扩容的节点草案预览。", tags: ["PP", "FI", "MRP", "总账"], kind: "专题" },
  { title: "关于", href: "/about", summary: "关于 Bean 与这个站点。", tags: ["关于"], kind: "栏目" },
];

export const STATIC_SEARCH_ENTRIES: SearchEntry[] = [
  ...TOOLS.map((tool) => ({
    title: tool.name, href: tool.href, summary: tool.description,
    tags: [...tool.tags], kind: "工具",
  })),
  ...TCODES.map((t) => ({
    title: `${t.code} ${t.nameZh}`, href: `/tools/tcode#${t.code}`,
    summary: t.usage, tags: [t.code, t.nameEn, t.module, "T-Code"], kind: "T-Code",
  })),
  ...TABLE_ENTRIES.map((e) => ({
    title: `表 ${e.table}`, href: `/tools/tables#${e.table}`,
    summary: e.concepts.map((c) => c.label).join("、"),
    tags: [e.table, ...e.tcodes, "数据表"], kind: "数据表",
  })),
  ...WORKS.map((work) => ({
    title: work.title,
    href: work.href,
    summary: work.description,
    tags: [...work.tech],
    kind: "作品",
  })),
  ...X_PICKS.map((pick) => ({
    title: pick.title,
    href: `/ai/x-picks#${pick.id}`,
    summary: `${pick.author}（@${pick.handle}）· ${pick.why}`,
    tags: [...pick.tags, pick.group, "X 精选"],
    kind: "X 精选",
  })),
  ...SAP_GRAPH_NODES.map((node) => ({
    title: node.label,
    href: sapGraphNodeHref(node.id),
    summary: node.description,
    tags: [
      sapGraphDomainLabel(node.domain),
      node.en,
      ...node.tcodes,
      ...node.tables,
      "SAP 概念",
      "知识图谱",
    ],
    kind: "SAP 概念",
  })),
  ...SAP_KNOWLEDGE.map((entry) => ({
    title: entry.title,
    href: `/ai/sap-knowledge#${entry.id}`,
    summary: entry.scenario,
    tags: [...entry.tags, entry.group, "SAP 知识专题"],
    kind: "SAP 知识",
  })),
  ...ROUTES,
];

function normalize(value: string): string {
  return value
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .toLowerCase()
    .replace(/[\s/_-]+/g, "");
}

/** 同义词扩展：口语词 -> 站内词，搜索升级的一部分。 */
export const SEARCH_SYNONYMS: Record<string, string[]> = {
  "事务码": ["t-code"], "tcode": ["t-code"], "闪卡": ["间隔复习"],
  "背单词": ["术语", "英语"], "面试": ["题库"], "简历": ["证据"],
  "接口": ["fs", "集成"], "税": ["税额"], "表": ["数据表"],
};
function expandTerm(term: string): string[] {
  const expanded = new Set<string>([term, ...(SEARCH_SYNONYMS[term] ?? [])]);
  // 复合词也扩展：「事务码查询」含「事务码」、「税额计算」含「税」。
  for (const [key, synonyms] of Object.entries(SEARCH_SYNONYMS)) {
    if (term.length > key.length && term.includes(key)) {
      for (const synonym of synonyms) expanded.add(synonym);
    }
  }
  return [...expanded];
}
/** 子序列模糊匹配（英文/拼音缩写，如 m21n 命中 ME21N 类标题）。 */
function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (const ch of haystack) { if (ch === needle[i]) i += 1; if (i === needle.length) return true; }
  return needle.length === 0;
}

/** 标题 > 标签 > 摘要的简单加权匹配；多关键词按 AND 处理。 */
export function searchStaticEntries(
  query: string,
  entries: SearchEntry[] = STATIC_SEARCH_ENTRIES,
  limit = 8,
): SearchEntry[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const scored: { entry: SearchEntry; score: number }[] = [];
  for (const entry of entries) {
    const title = normalize(entry.title);
    const tags = entry.tags.map(normalize);
    const summary = normalize(entry.summary);
    let score = 0;
    let matched = true;
    for (const term of terms) {
      let best = 0;
      for (const expanded of expandTerm(term)) {
        const needle = normalize(expanded);
        if (title.includes(needle)) best = Math.max(best, title.startsWith(needle) ? 6 : 4);
        else if (tags.some((tag) => tag.includes(needle))) best = Math.max(best, 3);
        else if (summary.includes(needle)) best = Math.max(best, 1);
        // 子序列模糊只对带数字的缩写开放（如 m21n→ME21N），纯字母子序列误报太多。
        else if (needle.length >= 3 && /\d/.test(needle) && isSubsequence(needle, title)) best = Math.max(best, 1);
      }
      if (best === 0) { matched = false; break; }
      score += best;
    }
    if (matched) scored.push({ entry, score });
  }
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 8;
  const seenHrefs = new Set<string>();
  return scored
    .sort((a, b) => b.score - a.score)
    .filter((item) => {
      if (seenHrefs.has(item.entry.href)) return false;
      seenHrefs.add(item.entry.href);
      return true;
    })
    .slice(0, cap)
    .map((item) => item.entry);
}
