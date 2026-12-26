import type { Metadata } from "next";
import Link from "next/link";
import { loadBriefingIndex } from "@/lib/briefing-index";

/**
 * 晨报报表（登录区）：飞书多维表格索引的站内报表呈现。
 * middleware 对 /records/briefings* 先验 Django session，未登录跳登录页；
 * 飞书租户链接只在本页服务端渲染，绝不进公开页/仓库（数据在私有索引文件）。
 * 禁止静态化，避免构建期预渲染 HTML 绕过鉴权。
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "晨报报表",
  description: "每日晨报索引报表，登录后可见。",
  robots: { index: false, follow: false },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month } = await searchParams;
  const index = loadBriefingIndex();
  const months = [...new Set(index.entries.map((e) => e.date.slice(0, 7)))].sort().reverse();
  const active = month && months.includes(month) ? month : "";
  const rows = active ? index.entries.filter((e) => e.date.startsWith(active)) : index.entries;
  const dual = index.entries.filter((e) => e.link && e.html_link).length;
  const latest = index.entries[0];
  return (
    <div className="wb-page">
      <header className="wb-pagehead4 wb-enter">
        <h1>晨报报表</h1>
        <p>飞书多维表格索引的站内报表：每期云文档深版 + HTML 精华版直达。链接仅登录区可见，不对外公开。</p>
      </header>
      {index.available && index.entries.length > 0 ? (
        <>
          <section className="wb-report-stats" aria-label="晨报统计">
            <div><strong>{index.entries.length}</strong><span>总期数</span></div>
            <div><strong>{dual}</strong><span>双链接齐全</span></div>
            <div><strong>{latest?.date ?? "—"}</strong><span>最新一期</span></div>
            <div>
              {index.base_url ? (
                <a className="wb-report-base" href={index.base_url} target="_blank" rel="noreferrer">打开飞书多维表格 ↗</a>
              ) : <span>多维表格链接未同步</span>}
            </div>
          </section>
          <nav className="wb-report-months" aria-label="按月筛选">
            <Link href="/records/briefings" className={!active ? "is-active" : ""}>全部</Link>
            {months.map((m) => (
              <Link key={m} href={`/records/briefings?month=${m}`} className={active === m ? "is-active" : ""}>{m}</Link>
            ))}
          </nav>
          <table className="wb-table wb-report-table">
            <thead><tr><th>日期</th><th>头条</th><th>主题</th><th>条目</th><th>链接</th></tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={`${e.date}|${e.title}`}>
                  <td className="wb-td-date">{e.date}</td>
                  <td className="wb-report-title">{e.title}</td>
                  <td>{e.tags.length ? e.tags.join(" · ") : "—"}</td>
                  <td className="wb-td-date">{e.count || "—"}</td>
                  <td className="wb-report-links">
                    {e.link ? <a href={e.link} target="_blank" rel="noreferrer">云文档 ↗</a> : null}
                    {e.html_link ? <a href={e.html_link} target="_blank" rel="noreferrer">HTML ↗</a> : null}
                    {!e.link && !e.html_link ? "缺失" : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <p>暂无晨报索引：私有数据文件尚未同步到服务端。登录后运行同步脚本生成私有索引再刷新；部署时需挂载该文件或设置 BRIEFING_INDEX_PRIVATE_PATH。</p>
      )}
    </div>
  );
}
