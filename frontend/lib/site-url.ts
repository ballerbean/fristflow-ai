const LOCAL_SITE_URL = "http://localhost:3000";

/**
 * canonical 站点 URL：环境变量优先，空值回退本地。
 * 生产环境必须配置 NEXT_PUBLIC_SITE_URL，否则 sitemap/RSS 会指向 localhost。
 */
export function siteUrl(): string {
  const value = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (value) return value.replace(/\/+$/, "");
  if (process.env.NODE_ENV === "production") {
    console.warn("[seo] NEXT_PUBLIC_SITE_URL 未设置，回退到 localhost；生产环境必须配置真实域名。");
  }
  return LOCAL_SITE_URL;
}
