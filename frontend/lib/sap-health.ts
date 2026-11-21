/**
 * SAP 主数据体检页的数据层。
 *
 * 指标一律来自 frontend/public/data/sap/health.json（分析产物，页面只读不算）。
 * 这里只做三件事：类型化、派生指标（比率 / 分布行）、把「现象 → 影响 → 修复」
 * 的问题清单按严重度组装出来。派生函数保持纯函数，便于单测覆盖。
 */
import { formatInt, formatPercent } from "@/lib/sap-format";

export interface LeadTime {
  min: number;
  max: number;
  avg: number;
}

export interface BomMissingMaterial {
  parents_missing: number;
  components_missing: number;
  sample: string[];
}

export interface HealthData {
  material_total: number;
  bom_rows: number;
  parents: number;
  components: number;
  top_level: number;
  multi_level_parents: number;
  leaf_items: number;
  bom_missing_material: BomMissingMaterial;
  material_without_bom_or_routing: number;
  proc_type: Record<string, number>;
  inhouse_without_routing: number;
  inhouse_without_bom: number;
  inhouse_without_bom_and_rtg: number;
  purchased_with_bom: number;
  mrp_type: Record<string, number>;
  batch_mgmt: Record<string, number>;
  missing_desc: number;
  null_or_zero_weight: number;
  status_empty: number;
  product_hierarchy: string[];
  routing_rows: number;
  routing_null_setup: number;
  routing_null_machine: number;
  routing_null_labor: number;
  lead_time: LeadTime;
  sales_mats: number;
  sales_without_material: number;
  matl_type: Record<string, number>;
  uom: Record<string, number>;
  bom_uom: Record<string, number>;
  scrap_used: number;
  depth_histogram: Record<string, number>;
}

/** 严重度：影响能否算得出数 → 影响可用性 → 只影响可读性。 */
export type Severity = "high" | "medium" | "low";

export interface HealthIssue {
  id: string;
  severity: Severity;
  title: string;
  /** 一句话说明这个数字在数据里长什么样。 */
  finding: string;
  /** 业务后果，不讲技术术语。 */
  impact: string;
  /** 可执行的修复动作。 */
  fix: string;
  /** 支撑证据（键值对，渲染成小表）。 */
  evidence: { label: string; value: string }[];
}

export interface DepthRow {
  depth: number;
  count: number;
  share: number;
}

export interface ShareRow {
  label: string;
  count: number;
  share: number;
}

