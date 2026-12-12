"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

declare global {
  interface Window {
    umami?: { track: (props?: Record<string, unknown>) => void };
  }
}

interface Props {
  /** 自托管 Umami 脚本地址，如 https://analytics.example.com/script.js */
  src: string;
  websiteId: string;
}

const PRIVATE_PREFIXES = ["/me", "/ledger"];

/**
 * Umami 自托管统计：仅当服务端 env 同时配置 UMAMI_SCRIPT_URL 与
 * UMAMI_WEBSITE_ID 时才由 layout 渲染本组件；未配置不加载任何脚本。
 * 关闭自动采集，手动上报公开页浏览，私有区路径永不上报。
 */
export default function UmamiAnalytics({ src, websiteId }: Props) {
  const pathname = usePathname();
  const loaded = useRef(false);

  useEffect(() => {
    if (!loaded.current) return;
    if (PRIVATE_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return;
    window.umami?.track();
  }, [pathname]);

  return (
    <Script
      data-auto-track="false"
      data-website-id={websiteId}
      onLoad={() => {
        loaded.current = true;
        if (
          !PRIVATE_PREFIXES.some((prefix) =>
            window.location.pathname.startsWith(prefix),
          )
        ) {
          window.umami?.track();
        }
      }}
      src={src}
      strategy="afterInteractive"
    />
  );
}
