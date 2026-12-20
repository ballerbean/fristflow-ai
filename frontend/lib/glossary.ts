import { SAP_GRAPH_NODES, sapGraphDomainLabel, sapGraphNodeHref } from "@/lib/sap-graph";
import { TCODES } from "@/lib/tcodes";

/** SAP 术语词典（中英对照）：图谱概念 + T-Code 名抽取汇总，手工口径一句解释。 */
export interface GlossaryEntry { zh: string; en: string; note: string; href?: string; source: string }
const fromNodes: GlossaryEntry[] = SAP_GRAPH_NODES.map((n) => ({
  zh: n.label, en: n.en, note: n.description, href: sapGraphNodeHref(n.id), source: sapGraphDomainLabel(n.domain),
}));
const fromTcodes: GlossaryEntry[] = TCODES.filter((t) => t.nameEn).map((t) => ({
  zh: t.nameZh, en: t.nameEn, note: `${t.code}：${t.usage}`, href: "/tools/tcode", source: `T-Code · ${t.module}`,
}));
const seen = new Set<string>();
export const GLOSSARY: readonly GlossaryEntry[] = [...fromNodes, ...fromTcodes].filter((e) => {
  const key = `${e.zh}|${e.en}`;
  if (seen.has(key)) return false;
  seen.add(key); return true;
});
/**
 * 多关键词 AND，全部字段大小写不敏感：
 * 「me21n」能命中注里的 ME21N，「order purchase」「采购 订单」也能命中。
 */
export function searchGlossary(query: string): GlossaryEntry[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...GLOSSARY];
  return GLOSSARY.filter((e) => {
    const haystack = `${e.zh} ${e.en} ${e.note} ${e.source}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
