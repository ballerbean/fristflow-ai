import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // public/demos/sap-km 仍是「目录 + index.html」的离线演示，Next 默认会把 /demos/x/
  // 去尾斜杠成 /demos/x 再 404。关闭自动去尾斜杠，用下面两条 rewrite 指向 index.html。
  // 英语口语/设计令牌两件作品已迁入站内原生路由（/ai/works/*），不再需要通用 demo rewrite。
  skipTrailingSlashRedirect: true,
  // 记账应用统一入口：/ledger/* 反代到 ledger 容器（portal-net 内 alias=ledger）。
  // 记账前端构建时 base 固定为 /ledger/，静态资源与 API 都由该前缀走通。
  async rewrites() {
    const ledger = process.env.LEDGER_BASE_URL ?? "http://ledger:8888";
    return [
      { source: "/demos/sap-km/", destination: "/demos/sap-km/index.html" },
      { source: "/demos/sap-km", destination: "/demos/sap-km/index.html" },
      { source: "/ledger", destination: `${ledger}/ledger` },
      { source: "/ledger/:path*", destination: `${ledger}/ledger/:path*` },
    ];
  },
};

export default nextConfig;
