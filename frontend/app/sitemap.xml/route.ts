import { apiGet, type Article, type Paginated } from "@/lib/api";
import { hasArticleDetailPage } from "@/lib/content";
import { ATLAS_PROMPTS } from "@/lib/prompt-atlas/data";
import { WORKS } from "@/lib/works";
import {
  SAP_GRAPH_HREF,
  SAP_GRAPH_NODES,
  sapGraphNodeHref,
} from "@/lib/sap-graph";
import { siteUrl } from "@/lib/site-url";

export const dynamic = "force-dynamic";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function GET(): Promise<Response> {
  const base = siteUrl();
  const entries = new Map<string, string | null>();
  const add = (loc: string, lastmod: string | null = null) => {
    if (!entries.has(loc)) entries.set(loc, lastmod);
  };

  // 只列可索引的公开页面；搜索页 noindex，私有区由 robots 排除。
  const staticRoutes = [
    "",
    "/resume",
    "/work",
    "/project",
    "/notes",
    "/ai",
    "/ai/works",
    "/ai/x-picks",
    "/ai/sap-knowledge",
    "/ai/sap-knowledge/nodes",
    "/english",
    "/project/features",
    "/prompt-atlas",
    "/prompt-atlas/library",
    "/tools",
    "/tools/tcode",
    "/tools/tax-calculator",
    "/tools/flashcards",
    "/tools/fs-generator",
    "/tools/interview",
    "/tools/tables",
    "/tools/glossary",
    "/ai/interface-integration",
    "/ai/sap-knowledge/pp-fi",
    "/evidence",
    "/resume/one-page",
    "/data",
    "/tags",
    "/about",
  ];
  for (const path of staticRoutes) add(`${base}${path}`);

  // 站内原生作品页进 sitemap；图谱演示页是站内入口（新路由
  // /demos/sap-logistics/，旧 /demos/sap-mm/ 不再收录），一并收录。
  for (const work of WORKS) {
    if (work.href.startsWith("/ai/works/")) add(`${base}${work.href}`);
  }
  add(`${base}${SAP_GRAPH_HREF}`);

  // 55 个图谱概念页：独立 URL，全部进 sitemap。
  for (const node of SAP_GRAPH_NODES) {
    add(`${base}${sapGraphNodeHref(node.id)}`);
  }

  for (const prompt of ATLAS_PROMPTS) {
    add(`${base}/prompt-atlas/${encodeURIComponent(prompt.id)}`);
  }

  try {
    let page = 1;
    while (page <= 100) {
      const data = await apiGet<Paginated<Article>>(
        `/articles?page=${page}&page_size=50`,
      );
      for (const article of data.items) {
        if (!hasArticleDetailPage(article.category)) continue;
        add(
          `${base}/${encodeURIComponent(article.category)}/${encodeURIComponent(article.slug)}`,
          article.updated_at,
        );
      }
      if (data.items.length === 0 || page * data.page_size >= data.total) break;
      page += 1;
    }
  } catch {
    // DB 不可达时仅输出静态路由，保持 XML 合法。
  }

  const urls = [...entries].map(([loc, lastmod]) => {
    const lastmodTag = lastmod ? `<lastmod>${escapeXml(lastmod)}</lastmod>` : "";
    return `  <url><loc>${escapeXml(loc)}</loc>${lastmodTag}</url>`;
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>`;
  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
