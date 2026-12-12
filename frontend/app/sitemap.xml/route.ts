import { apiGet, type Article, type Paginated } from "@/lib/api";
import { hasArticleDetailPage } from "@/lib/content";
import { ATLAS_PROMPTS } from "@/lib/prompt-atlas/data";
import { WORKS } from "@/lib/works";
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
    "/english",
    "/project/features",
    "/prompt-atlas",
    "/prompt-atlas/library",
    "/tags",
    "/about",
  ];
  for (const path of staticRoutes) add(`${base}${path}`);

  // 只收站内原生作品页；/demos/* 离线演示不进 sitemap。
  for (const work of WORKS) {
    if (work.href.startsWith("/ai/works/")) add(`${base}${work.href}`);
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
