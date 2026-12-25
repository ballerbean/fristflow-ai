"use client";
// 工作台内部页（P2，Astryx）：筛选 + 表格 + 批量改归档类目。
// 数据由服务端以登录会话拉管理接口；批量走同源代理转发 session，匿名不可达。
import { useMemo, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";

export interface WorkbenchItem {
  id: string; title: string; archive_category: string; source: string;
  status: string; reviewed: boolean; desensitized: boolean; updated_at: string;
}
const CATS = [
  { id: "sap", label: "SAP" }, { id: "ai", label: "AI" },
  { id: "english", label: "英语" }, { id: "reading", label: "阅读" },
  { id: "life", label: "生活" }, { id: "other", label: "其他" },
];

export default function WorkbenchClient({ items, note }: { items: WorkbenchItem[]; note: string }) {
  const [rows, setRows] = useState(items);
  const [cat, setCat] = useState("all");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState("reading");
  const [msg, setMsg] = useState("");
  const visible = useMemo(() => rows.filter((r) =>
    (cat === "all" || r.archive_category === cat) && (!q || r.title.includes(q))), [rows, cat, q]);

  async function bulk() {
    setMsg("提交中…");
    const res = await fetch("/api/workbench/bulk-archive-category", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [...sel], archive_category: target }),
    });
    if (!res.ok) { setMsg(`失败（${res.status}），未改动。`); return; }
    const data = (await res.json()) as { updated: number };
    setRows(rows.map((r) => (sel.has(r.id) ? { ...r, archive_category: target } : r)));
    setMsg(`已批量改 ${data.updated} 篇到 ${target}（只改类目，不改发布状态）。`);
    setSel(new Set());
  }

  return (
    <VStack gap={4}>
      <Heading level={1}>工作台 · 文档管理</Heading>
      <Text type="body" color="secondary">{note}</Text>
      <TextInput label="搜索标题" value={q} onChange={setQ} placeholder="标题关键词" hasClear />
      <HStack gap={2}>
        <Button label="全部" variant={cat === "all" ? "primary" : "ghost"} onClick={() => setCat("all")} />
        {CATS.map((c) => (
          <Button key={c.id} label={c.label} variant={cat === c.id ? "primary" : "ghost"}
            onClick={() => setCat(c.id)} />
        ))}
      </HStack>
      <Card padding={4}>
        <VStack gap={3}>
          <Text type="body">已选 {sel.size} 篇，批量改到：</Text>
          <HStack gap={2}>
            {CATS.map((c) => (
              <Button key={c.id} label={c.label} variant={target === c.id ? "primary" : "ghost"}
                onClick={() => setTarget(c.id)} />
            ))}
            <Button label="执行批量改类目" variant="primary" isDisabled={sel.size === 0} onClick={bulk} />
          </HStack>
          {msg ? <Text type="body">{msg}</Text> : null}
        </VStack>
      </Card>
      <table className="wb-table">
        <thead><tr><th>选</th><th>标题</th><th>类目</th><th>来源</th><th>状态</th><th>复核/脱敏</th><th>更新</th></tr></thead>
        <tbody>
          {visible.map((r) => (
            <tr key={r.id}>
              <td><CheckboxInput label={r.title} isLabelHidden value={sel.has(r.id)}
                onChange={(checked: boolean) => {
                  const next = new Set(sel);
                  if (checked) next.add(r.id); else next.delete(r.id);
                  setSel(next);
                }} /></td>
              <td>{r.title}</td>
              <td><Badge label={CATS.find((c) => c.id === r.archive_category)?.label ?? r.archive_category} variant="neutral" /></td>
              <td>{r.source}</td><td>{{ draft: "草稿", published: "已发布", archived: "已归档" }[r.status] ?? r.status}</td>
              <td>{r.reviewed ? "已复核" : "未复核"} / {r.desensitized ? "已脱敏" : "未脱敏"}</td>
              <td className="wb-td-date">{r.updated_at.slice(0, 10)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {visible.length === 0 && <Text type="body">没有匹配的文档。</Text>}
    </VStack>
  );
}
