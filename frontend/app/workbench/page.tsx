import { cookies } from "next/headers";
import WorkbenchClient, { type WorkbenchItem } from "./WorkbenchClient";

// 工作台内部页（P2）：middleware 先验 Django session，匿名跳转登录；
// 本页再以 session 拉管理接口（含草稿），后端不可达时明示不造假数据。
export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default async function WorkbenchPage() {
  const base = process.env.DJANGO_API_BASE_URL ?? "http://localhost:8000";
  const session = (await cookies()).get("sessionid")?.value;
  let items: WorkbenchItem[] = [];
  let note = "后端未连接或会话失效，暂无数据；登录后刷新。";
  try {
    const res = await fetch(`${base}/api/v1/admin/articles?page=1&page_size=50`, {
      cache: "no-store",
      headers: { Accept: "application/json", Cookie: `sessionid=${session ?? ""}` },
    });
    if (res.ok) {
      const data = (await res.json()) as { items: WorkbenchItem[]; total: number };
      items = data.items;
      note = `共 ${data.total} 篇（含草稿，仅登录可见）。批量改类目只改组织维度，不改发布状态。`;
    }
  } catch { /* 明示降级 */ }
  return <WorkbenchClient items={items} note={note} />;
}
