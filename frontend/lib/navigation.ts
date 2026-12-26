import { SAP_GRAPH_HREF } from "@/lib/sap-graph";
/**
 * 工作台导航（2026-12-25 Gregory 拍板）：主页 / SAP / AI项目 / 文档归档。
 * 旧路由保留可达，归属映射到新三类；matchPrefixes 最长前缀优先。
 */
export interface NavLink { href: string; label: string; hard?: boolean }
export interface NavZone {
  id: "home" | "sap" | "ai" | "docs";
  label: string; latin: string; href: string; description: string;
  links: readonly NavLink[]; matchPrefixes: readonly string[];
}
export const NAV_ZONES: readonly NavZone[] = [
  { id: "home", label: "主页", latin: "HOME", href: "/", description: "简历介绍与精选入口。",
    links: [ { href: "/resume/one-page", label: "简历一页纸" }, { href: "/resume", label: "简历" }, { href: "/about", label: "关于" } ],
    matchPrefixes: ["/resume", "/about", "/work", "/evidence"] },
  { id: "sap", label: "SAP", latin: "SAP", href: "/sap", description: "后勤知识图谱、接口方法论、MM 笔记。",
    links: [ { href: "/sap", label: "SAP 总览" }, { href: SAP_GRAPH_HREF, label: "SAP小镇图谱", hard: true }, { href: "/ai/sap-knowledge", label: "SAP 知识专题" }, { href: "/ai/interface-integration", label: "接口集成" } ],
    matchPrefixes: ["/sap", "/ai/sap-knowledge", "/ai/interface-integration", "/ai/x-picks"] },
  { id: "ai", label: "AI 项目", latin: "AI", href: "/ai-projects", description: "晨报、管理室、技能包与 AI 作品。",
    links: [ { href: "/ai-projects", label: "AI 项目总览" }, { href: "/ai/works", label: "AI 作品" }, { href: "/project", label: "项目" }, { href: "/prompt-atlas/library", label: "提示词图书馆" }, { href: "/tools", label: "工具箱" } ],
    matchPrefixes: ["/ai-projects", "/ai", "/project", "/prompt-atlas", "/tools"] },
  { id: "docs", label: "文档归档", latin: "DOCS", href: "/docs", description: "全部文档按类目标签归档。",
    links: [ { href: "/docs", label: "全部文档" }, { href: "/notes", label: "学习记录" }, { href: "/records/briefings", label: "晨报报表" }, { href: "/english", label: "英语" }, { href: "/tags", label: "标签" } ],
    matchPrefixes: ["/docs", "/notes", "/records", "/english", "/tags", "/data"] },
] as const;
export function activeNavZoneId(pathname: string): NavZone["id"] | undefined {
  let best: { id: NavZone["id"]; length: number } | undefined;
  for (const zone of NAV_ZONES) for (const prefix of zone.matchPrefixes) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      if (!best || prefix.length > best.length) best = { id: zone.id, length: prefix.length };
    }
  }
  return best?.id;
}
