import { WORKS } from "@/lib/works";
import { TOOLS } from "@/lib/tools-registry";

/**
 * RSS 静态条目：文章走后端，作品/工具/专题是站内静态页，
 * 一并进 feed 让订阅者能看到站点生长。日期为栏目上线锚点，
 * 只用于排序，不冒充文章发布时间。
 */
export interface RssStaticItem { title: string; path: string; description: string; category: string; date: string }
export const RSS_STATIC_ITEMS: readonly RssStaticItem[] = [
  ...WORKS.map((w) => ({ title: w.title, path: w.href, description: w.description, category: "作品", date: "2026-12-19" })),
  ...TOOLS.map((t) => ({ title: t.name, path: t.href, description: t.description, category: "工具", date: "2026-12-20" })),
  { title: "SAP 接口集成专题", path: "/ai/interface-integration", description: "接口模式、FS 五段式与幂等/重试/对账清单（脱敏通用版）。", category: "专题", date: "2026-12-20" },
  { title: "证据链", path: "/evidence", description: "作品证据完整度与可核查数字一页看全。", category: "专题", date: "2026-12-20" },
  { title: "数据报表", path: "/data", description: "学习驾驶舱与内容增长报表（公开聚合版）。", category: "报表", date: "2026-12-19" },
];
export function escapeXml(value: string): string {
  return value
    // XML 1.0 不允许的控制字符直接剔除，否则整个 feed 解析失败。
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
export function rssStaticItemsXml(base: string): string {
  const root = base.trim().replace(/\/+$/, "");
  const isAbsolute = /^https?:\/\//i.test(root);
  const seenPaths = new Set<string>();
  return RSS_STATIC_ITEMS.filter((item) => {
    if (seenPaths.has(item.path)) return false;
    seenPaths.add(item.path);
    return true;
  }).map((item) => {
    const link = `${root}${encodeURI(item.path)}`;
    const parsed = new Date(`${item.date}T00:00:00Z`);
    const pub = Number.isNaN(parsed.getTime()) ? null : parsed.toUTCString();
    return `<item>\n  <title>${escapeXml(item.title)}</title>\n  <link>${escapeXml(link)}</link>\n  <guid isPermaLink="${isAbsolute}">${escapeXml(link)}</guid>\n${pub ? `  <pubDate>${pub}</pubDate>\n` : ""}  <category>${escapeXml(item.category)}</category>\n  <description>${escapeXml(item.description)}</description>\n</item>\n`;
  }).join("");
}
