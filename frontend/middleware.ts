import { NextResponse, type NextRequest } from "next/server";

// 私有区边界：/me/*、/ledger*、/workbench* 与 /records/briefings* 一律先鉴权（ledger 纵深防御，不依赖其自有鉴权），未登录跳转 Django Admin 登录页。
// /records/briefings 是晨报索引草稿核对页：条目全部未公开（双标记关闭），
// 标题含内部口径，未登录不得可见，故与 /me 同走 Django session 鉴权。
// 登录态复用 Django session（sessionid cookie），不新建后端端点，
// 用现有管理接口的 200 / 401 作为登录态判定依据。

/** 浏览器可访问的后台基址（登录跳转用）。 */
const DJANGO_PUBLIC_BASE = process.env.DJANGO_PUBLIC_BASE_URL ?? "http://localhost:8000";
/** 服务端调用后端的基址（容器内为 http://backend:8000）。 */
const DJANGO_API_BASE = process.env.DJANGO_API_BASE_URL ?? "http://localhost:8000";

const NOINDEX = "noindex, nofollow";

/** 持有有效 Django 管理会话才放行。 */
async function hasValidSession(request: NextRequest): Promise<boolean> {
  const sessionId = request.cookies.get("sessionid")?.value;
  if (!sessionId) return false;

  try {
    const res = await fetch(`${DJANGO_API_BASE}/api/v1/admin/articles?page=1&page_size=1`, {
      cache: "no-store",
      headers: { Accept: "application/json", Cookie: `sessionid=${sessionId}` },
    });
    return res.status === 200;
  } catch {
    // 后端不可达时按未登录处理，私有区保持关闭。
    return false;
  }
}

export async function middleware(request: NextRequest): Promise<NextResponse> {
  if (!(await hasValidSession(request))) {
    const nextPath = `${request.nextUrl.pathname}${request.nextUrl.search}`;
    const loginUrl = `${DJANGO_PUBLIC_BASE}/admin/login/?next=${encodeURIComponent(nextPath)}`;
    // 显式 302；NextResponse.redirect 默认返回 307。
    const response = NextResponse.redirect(loginUrl, 302);
    response.headers.set("X-Robots-Tag", NOINDEX);
    return response;
  }

  const response = NextResponse.next();
  response.headers.set("X-Robots-Tag", NOINDEX);
  return response;
}

export const config = {
  matcher: ["/me/:path*", "/ledger", "/ledger/:path*", "/records/briefings", "/records/briefings/:path*", "/workbench", "/workbench/:path*"],
  // 需要读取运行期环境变量（DJANGO_API_BASE_URL 由 compose 在启动时注入），
  // 而 Edge 运行时会把它内联到构建产物里，故使用 Node.js 运行时。
  runtime: "nodejs",
};
