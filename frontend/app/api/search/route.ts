import { NextRequest } from "next/server";

const API_BASE = process.env.DJANGO_API_BASE_URL ?? "http://localhost:8000";

export async function GET(req: NextRequest): Promise<Response> {
  const q = req.nextUrl.searchParams.get("q") ?? "";
  const upstream = `${API_BASE}/api/v1/public/search?q=${encodeURIComponent(q)}`;
  const res = await fetch(upstream, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  return new Response(res.body, {
    status: res.status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}