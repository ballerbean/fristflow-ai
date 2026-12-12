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

const SAFE_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

function safeContentType(raw: string | null): string {
  const type = (raw ?? "").split(";")[0].trim().toLowerCase();
  return SAFE_IMAGE_TYPES.has(type) ? type : "application/octet-stream";
}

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

  // 拒绝穿越与编码逃逸：段内出现 / \ ? # 或控制字符一律 404，
  // 再逐段 encodeURIComponent，防止 %2F 解码后逃出 /media/ 前缀变成内网代理。
  const bad = path.some(
    (segment) =>
      segment === ".." ||
      segment === "." ||
      /[\\/?#\u0000-\u001f]/.test(segment),
  );
  if (bad) {
    return new Response("Not found", { status: 404, headers: NO_STORE_HEADERS });
  }

  const safePath = path.map((segment) => encodeURIComponent(segment)).join("/");
  const upstream = await fetch(`${API_BASE}/media/${safePath}`, { cache: "no-store" });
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
      // 类型白名单：非图片类型降级为 octet-stream 并 sandbox，防同源存储型 XSS
      "content-type": safeContentType(upstream.headers.get("content-type")),
      "content-security-policy": "sandbox",
    },
  });
}
