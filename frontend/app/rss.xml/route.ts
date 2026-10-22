import { apiGet, type Article, type Paginated } from "@/lib/api";

export const dynamic = "force-dynamic";

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function GET(): Promise<Response> {
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? "https://example.com";
  let items = "";
  try {
    const data = await apiGet<Paginated<Article>>("/articles?page=1&page_size=50");
    for (const a of data.items) {
      items += `<item>
  <title>${escapeXml(a.title)}</title>
  <link>${base}/${a.category}/${a.slug}</link>
  <guid isPermaLink="true">${base}/${a.category}/${a.slug}</guid>
  <pubDate>${a.published_at ?? a.updated_at}</pubDate>
  ${a.summary ? `<description>${escapeXml(a.summary)}</description>` : ""}
</item>
`;
    }
  } catch {
    // DB 不可达时输出空 feed
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Bean</title>
    <link>${base}</link>
    <description>个人门户站</description>
${items}  </channel>
</rss>`;
  return new Response(xml, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
}