"use client";
// 文档归档（Astryx，P1）：归档类目筛选 + 标签筛选 + 搜索 + 卡片/列表双视图。
// 数据来自后端公开文章接口（published+reviewed+敏感扫描通过才可见，服务端传入）。
import { useMemo, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";

export interface DocItem {
  title: string;
  href: string;
  /** 归档类目：sap/ai/english/reading/life/other（旧入口为其原板块名） */
  category: string;
  tags: string[];
  date: string;
  source?: string;
  summary?: string;
}

const CATEGORIES: { id: string; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "sap", label: "SAP" },
  { id: "ai", label: "AI" },
  { id: "english", label: "英语" },
  { id: "reading", label: "阅读" },
  { id: "life", label: "生活" },
  { id: "other", label: "其他" },
];

const LABELS: Record<string, string> = Object.fromEntries(
  CATEGORIES.map((c) => [c.id, c.label]),
);

export default function DocsClient({
  items,
  sourceNote,
  initialCategory = "all",
}: {
  items: DocItem[];
  sourceNote: string;
  initialCategory?: string;
}) {
  const [cat, setCat] = useState(
    CATEGORIES.some((c) => c.id === initialCategory) ? initialCategory : "all",
  );
  const [tag, setTag] = useState("");
  const [q, setQ] = useState("");
  const [view, setView] = useState<"card" | "list">("card");

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.category, (m.get(i.category) ?? 0) + 1);
    return m;
  }, [items]);
  const allTags = useMemo(
    () => Array.from(new Set(items.flatMap((i) => i.tags))).sort(),
    [items],
  );
  const visible = items.filter(
    (i) =>
      (cat === "all" || i.category === cat) &&
      (!tag || i.tags.includes(tag)) &&
      (!q ||
        i.title.includes(q) ||
        (i.summary ?? "").includes(q) ||
        i.tags.some((t) => t.includes(q))),
  );

  return (
    <div className="wb-page">
      <header className="wb-pagehead wb-enter"><h1>文档归档</h1><p>{sourceNote}</p></header>
      <div className="wb-docs-filters">
      <TextInput
        label="搜索文档"
        value={q}
        onChange={setQ}
        placeholder="标题、摘要或标签"
        hasClear
      />
      <div className="wb-chip-row">
        {CATEGORIES.map((c) => (
          <Button
            key={c.id}
            label={`${c.label} ${c.id === "all" ? items.length : (counts.get(c.id) ?? 0)}`}
            variant={cat === c.id ? "primary" : "ghost"}
            onClick={() => setCat(c.id)}
          />
        ))}
        <Button
          label={view === "card" ? "列表视图" : "卡片视图"}
          variant="ghost"
          onClick={() => setView(view === "card" ? "list" : "card")}
        />
      </div>
      {allTags.length > 0 && (
        <div className="wb-chip-row">
          <Button
            label="全部标签"
            variant={tag === "" ? "primary" : "ghost"}
            onClick={() => setTag("")}
          />
          {allTags.map((t) => (
            <Button
              key={t}
              label={t}
              variant={tag === t ? "primary" : "ghost"}
              onClick={() => setTag(tag === t ? "" : t)}
            />
          ))}
        </div>
      )}
      </div>
      <Text type="body" color="secondary">
        显示 {visible.length} / {items.length} 篇
      </Text>
      {view === "card" ? (
        <div className="wb-doc-grid">
          {visible.map((i) => (
            <Card key={i.href} padding={0}>
              <div className="wb-doc-card">
                <HStack gap={2} vAlign="center">
                  <Badge label={LABELS[i.category] ?? i.category} variant="neutral" />
                  <Heading level={2}>{i.title}</Heading>
                </HStack>
                {i.summary ? <Text type="body">{i.summary}</Text> : null}
                <Text type="body" color="secondary">
                  {[i.date, i.source, i.tags.join(" · ")].filter(Boolean).join("  ")}
                </Text>
                <HStack gap={2}>
                  <Button label="打开" variant="primary" href={i.href} />
                </HStack>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <VStack gap={1}>
          {visible.map((i) => (
            <HStack key={i.href} gap={2} vAlign="center">
              <Badge label={LABELS[i.category] ?? i.category} variant="neutral" />
              <Button label={i.title} variant="ghost" href={i.href} />
              <Text type="body" color="secondary">
                {[i.date, i.tags.join(" · ")].filter(Boolean).join("  ")}
              </Text>
            </HStack>
          ))}
        </VStack>
      )}
      {visible.length === 0 && <Text type="body">没有匹配的文档。</Text>}
    </div>
  );
}
