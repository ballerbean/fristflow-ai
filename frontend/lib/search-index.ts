import { WORKS } from "@/lib/works";
import { X_PICKS } from "@/lib/x-picks";
import { SAP_KNOWLEDGE } from "@/lib/sap-knowledge";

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
  { title: "SAP 知识专题", href: "/ai/sap-knowledge", summary: "SAP Community 精选整理的 MM / WM / QM 知识：业务场景、系统操作与集成方案。", tags: ["SAP", "MM", "WM", "EWM", "QM"], kind: "栏目" },
  { title: "英语课次", href: "/english", summary: "英语学习课次与复习记录。", tags: ["英语", "学习"], kind: "栏目" },
  { title: "Prompt Atlas", href: "/prompt-atlas", summary: "提示词档案馆：分类、标签与可复制提示词。", tags: ["提示词", "Prompt"], kind: "栏目" },
  { title: "标签索引", href: "/tags", summary: "按标签浏览全部公开内容。", tags: ["标签"], kind: "栏目" },
  { title: "简历", href: "/resume", summary: "个人经历与能力概览。", tags: ["简历", "经历"], kind: "栏目" },
  { title: "关于", href: "/about", summary: "关于 Bean 与这个站点。", tags: ["关于"], kind: "栏目" },
];

export const STATIC_SEARCH_ENTRIES: SearchEntry[] = [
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
  return value.toLowerCase().replace(/\s+/g, "");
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
      const needle = normalize(term);
      if (title.includes(needle)) score += title.startsWith(needle) ? 6 : 4;
      else if (tags.some((tag) => tag.includes(needle))) score += 3;
      else if (summary.includes(needle)) score += 1;
      else {
        matched = false;
        break;
      }
    }
    if (matched) scored.push({ entry, score });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.entry);
}
