import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // public/ 下的演示是目录 + index.html，Next 默认会把 /demos/x/ 去尾斜杠成 /demos/x 再 404。
  // 关闭自动去尾斜杠，由下面两条 rewrite 把两种写法都指向目录内的 index.html。
  skipTrailingSlashRedirect: true,
  // 记账应用统一入口：/ledger/* 反代到 ledger 容器（portal-net 内 alias=ledger）。
  // 记账前端构建时 base 固定为 /ledger/，静态资源与 API 都由该前缀走通。
  async rewrites() {
    const ledger = process.env.LEDGER_BASE_URL ?? "http://ledger:8888";
    return [
      { source: "/demos/:slug/", destination: "/demos/:slug/index.html" },
      { source: "/demos/:slug", destination: "/demos/:slug/index.html" },
      { source: "/ledger", destination: `${ledger}/ledger` },
      { source: "/ledger/:path*", destination: `${ledger}/ledger/:path*` },
    ];
  },
};

export default nextConfig;
