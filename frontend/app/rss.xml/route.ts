import { apiGet, type Article, type Paginated } from "@/lib/api";
import { hasArticleDetailPage } from "@/lib/content";
import { siteUrl } from "@/lib/site-url";
import { rssStaticItemsXml } from "@/lib/rss-items";

export const dynamic = "force-dynamic";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** RSS pubDate 必须是 RFC 822；无效日期直接省略。 */
function rssDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toUTCString();
}

export async function GET(): Promise<Response> {
  const base = siteUrl();
  const seen = new Set<string>();
  let items = "";

  try {
    let page = 1;
    while (page <= 100) {
      const data = await apiGet<Paginated<Article>>(
        `/articles?page=${page}&page_size=50`,
      );
      for (const article of data.items) {
        if (!hasArticleDetailPage(article.category)) continue;
        const link = `${base}/${encodeURIComponent(article.category)}/${encodeURIComponent(article.slug)}`;
        if (seen.has(link)) continue;
        seen.add(link);

        const pubDate = rssDate(article.published_at ?? article.updated_at);
        items += `<item>
  <title>${escapeXml(article.title)}</title>
  <link>${escapeXml(link)}</link>
  <guid isPermaLink="true">${escapeXml(link)}</guid>
  ${pubDate ? `<pubDate>${pubDate}</pubDate>` : ""}
  <category>${escapeXml(article.category)}</category>
  ${article.summary ? `<description>${escapeXml(article.summary)}</description>` : ""}
</item>
`;
      }
      if (data.items.length === 0 || page * data.page_size >= data.total) break;
      page += 1;
    }
  } catch {
    // DB 不可达时输出空 feed。
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Bean</title>
    <link>${escapeXml(base)}</link>
    <atom:link href="${escapeXml(base)}/rss.xml" rel="self" type="application/rss+xml" />
    <description>个人门户：简历、工作项目、学习记录、项目、AI 探索与英语学习。</description>
    <language>zh-cn</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${items}${rssStaticItemsXml(base)}  </channel>
</rss>`;
  return new Response(xml, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=1800, s-maxage=1800",
    },
  });
}
