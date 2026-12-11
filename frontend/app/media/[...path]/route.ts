import type { NextRequest } from "next/server";

/**
 * 媒体反向代理：把前台的 /media/<path> 转发到 Django 的 /media/<path>。
 *
 * 为什么不用 next.config 的 rewrites：rewrites 的目标在建镜像时求值，而
 * DJANGO_API_BASE_URL 是 compose 运行时注入的（容器里 localhost 指向自己），
 * 只有运行时路由处理器才能拿到正确地址。
 *
 * 安全：Django 侧 serve_published_media 已按「文章已发布」鉴权，这里不做额外放行；
 * 仅做路径穿越兜底（后端也会再校验一次）。
 */
const API_BASE = process.env.DJANGO_API_BASE_URL ?? "http://localhost:8000";

export const dynamic = "force-dynamic";

/** 撤稿必须即时生效：图片与 404 都不进浏览器/CDN 缓存。 */
const NO_STORE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await params;

  if (path.some((segment) => segment === ".." || segment.includes("\\"))) {
    return new Response("Not found", { status: 404, headers: NO_STORE_HEADERS });
  }

  const upstream = await fetch(`${API_BASE}/media/${path.join("/")}`, { cache: "no-store" });
  if (!upstream.ok || !upstream.body) {
    return new Response("Not found", {
      status: upstream.status === 200 ? 404 : upstream.status,
      headers: NO_STORE_HEADERS,
    });
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      ...NO_STORE_HEADERS,
      "content-type": upstream.headers.get("content-type") ?? "application/octet-stream",
    },
  });
}
