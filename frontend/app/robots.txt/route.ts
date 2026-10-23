export function GET(): Response {
  const body =
    "User-agent: *\nAllow: /\nDisallow: /me\nSitemap: https://example.com/sitemap.xml\n";
  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}