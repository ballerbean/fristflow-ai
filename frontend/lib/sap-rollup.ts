/**
 * BOM 多级展开 + 用量/成本滚加页的数据层。
 *
 * 输入是 frontend/public/data/sap/rollup.json（分析产物，页面只读不改写）。
 * 契约要点：
 * - 节点的 `qty` 已经是「对 1 单位成品的累计用量」（父件累计 × 本层 per × 废品率），
 *   `per` 是本层单件用量，`scrap` 是废品率百分数；
 * - 叶子按物料号可能重复出现（同一原材料挂在多个父件下），汇总必须按物料号合并；
 * - 单价按物料类型假设（assumed_price），金额为「每条叶子行先四舍五入到分再合计」，
 *   与 JSON 里的 assumed_total 一致。
 *
 * 这里只做纯函数换算，便于单测直接对着 JSON 校验合计。
 */

export interface BomNode {
  id: string;
  name: string;
  type: string;
  uom: string;
  qty: number;
  plant: string;
  lead: number;
  leaf?: boolean;
  per?: number;
  u?: string;
  scrap?: number;
  children?: BomNode[];
}

export interface RollupLeaf {
  id: string;
  name: string;
  type: string;
  uom: string;
  qty: number;
  unit_price: number;
  amount: number;
}

export interface RollupSample {
  root: string;
  name: string;
  type: string;
  nodes: number;
  max_depth: number;
  leaf_count: number;
  total_qty: number;
  assumed_total: number;
  tree: BomNode;
  leaves: RollupLeaf[];
}

export interface RollupData {
  assumed_price: Record<string, number>;
  note: string;
  samples: RollupSample[];
}

/** 展开树的一行：带层深与是否末级，供表格渲染。 */
export interface FlatRow {
  key: string;
  depth: number;
  node: BomNode;
  isLeaf: boolean;
  /** 该物料号是否在 BOM 引用中缺主数据（页面据此标注）。 */
  missingMaster: boolean;
}

/** 缺主数据的行在 JSON 里被写成「（主数据缺失）」，叶表里简写为「（缺失）」。 */
export function isMissingName(name: string): boolean {
  return name.includes("缺失");
}

export function isMissingMaster(node: BomNode): boolean {
  return isMissingName(node.name);
}

export function childrenOf(node: BomNode): BomNode[] {
  return Array.isArray(node.children) ? node.children : [];
}

/** 深度优先展开（默认全展开时用），key 用路径避免重复物料号撞 key。 */
export function flattenTree(root: BomNode): FlatRow[] {
  const rows: FlatRow[] = [];
  const visit = (node: BomNode, depth: number, path: string) => {
    rows.push({
      key: path,
      depth,
      node,
      isLeaf: node.leaf === true || childrenOf(node).length === 0,
      missingMaster: isMissingMaster(node),
    });
    childrenOf(node).forEach((child, index) => visit(child, depth + 1, `${path}-${index}`));
  };
  visit(root, 0, "0");
  return rows;
}

/** 树里出现的最深层（root 记 0 层，故 8 层结构的 JSON 会给出 7）。 */
export function maxDepthOf(root: BomNode): number {
  return flattenTree(root).reduce((max, row) => Math.max(max, row.depth), 0);
}

export function nodeCountOf(root: BomNode): number {
  return flattenTree(root).length;
}

/** 按物料号合并的叶料累计用量（含负用量：联产品/废料回收）。 */
export function aggregateLeaves(
  root: BomNode,
): { id: string; name: string; type: string; uom: string; qty: number; occurrences: number }[] {
  const byId = new Map<string, { id: string; name: string; type: string; uom: string; qty: number; occurrences: number }>();
  for (const row of flattenTree(root)) {
    if (!row.isLeaf) continue;
    const existing = byId.get(row.node.id);
    if (existing) {
      existing.qty += row.node.qty;
      existing.occurrences += 1;
      if (!isMissingName(row.node.name) && isMissingName(existing.name)) {
        existing.name = row.node.name;
      }
    } else {
      byId.set(row.node.id, {
        id: row.node.id,
        name: row.node.name,
        type: row.node.type,
        uom: row.node.uom,
        qty: row.node.qty,
        occurrences: 1,
      });
    }
  }
  return [...byId.values()].sort((a, b) => Math.abs(b.qty) - Math.abs(a.qty));
}

/** 金额先按行四舍五入到分再合计，与 rollup.json 的 assumed_total 对齐。 */
export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export interface LeafCost {
  id: string;
  name: string;
  type: string;
  uom: string;
  qty: number;
  unit_price: number;
  amount: number;
  /** 同一物料号在树里出现的次数，>1 时页面标注「多父件共用」。 */
  occurrences: number;
}

export interface LeafCostResult {
  rows: LeafCost[];
  total: number;
  totalQty: number;
}

/** 叶料成本汇总：qty × 假设单价（按倍率缩放用量），逐行取分后合计。 */
export function leafCosts(
  root: BomNode,
  assumedPrice: Record<string, number>,
  multiplier = 1,
  /**
   * 叶料级单价（来自数据集 JSON 的 leaves[].unit_price，已按物料净重折算）。
   * 优先于按物料类型给的统一单价，否则页面算出的合计会与 JSON 的 assumed_total 不一致。
   */
  unitPriceById: Record<string, number> = {},
): LeafCostResult {
  const rows = aggregateLeaves(root).map((leaf) => {
    const unitPrice = unitPriceById[leaf.id] ?? assumedPrice[leaf.type] ?? 0;
    const qty = leaf.qty * multiplier;
    return {
      id: leaf.id,
      name: leaf.name,
      type: leaf.type,
      uom: leaf.uom,
      qty,
      unit_price: unitPrice,
      amount: roundMoney(qty * unitPrice),
      occurrences: leaf.occurrences,
    };
  });
  return {
    rows,
    total: roundMoney(rows.reduce((sum, row) => sum + row.amount, 0)),
    totalQty: rows.reduce((sum, row) => sum + row.qty, 0),
  };
}

/** 样本切换器的标签：`M1869 · 8 层` 之类。 */
export function sampleLabel(sample: RollupSample): string {
  return `${sample.root} · ${sample.max_depth} 层`;
}

/** 样本副标签：节点数与叶料数，用于卡片第二行。 */
export function sampleMeta(sample: RollupSample): string {
  return `${sample.nodes} 节点 · ${sample.leaf_count} 种叶料`;
}

/** 数量倍率档位（1 / 10 / 100 件成品）。 */
export const MULTIPLIERS = [1, 10, 100] as const;
export type Multiplier = (typeof MULTIPLIERS)[number];

/** 废品率显示：JSON 里 2.5 表示 2.5%。 */
export function formatScrap(scrap: number | undefined): string {
  if (typeof scrap !== "number" || scrap === 0) return "—";
  return `${scrap}%`;
}

/** 自制 / 采购标注：叶子即外购件，父件即自制件。 */
export function roleLabel(isLeaf: boolean): string {
  return isLeaf ? "采购件" : "自制件";
}
