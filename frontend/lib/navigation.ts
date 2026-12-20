import { SAP_GRAPH_HREF } from "@/lib/sap-graph";

/**
 * 主导航四区（2026-12-19 信息架构收拢）：档案 / 知识 / 实验室 / 记录。
 * 桌面端只露四区入口，移动端抽屉展开每区的子链接；
 * 强内容（SAP 图谱、SAP 专题、AI 作品）不再藏在二级栏目里。
 * href 是该区主入口，matchPrefixes 决定高亮归属（最长前缀优先，
 * 见 activeNavZoneId，避免 /ai 同时命中知识与实验室）。
 */
export interface NavLink {
  href: string;
  label: string;
  /** 静态演示页等非 Next 路由，用原生 <a> 打开。 */
  hard?: boolean;
}

export interface NavZone {
  id: "profile" | "knowledge" | "labs" | "records";
  label: string;
  latin: string;
  href: string;
  description: string;
  links: readonly NavLink[];
  matchPrefixes: readonly string[];
}

export const NAV_ZONES: readonly NavZone[] = [
  {
    id: "profile",
    label: "档案",
    latin: "PROFILE",
    href: "/resume",
    description: "简历与工作项目：我是谁、做过什么。",
    links: [
      { href: "/resume", label: "简历" },
      { href: "/work", label: "工作项目" },
      { href: "/resume/one-page", label: "简历一页版" },
      { href: "/evidence", label: "证据链" },
      { href: "/about", label: "关于" },
    ],
    matchPrefixes: ["/resume", "/work", "/about", "/evidence"],
  },
  {
    id: "knowledge",
    label: "知识",
    latin: "KNOWLEDGE",
    href: "/ai/sap-knowledge",
    description: "SAP 后勤知识图谱、SAP 专题与 X 精选。",
    links: [
      { href: "/ai/sap-knowledge", label: "SAP 知识专题" },
      { href: SAP_GRAPH_HREF, label: "SAP 后勤知识图谱 · SAP 小镇", hard: true },
      { href: "/ai/sap-knowledge/nodes", label: "图谱概念页" },
      { href: "/ai/x-picks", label: "X 精选" },
      { href: "/ai/interface-integration", label: "接口集成专题" },
      { href: "/ai/sap-knowledge/pp-fi", label: "PP/FI 节点草案" },
    ],
    matchPrefixes: ["/ai/sap-knowledge", "/ai/x-picks", "/ai/interface-integration"],
  },
  {
    id: "labs",
    label: "实验室",
    latin: "LABS",
    href: "/ai/works",
    description: "AI 作品、独立项目、提示词档案馆、英语学习与工具箱。",
    links: [
      { href: "/ai/works", label: "AI 作品" },
      { href: "/project", label: "项目" },
      { href: "/prompt-atlas", label: "提示词档案馆" },
      { href: "/english", label: "英语学习" },
      { href: "/tools", label: "工具箱" },
      { href: "/ai", label: "AI 探索" },
    ],
    // "/ai" 前缀兜住 AI 文章详情 /ai/<slug>；知识区的
    // /ai/sap-knowledge、/ai/x-picks 前缀更长，长前缀优先不会被抢。
    matchPrefixes: ["/ai", "/project", "/prompt-atlas", "/english", "/tools"],
  },
  {
    id: "records",
    label: "记录",
    latin: "RECORDS",
    href: "/notes",
    description: "学习记录、数据报表与标签索引。",
    links: [
      { href: "/notes", label: "学习记录" },
      { href: "/data", label: "数据报表" },
      { href: "/tags", label: "标签索引" },
    ],
    matchPrefixes: ["/notes", "/data", "/tags"],
  },
] as const;

/** 当前路径归属哪一区；无归属（如首页）返回 undefined。 */
export function activeNavZoneId(
  pathname: string,
): NavZone["id"] | undefined {
  let best: { id: NavZone["id"]; length: number } | undefined;
  for (const zone of NAV_ZONES) {
    for (const prefix of zone.matchPrefixes) {
      if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
        if (!best || prefix.length > best.length) {
          best = { id: zone.id, length: prefix.length };
        }
      }
    }
  }
  return best?.id;
}
