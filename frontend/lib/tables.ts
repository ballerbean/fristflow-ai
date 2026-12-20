import { SAP_GRAPH_NODES, sapGraphDomainLabel, sapGraphNodeHref } from "@/lib/sap-graph";

/** 字段/表速查：由图谱节点 tables/tcodes 反查聚合，不另维护一份表清单。 */
export interface TableEntry {
  table: string;
  concepts: { label: string; en: string; href: string; domain: string }[];
  tcodes: readonly string[];
}
export const TABLE_ENTRIES: readonly TableEntry[] = (() => {
  const map = new Map<string, { concepts: TableEntry["concepts"]; tcodes: Set<string> }>();
  for (const n of SAP_GRAPH_NODES) {
    for (const t of n.tables) {
      const e = map.get(t) ?? { concepts: [], tcodes: new Set<string>() };
      e.concepts.push({ label: n.label, en: n.en, href: sapGraphNodeHref(n.id), domain: sapGraphDomainLabel(n.domain) });
      n.tcodes.forEach((c) => e.tcodes.add(c));
      map.set(t, e);
    }
  }
  return [...map].map(([table, e]) => ({ table, concepts: e.concepts, tcodes: [...e.tcodes].sort() }))
    .sort((a, b) => a.table.localeCompare(b.table));
})();
/** 多关键词 AND：表名、T-Code、概念中英文名、所属域任一字段命中该词即可。 */
export function searchTables(query: string): TableEntry[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...TABLE_ENTRIES];
  return TABLE_ENTRIES.filter((e) => {
    const haystack = [
      e.table,
      ...e.tcodes,
      ...e.concepts.flatMap((c) => [c.label, c.en, c.domain]),
    ].join(" ").toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
