import { NextResponse, type NextRequest } from "next/server";

// 同源代理：转发 session cookie 到后端批量改类目接口，鉴权在后端（staff+权限）。
export async function POST(request: NextRequest): Promise<NextResponse> {
  const base = process.env.DJANGO_API_BASE_URL ?? "http://localhost:8000";
  const session = request.cookies.get("sessionid")?.value;
  const csrf = request.cookies.get("csrftoken")?.value ?? "";
  if (!session) return NextResponse.json({ detail: "unauthorized" }, { status: 401 });
  const body = await request.text();
  try {
    const res = await fetch(`${base}/api/v1/admin/articles/bulk-archive-category`, {
      method: "POST", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-CSRFToken": csrf, Referer: request.url, Cookie: `sessionid=${session}; csrftoken=${csrf}` },
      body,
    });
    return new NextResponse(await res.text(), {
      status: res.status, headers: { "Content-Type": "application/json" },
    });
  } catch {
    return NextResponse.json({ detail: "backend_unreachable" }, { status: 502 });
  }
}
