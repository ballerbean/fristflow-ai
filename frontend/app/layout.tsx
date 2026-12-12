import type { Metadata } from "next";
import SiteFooter from "@/components/SiteFooter";
import SiteNav from "@/components/SiteNav";
import UmamiAnalytics from "@/components/UmamiAnalytics";
import { SITE_DESCRIPTION, SITE_NAME } from "@/lib/metadata";
import { siteUrl } from "@/lib/site-url";
import "./styles/fonts.css";
import "./globals.css";
import "./styles/components.css";
import "./styles/category.css";
import "./styles/prose.css";
import "./styles/artifact.css";
import "./styles/home.css";
import "./styles/uipack.css";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  openGraph: {
    type: "website",
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    url: siteUrl(),
    siteName: SITE_NAME,
    locale: "zh_CN",
  },
  twitter: { card: "summary_large_image", title: SITE_NAME, description: SITE_DESCRIPTION },
  alternates: {
    types: {
      "application/rss+xml": [{ url: "/rss.xml", title: `${SITE_NAME} RSS` }],
    },
  },
};

/** Umami 仅自托管且显式配置时启用；地址必须是 https 或站内路径，拒绝其它协议。 */
function umamiConfig(): { src: string; websiteId: string } | null {
  const src = process.env.UMAMI_SCRIPT_URL?.trim();
  const websiteId = process.env.UMAMI_WEBSITE_ID?.trim();
  if (!src || !websiteId) return null;
  if (!src.startsWith("https://") && !src.startsWith("/")) return null;
  return { src, websiteId };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const umami = umamiConfig();
  return (
    <html lang="zh-CN">
      <head>
        <link
          as="font"
          crossOrigin="anonymous"
          href="/fonts/bebas-neue-latin.woff2"
          rel="preload"
          type="font/woff2"
        />
      </head>
      <body>
        <a className="skip-link" href="#main-content">
          跳到主要内容
        </a>
        <SiteNav />
        <main className="site-main" id="main-content">
          {children}
        </main>
        <SiteFooter />
        {umami && <UmamiAnalytics src={umami.src} websiteId={umami.websiteId} />}
      </body>
    </html>
  );
}
