/**
 * PP/FI 节点草案（预览，未入图谱）：图谱主文件与概念页计数仍为 55/107，
 * 本文件只作扩容预览与数据准备；正式入图谱需同步 3D 主文件后
 * 再合并进 sap-graph.ts 并更新计数断言。
 */
export interface DraftNode { id: string; label: string; en: string; module: "PP" | "FI"; tcodes: readonly string[]; tables: readonly string[]; description: string }
export const PP_FI_DRAFT_NODES: readonly DraftNode[] = [
  { id: "pp-bom", label: "物料清单 BOM", en: "Bill of Material", module: "PP", tcodes: ["CS01", "CS03"], tables: ["MAST", "STPO"], description: "成品由哪些组件、按什么用量组成，是 MRP 与成本核算的共同地基。" },
  { id: "pp-routing", label: "工艺路线", en: "Routing", module: "PP", tcodes: ["CA01", "CA03"], tables: ["PLKO", "PLPO"], description: "生产工序、工时与工作中心定义，决定产能与加工成本怎么算。" },
  { id: "pp-mrp", label: "MRP 运行", en: "Material Requirements Planning", module: "PP", tcodes: ["MD01", "MD02", "MD04"], tables: ["MDKP", "MDTB"], description: "按需求、库存与提前期算出采购/生产建议，是 MM 与 PP 的主战场交界。" },
  { id: "pp-prod-order", label: "生产订单", en: "Production Order", module: "PP", tcodes: ["CO01", "CO02"], tables: ["AFKO", "AFPO"], description: "把计划落成可执行的生产单据，领料、报工、入库都挂在它上面。" },
  { id: "fi-gl", label: "总账科目", en: "G/L Account", module: "FI", tcodes: ["FS00", "FBL3N"], tables: ["SKA1", "SKB1"], description: "所有后勤过账最终落到的会计科目，自动记账配置决定落哪一科。" },
  { id: "fi-ap", label: "应付账款", en: "Accounts Payable", module: "FI", tcodes: ["FBL1N", "F110"], tables: ["BSIK", "BSAK"], description: "发票校验后形成的对供应商负债，付款运行在此清账。" },
  { id: "fi-ar", label: "应收账款", en: "Accounts Receivable", module: "FI", tcodes: ["FBL5N", "F-28"], tables: ["BSID", "BSAD"], description: "销售开票后形成的对客户债权，与 SD 开票直接衔接。" },
  { id: "fi-asset", label: "固定资产", en: "Asset Accounting", module: "FI", tcodes: ["AS01", "AW01N"], tables: ["ANLA", "ANLB"], description: "设备类采购收货后转资产并折旧，连接 MM 采购与 FI 资产。" },
] as const;
export const PP_FI_DRAFT_EDGES: readonly (readonly [string, string, string])[] = [
  ["pp-bom", "pp-mrp", "MRP 展开组件需求"],
  ["pp-mrp", "pp-prod-order", "计划订单转生产订单"],
  ["pp-routing", "pp-prod-order", "工序与工时带入订单"],
  ["pp-prod-order", "fi-gl", "领料/入库自动记账"],
  ["fi-ap", "fi-gl", "付款清账落总账"],
  ["fi-ar", "fi-gl", "收款清账落总账"],
] as const;