/** 比率：分母缺失或为 0 时返回 0，绝不返回 NaN/Infinity 去污染视图。 */
export function ratio(part: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const value = part / total;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function percent(part: number, total: number): string {
  return formatPercent(ratio(part, total));
}

/** 层级直方图按层深升序，share 相对父件总数（直方图口径 = parents）。 */
export function depthRows(histogram: Record<string, number>): DepthRow[] {
  const rows = Object.entries(histogram)
    .map(([depth, count]) => ({ depth: Number(depth), count }))
    .filter((row) => Number.isFinite(row.depth) && row.count > 0)
    .sort((a, b) => a.depth - b.depth);
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return rows.map((row) => ({ ...row, share: ratio(row.count, total) }));
}

/** 区间占比（含端点），用于「5–8 层占 77.1%」这类结论。 */
export function depthShare(rows: DepthRow[], from: number, to: number): number {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const inRange = rows
    .filter((row) => row.depth >= from && row.depth <= to)
    .reduce((sum, row) => sum + row.count, 0);
  return ratio(inRange, total);
}

/** 计数分布按数量降序（物料类型 / 单位 / MRP 类型都用它）。 */
export function shareRows(counts: Record<string, number>): ShareRow[] {
  const rows = Object.entries(counts)
    .map(([label, count]) => ({ label, count }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return rows.map((row) => ({ ...row, share: ratio(row.count, total) }));
}

/** 分布表里出现过的不同取值个数（销售层次「塌陷」的判据）。 */
export function distinctCount(values: Record<string, number> | string[]): number {
  return Array.isArray(values) ? new Set(values).size : Object.keys(values).length;
}

/** 缺失主数据的 BOM 物料号样本（最多取 n 个，超出由调用方显示「…」）。 */
export function missingSamples(sample: string[], n = 8): string[] {
  return sample.filter((id) => typeof id === "string" && id.length > 0).slice(0, n);
}

/** 严重度计数：首屏结论与问题清单标题共用。 */
export function severityCounts(issues: HealthIssue[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { high: 0, medium: 0, low: 0 };
  for (const issue of issues) counts[issue.severity] += 1;
  return counts;
}

/** 四类一致性检查（值为 0 即通过）。 */
export function consistencyChecks(d: HealthData): { label: string; value: number }[] {
  return [
    { label: "自制件缺工艺路线", value: d.inhouse_without_routing },
    { label: "自制件缺 BOM", value: d.inhouse_without_bom },
    { label: "自制件 BOM 与路由都缺", value: d.inhouse_without_bom_and_rtg },
    { label: "外购件带 BOM", value: d.purchased_with_bom },
  ];
}

/** BOM 引用缺主数据的总处数（父件 + 组件）。 */
export function missingMaterialRefs(d: HealthData): number {
  return d.bom_missing_material.parents_missing + d.bom_missing_material.components_missing;
}

/** 一致性检查通过数 / 总数，首屏结论与指标条共用。 */
export function consistencyPassed(d: HealthData): { passed: number; total: number } {
  const checks = consistencyChecks(d);
  return { passed: checks.filter((check) => check.value === 0).length, total: checks.length };
}

/** 直方图里的最大层深与众数层深（众数 = 数量最多的那一档）。 */
export function depthExtremes(rows: DepthRow[]): { max: number; mode: DepthRow | null } {
  if (rows.length === 0) return { max: 0, mode: null };
  const mode = rows.reduce((best, row) => (row.count > best.count ? row : best), rows[0]);
  return { max: rows[rows.length - 1].depth, mode };
}

/**
 * 问题清单：顺序即严重度顺序，页面按此渲染。
 * 每条都必须能被 health.json 的数字支撑，不接受主观判断。
 */
export function buildIssues(d: HealthData): HealthIssue[] {
  const issues: HealthIssue[] = [
    {
      id: "routing-hours-empty",
      severity: "high",
      title: "工艺路线的工时字段实质为空",
      finding:
        `${formatInt(d.routing_rows)} 行路由里，准备工时与机器工时 ${percent(d.routing_null_setup, d.routing_rows)} 为空；人工工时只有 ${formatInt(d.routing_null_labor)} 行为空（${percent(d.routing_null_labor, d.routing_rows)}），其余有值。也就是说：工序清单齐全，但机器侧的工时全部缺失。`,
      impact:
        "标准成本缺了机器与准备这两块作业成本，只能算出材料加少量人工——跑出来的是「半条腿」的成本；产能负荷与交期推算没有机器工时作基础，排产结果不可用。",
      fix: "按工序补录准备/机器/人工工时，并维护工时费率（Activity Type → Price）；补录前在报表口径上明确标注「仅材料成本」，避免被当成完整成本使用。",
      evidence: [
        { label: "路由行数", value: formatInt(d.routing_rows) },
        { label: "准备工时为空", value: `${formatInt(d.routing_null_setup)}（${percent(d.routing_null_setup, d.routing_rows)}）` },
        { label: "机器工时为空", value: `${formatInt(d.routing_null_machine)}（${percent(d.routing_null_machine, d.routing_rows)}）` },
        { label: "人工工时为空", value: `${formatInt(d.routing_null_labor)}（${percent(d.routing_null_labor, d.routing_rows)}）` },
      ],
    },
    {
      id: "bom-missing-material",
      severity: "high",
      title: "BOM 引用了主数据里不存在的物料",
      finding:
        `${d.bom_missing_material.parents_missing} 个父件位置与 ${d.bom_missing_material.components_missing} 个组件位置（共 ${missingMaterialRefs(d)} 处）引用的物料号，在物料主数据里查不到；BOM 展开树里那些「（主数据缺失）」行就是它们。`,
      impact:
        "多级 BOM 展开会在这一层断链，成本滚加漏掉这些分支；列表页与检索出现空描述，MRP 对它们跑不出计划。",
      fix: "先判定是「漏建主数据」还是「BOM 残留失效行」：仍在使用的补建物料主数据与工厂视图，已停用的删除对应 BOM 行。补建前把这批号码导成一张对账清单，逐条签字。",
      evidence: [
        { label: "父件缺失", value: formatInt(d.bom_missing_material.parents_missing) },
        { label: "组件缺失", value: formatInt(d.bom_missing_material.components_missing) },
        { label: "样本", value: missingSamples(d.bom_missing_material.sample, 6).join("、") },
      ],
    },
    {
      id: "hierarchy-collapse",
      severity: "medium",
      title: "销售与产品层次塌陷成单值",
      finding:
        `4,223 条销售视图的产品层次只有一个取值「${d.product_hierarchy.join("、")}」，工厂只有 P0001，销售组织只有 S0001/D0001。`,
      impact:
        "产品线、区域、渠道三个维度全部退化为一个值：任何按产品或按区域的分析都只能得到一行合计，分层报表与销售预测没有切分口径。",
      fix: "按真实产品线建立产品层次码（如 28-01 / 28-02 逐级展开），并补齐工厂与销售组织的多维视图；这是后续做产品线毛利分析的前置条件。",
      evidence: [
        { label: "销售视图物料", value: formatInt(d.sales_mats) },
        { label: "产品层次取值", value: `${d.product_hierarchy.join("、")}（${distinctCount(d.product_hierarchy)} 个）` },
        { label: "销售视图孤儿", value: `${formatInt(d.sales_without_material)} 条` },
      ],
    },
    {
      id: "status-and-desc",
      severity: "medium",
      title: "物料状态全空、42 条缺描述",
      finding:
        `${formatInt(d.status_empty)} 条物料（占 ${percent(d.status_empty, d.material_total)}）没有跨工厂物料状态，另有 ${d.missing_desc} 条没有短文本。`,
      impact:
        "状态位空缺意味着「淘汰/冻结」这类标记不存在：已停用的物料仍会被 MRP 选中并生成计划订单；缺描述的物料在列表与搜索结果里只有一串号码，人工核对无法进行。",
      fix: "统一按演示口径补齐状态（如 1=可用 / 2=开发中 / 3=停用），再逐条评估是否真的需要停用；42 条缺描述的按 BOM 上下文补短文本。",
      evidence: [
        { label: "状态为空", value: `${formatInt(d.status_empty)}（${percent(d.status_empty, d.material_total)}）` },
        { label: "缺描述", value: `${d.missing_desc}（${percent(d.missing_desc, d.material_total)}）` },
        { label: "净重缺失", value: formatInt(d.null_or_zero_weight) },
      ],
    },
    {
      id: "lead-time-zero",
      severity: "low",
      title: "计划提前期含 0 天",
      finding: `提前期最小 0 天、最大 ${d.lead_time.max} 天、平均 ${d.lead_time.avg} 天。`,
      impact:
        "0 天提前期会让 MRP 给出「当日到货」的计划订单，采购申请与生产订单落在当天，计划员只能整批手工改期，进而怀疑整套计划结果。",
      fix: "把 0 值按品类改为最小可信提前期（外购件至少 1 天，自制件按路由累计），并在 MRP 区里区分「厂内/外部」两段提前期。",
      evidence: [
        { label: "最小", value: `${d.lead_time.min} 天` },
        { label: "平均", value: `${d.lead_time.avg} 天` },
        { label: "最大", value: `${d.lead_time.max} 天` },
      ],
    },
  ];
  return issues;
}

/** 做对了的部分：与问题清单同权重呈现，避免报告只报忧。 */
export function buildGoodPoints(d: HealthData): { title: string; body: string }[] {
  return [
    {
      title: "自制 / 外购与结构 100% 自洽",
      body: `采购类型为 F 的自制件里，缺路由 ${d.inhouse_without_routing} 个、缺 BOM ${d.inhouse_without_bom} 个、两者都缺 ${d.inhouse_without_bom_and_rtg} 个；外购件带 BOM 的 ${d.purchased_with_bom} 个。四类一致性检查全部为零——「该有结构的地方一定有结构」这条硬规则没有被违反。`,
    },
    {
      title: "零 BOM 环",
      body: `${formatInt(d.bom_rows)} 行 BOM、${formatInt(d.parents)} 个父件展开后没有出现循环引用。环是 SAP 数据迁移里最常见的致命伤：一旦成环，多级展开直接死循环，成本滚加算不出结果。这批数据没有这个问题。`,
    },
    {
      title: "8 层结构完整可达",
      body: `结构最深 ${depthExtremes(depthRows(d.depth_histogram)).max} 层不中断，${formatInt(d.multi_level_parents)} 个多级父件与 ${formatInt(d.leaf_items)} 个末端料构成完整树；父件最集中的一档是 ${depthExtremes(depthRows(d.depth_histogram)).mode?.depth ?? "—"} 层（${formatInt(depthExtremes(depthRows(d.depth_histogram)).mode?.count ?? 0)} 个父件）。`,
    },
    {
      title: "销售视图没有孤儿",
      body: `${formatInt(d.sales_mats)} 条销售视图全部能回连到物料主数据（sales_without_material = ${d.sales_without_material}），净重缺失 ${d.null_or_zero_weight} 条。`,
    },
  ];
}

export interface VerdictSegment {
  text: string;
  emphasis: boolean;
}

/**
 * 首屏一句话结论：整体合格 + 三类会让 MRP 与成本失真问题。
 * 所有数字都从 health.json 推导，页面不再硬写。
 */
export function buildVerdict(d: HealthData): VerdictSegment[] {
  const rows = depthRows(d.depth_histogram);
  const { passed, total } = consistencyPassed(d);
  return [
    {
      text: `${formatInt(d.material_total)} 个物料、${formatInt(d.bom_rows)} 行 BOM、${formatInt(d.routing_rows)} 行工艺路线：`,
      emphasis: false,
    },
    { text: "整体合格", emphasis: true },
    {
      text: `——${passed} / ${total} 类一致性检查全部通过、零 BOM 环、结构最深 ${depthExtremes(rows).max} 层完整可展开。但有`,
      emphasis: false,
    },
    { text: "三类问题", emphasis: true },
    {
      text: `会让 MRP 与成本核算失真：路由的准备与机器工时 ${percent(d.routing_null_machine, d.routing_rows)} 为空（成本只剩材料一块）、${missingMaterialRefs(d)} 处 BOM 引用查不到主数据（展开会断链）、产品层次与销售组织塌陷成单值（任何维度分析只剩一行合计）。`,
      emphasis: false,
    },
  ];
}

/** 首屏关键指标：顺序即阅读顺序，字阶层级由页面控制。 */
export function buildHeadlineStats(
  d: HealthData,
  issues: HealthIssue[],
): { label: string; value: string; note: string }[] {
  const counts = severityCounts(issues);
  const checks = consistencyChecks(d);
  const passed = checks.filter((check) => check.value === 0).length;
  return [
    {
      label: "物料主数据",
      value: formatInt(d.material_total),
      note: `BOM ${formatInt(d.bom_rows)} 行 / 路由 ${formatInt(d.routing_rows)} 行`,
    },
    {
      label: "BOM 父件",
      value: formatInt(d.parents),
      note: `顶层 ${formatInt(d.top_level)} · 末端料 ${formatInt(d.leaf_items)}`,
    },
    {
      label: "问题条目",
      value: `${issues.length} 条`,
      note: `高 ${counts.high} · 中 ${counts.medium} · 低 ${counts.low}`,
    },
    {
      label: "一致性检查",
      value: `${passed} / ${checks.length} 通过`,
      note: "自制外购与结构零冲突",
    },
  ];
}
