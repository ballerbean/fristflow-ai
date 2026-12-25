import { fetchArticles } from "@/lib/api";
import { articleHref } from "@/lib/content";
import DocsClient, { type DocItem } from "./DocsClient";

// 文档归档（P1）：走后端公开文章接口（published+reviewed+敏感扫描通过才可见，
// 状态机不变），按归档类目 SAP/AI/英语/阅读/生活/其他 组织；
// 后端不可达时降级为静态入口索引并注明。旧入口映射：
// notes→阅读、records/briefings→阅读、english→英语、tags→标签筛选。
const FALLBACK: DocItem[] = [
  { title: "学习记录", href: "/notes", category: "reading", tags: [], date: "" },
  { title: "晨报归档", href: "/records/briefings", category: "reading", tags: [], date: "" },
  { title: "记录索引", href: "/records", category: "other", tags: [], date: "" },
  { title: "证据链", href: "/evidence", category: "other", tags: [], date: "" },
  { title: "标签索引", href: "/tags", category: "other", tags: [], date: "" },
  { title: "英语学习", href: "/english", category: "english", tags: [], date: "" },
];

export default async function DocsPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const { category = "all" } = await searchParams;
  let items: DocItem[] = FALLBACK;
  let note = "后端未连接，显示静态入口索引；连接后端后自动列出全部已发布文档。";
  try {
    // 后端单页上限 50，逐页拉全（上限 20 页防失控）。
    const all = [];
    let total = 0;
    for (let page = 1; page <= 20; page++) {
      const data = await fetchArticles({ page, pageSize: 50 });
      total = data.total;
      all.push(...data.items);
      if (all.length >= total || data.items.length === 0) break;
    }
    if (all.length) {
      items = all.map((a) => ({
        title: a.title,
        href: articleHref(a),
        category: a.archive_category ?? "other",
        tags: a.tags.map((t) => t.name),
        date: (a.published_at ?? "").slice(0, 10),
        source: a.source ?? "",
        summary: a.summary ?? "",
      }));
      note = `共 ${total} 篇已发布文档（过敏感扫描+复核后公开），按归档类目组织。`;
    }
  } catch {
    /* 降级静态索引 */
  }
  return <DocsClient items={items} sourceNote={note} initialCategory={category} />;
}
