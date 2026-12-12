import { NextRequest } from "next/server";

const API_BASE = process.env.DJANGO_API_BASE_URL ?? "http://localhost:8000";

/** 搜索代理：透传 q/page_size（钳制上限）；后端不可达时返回空结果而非 500，浮层据此降级静态索引。 */
export async function GET(req: NextRequest): Promise<Response> {
  const q = (req.nextUrl.searchParams.get("q") ?? "").slice(0, 64);
  const pageSizeRaw = parseInt(req.nextUrl.searchParams.get("page_size") ?? "10", 10);
  const pageSize = Number.isFinite(pageSizeRaw)
    ? Math.min(Math.max(pageSizeRaw, 1), 20)
    : 10;
  const upstream = `${API_BASE}/api/v1/public/search?q=${encodeURIComponent(q)}&page_size=${pageSize}`;
  try {
    const res = await fetch(upstream, {
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    return new Response(res.body, {
      status: res.status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  } catch {
    return Response.json(
      { items: [], total: 0, page: 1, page_size: pageSize, degraded: true },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
