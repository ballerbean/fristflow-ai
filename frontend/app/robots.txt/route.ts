import { siteUrl } from "@/lib/site-url";

export function GET(): Response {
  const body = `User-agent: *
Allow: /
Disallow: /me
Disallow: /ledger
Sitemap: ${siteUrl()}/sitemap.xml
`;
  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
