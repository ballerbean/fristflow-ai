import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // 记账应用统一入口：/ledger/* 反代到 ledger 容器（portal-net 内 alias=ledger）。
  // 记账前端构建时 base 固定为 /ledger/，静态资源与 API 都由该前缀走通。
  async rewrites() {
    const ledger = process.env.LEDGER_BASE_URL ?? "http://ledger:8888";
    return [
      { source: "/ledger", destination: `${ledger}/ledger` },
      { source: "/ledger/:path*", destination: `${ledger}/ledger/:path*` },
    ];
  },
};

export default nextConfig;
