import { apiGet, type Article, type Paginated } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? "https://example.com";
  const staticRoutes = ["", "/resume", "/work", "/notes", "/life", "/tags", "/search", "/about"];
  const urls = staticRoutes.map(
    (p) => `  <url><loc>${base}${p}</loc><lastmod>${new Date().toISOString()}</lastmod></url>`,
  );
  try {
    const data = await apiGet<Paginated<Article>>("/articles?page=1&page_size=50");
    for (const a of data.items) {
      urls.push(
        `  <url><loc>${base}/${a.category}/${a.slug}</loc><lastmod>${a.updated_at}</lastmod></url>`,
      );
    }
  } catch {
    // DB 不可达时仅输出静态路由
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>`;
  return new Response(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}