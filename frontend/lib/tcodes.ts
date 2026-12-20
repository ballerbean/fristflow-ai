/**
 * T-Code 速查数据（工具箱 T1）：MM / WM / QM / SD 高频事务码。
 * 内容为通用 SAP 知识，不含任何真实项目、客户或单据信息。
 * 纯前端静态数据，搜索走 searchTcodes 纯函数，可单测。
 */

export type TcodeModule = "MM" | "WM" | "QM" | "SD";

export interface TcodeEntry {
  /** 事务码，如 ME21N、/SCWM/MON。 */
  code: string;
  /** 中文名。 */
  nameZh: string;
  /** 英文名（SAP 菜单英文原文的常用说法）。 */
  nameEn: string;
  module: TcodeModule;
  /** 一句话用途：什么时候打开它。 */
  usage: string;
  /** 易混提示：和谁容易记混、区别在哪；没有则省略。 */
  confusion?: string;
}

export const TCODE_MODULES: readonly { id: TcodeModule; label: string }[] = [
  { id: "MM", label: "MM 采购与库存" },
  { id: "WM", label: "WM 仓储" },
  { id: "QM", label: "QM 质量" },
  { id: "SD", label: "SD 销售" },
] as const;

export const TCODES: readonly TcodeEntry[] = [
  // ---------- MM 采购与库存 ----------
  { code: "ME51N", nameZh: "创建采购申请", nameEn: "Create Purchase Requisition", module: "MM", usage: "手工提采购需求，是 P2P 链的起点。", confusion: "ME52N 是改、ME53N 是看；尾号 1/2/3 分别对应建/改/显。" },
  { code: "ME52N", nameZh: "修改采购申请", nameEn: "Change Purchase Requisition", module: "MM", usage: "改 PR 的数量、交期、科目分配等。" },
  { code: "ME53N", nameZh: "显示采购申请", nameEn: "Display Purchase Requisition", module: "MM", usage: "只读查看 PR 明细与审批状态。" },
  { code: "ME54N", nameZh: "批准采购申请", nameEn: "Release Purchase Requisition", module: "MM", usage: "对 PR 做审批释放，未释放的 PR 转不了 PO。" },
  { code: "ME21N", nameZh: "创建采购订单", nameEn: "Create Purchase Order", module: "MM", usage: "手工建 PO，可参照 PR、合同、询价单。", confusion: "ME22N 改、ME23N 看；批量自动转单用 ME59N。" },
  { code: "ME22N", nameZh: "修改采购订单", nameEn: "Change Purchase Order", module: "MM", usage: "改 PO 数量、价格、交期，或做行项目删除标记。" },
  { code: "ME23N", nameZh: "显示采购订单", nameEn: "Display Purchase Order", module: "MM", usage: "只读查看 PO 及收货、发票的历史记录。" },
  { code: "ME29N", nameZh: "批准采购订单", nameEn: "Release Purchase Order", module: "MM", usage: "逐单审批 PO；审批后才允许收货与后续处理。", confusion: "ME28 是批量审批清单，ME29N 是单张审批。" },
  { code: "ME59N", nameZh: "自动创建采购订单", nameEn: "Automatic Generation of Purchase Orders", module: "MM", usage: "把已批准且有货源的 PR 批量自动转成 PO。" },
  { code: "ME2L", nameZh: "按供应商查采购订单", nameEn: "Purchase Orders by Vendor", module: "MM", usage: "列某供应商的全部 PO 与未清数量、金额。", confusion: "ME2L 按供应商、ME2M 按物料，别记反。" },
  { code: "ME2M", nameZh: "按物料查采购订单", nameEn: "Purchase Orders by Material", module: "MM", usage: "列某物料的全部 PO，看在途与未清量。" },
  { code: "ME11", nameZh: "创建采购信息记录", nameEn: "Create Purchasing Info Record", module: "MM", usage: "维护供应商-物料的价格、交期等采购主数据。", confusion: "ME12 改、ME13 看；信息记录存价格条件，不是定价过程本身。" },
  { code: "ME31K", nameZh: "创建合同", nameEn: "Create Contract", module: "MM", usage: "建数量/金额合同，后续 PO 参照合同下达。", confusion: "ME31K 合同、ME31L 计划协议，尾字母 K/L 别混。" },
  { code: "ME31L", nameZh: "创建计划协议", nameEn: "Create Scheduling Agreement", module: "MM", usage: "建计划协议，用计划行滚动下达交货需求。" },
  { code: "ME41", nameZh: "创建询价单", nameEn: "Create Request for Quotation", module: "MM", usage: "向供应商发 RFQ，收集报价。" },
  { code: "ME47", nameZh: "维护报价", nameEn: "Maintain Quotation", module: "MM", usage: "录入供应商对 RFQ 的报价价格与条件。", confusion: "ME41 发询价、ME47 录报价、ME49 比价，三步分开。" },
  { code: "ME49", nameZh: "价格比较", nameEn: "Price Comparison", module: "MM", usage: "横向比较各供应商报价，选定中标价。" },
  { code: "MIGO", nameZh: "货物移动", nameEn: "Goods Movement", module: "MM", usage: "收货、发货、转储、退货的统一入口，按移动类型区分。", confusion: "采购收货选「收货+采购订单」；旧码 MB01/MB1A 已被 MIGO 取代。" },
  { code: "MB51", nameZh: "物料凭证清单", nameEn: "Material Document List", module: "MM", usage: "按物料/工厂/移动类型查全部出入库凭证流水。" },
  { code: "MMBE", nameZh: "库存总览", nameEn: "Stock Overview", module: "MM", usage: "看某物料在各工厂、库存地点的库存分层。", confusion: "MMBE 看单物料分层，MB52 是批量库存清单。" },
  { code: "MB52", nameZh: "仓库库存清单", nameEn: "List of Warehouse Stocks", module: "MM", usage: "批量导出库存数量与金额，做盘点与对账。" },
  { code: "MM01", nameZh: "创建物料主数据", nameEn: "Create Material", module: "MM", usage: "新建物料，按视图维护采购、库存、会计等数据。", confusion: "MM02 改、MM03 看；扩工厂视图也走 MM01。" },
  { code: "MM03", nameZh: "显示物料主数据", nameEn: "Display Material", module: "MM", usage: "只读查看物料各视图字段，排查主数据问题先开它。" },
  { code: "MIRO", nameZh: "发票校验", nameEn: "Enter Incoming Invoice", module: "MM", usage: "录入供应商发票，与 PO、收货做三单匹配后过账。", confusion: "MIR4 看已过账发票，MRBR 处理被冻结的发票。" },
  { code: "MRBR", nameZh: "释放冻结发票", nameEn: "Release Blocked Invoices", module: "MM", usage: "处理价格/数量差异导致冻结的发票，决定是否放行付款。" },
  { code: "MI01", nameZh: "创建盘点凭证", nameEn: "Create Physical Inventory Document", module: "MM", usage: "生成盘点单，冻结账面库存等待实盘。", confusion: "MI01 建单、MI04 录实盘数、MI07 过账差异。" },
  { code: "MI04", nameZh: "录入盘点计数", nameEn: "Enter Inventory Count", module: "MM", usage: "把实盘数量录回盘点凭证。" },
  { code: "MI07", nameZh: "过账盘点差异", nameEn: "Post Inventory Difference", module: "MM", usage: "确认盘盈盘亏并生成物料凭证与会计凭证。" },
  { code: "ME80FN", nameZh: "采购分析报表", nameEn: "Purchasing Value Analysis", module: "MM", usage: "按供应商/物料组分析采购金额与订单量。" },

  // ---------- WM 仓储（含 EWM 常用入口） ----------
  { code: "LT01", nameZh: "创建转储单", nameEn: "Create Transfer Order", module: "WM", usage: "手工建 TO，把物料从源仓位搬到目标仓位。", confusion: "LT03 参照交货单建 TO，LT04 参照转储申请建 TO。" },
  { code: "LT03", nameZh: "按交货单创建转储单", nameEn: "Create TO for Delivery Note", module: "WM", usage: "出库拣货：参照外向交货单生成拣货 TO。" },
  { code: "LT04", nameZh: "按转储申请创建转储单", nameEn: "Create TO from Transfer Requirement", module: "WM", usage: "把 TR 转成可执行的 TO，上架常用。" },
  { code: "LT06", nameZh: "按物料凭证创建转储单", nameEn: "Create TO for Material Document", module: "WM", usage: "收货过账后，参照物料凭证生成上架 TO。" },
  { code: "LT12", nameZh: "确认转储单", nameEn: "Confirm Transfer Order", module: "WM", usage: "确认 TO 执行完毕，库存才真正落到目标仓位。", confusion: "LT11 确认单个 TO 行项目，LT12 确认整单。" },
  { code: "LT15", nameZh: "取消转储单", nameEn: "Cancel Transfer Order", module: "WM", usage: "作废建错的 TO（须未确认）。" },
  { code: "LT21", nameZh: "显示转储单", nameEn: "Display Transfer Order", module: "WM", usage: "只读查看 TO 明细与确认状态。" },
  { code: "LT22", nameZh: "按存储类型查转储单", nameEn: "Transfer Orders for Storage Type", module: "WM", usage: "列某存储类型下全部 TO，排查未确认单。" },
  { code: "LT24", nameZh: "按物料查转储单", nameEn: "Transfer Orders for Material", module: "WM", usage: "查某物料的全部 TO 流水，追库存去向。" },
  { code: "LS01N", nameZh: "创建仓位", nameEn: "Create Storage Bin", module: "WM", usage: "新建仓位主数据，定义容量与仓位类型。", confusion: "LS02N 改、LS03N 看。" },
  { code: "LS03N", nameZh: "显示仓位", nameEn: "Display Storage Bin", module: "WM", usage: "看仓位当前库存与占用情况。" },
  { code: "LX01", nameZh: "空仓位清单", nameEn: "List of Empty Storage Bins", module: "WM", usage: "找可用空仓位，优化上架策略。" },
  { code: "LX02", nameZh: "仓位库存清单", nameEn: "Stock List per Storage Bin", module: "WM", usage: "按仓位列库存，仓内对账与盘点准备。" },
  { code: "LX03", nameZh: "仓位状态报表", nameEn: "Bin Status Report", module: "WM", usage: "看仓位占用率与库存分布，找异常仓位。" },
  { code: "LL01", nameZh: "仓库活动监控", nameEn: "Warehouse Activity Monitor", module: "WM", usage: "监控未清 TR/TO 与临界库存，仓管日常巡检入口。" },
  { code: "LB11", nameZh: "转储申请清单", nameEn: "List of Transfer Requirements", module: "WM", usage: "查未处理 TR，确认上架需求有没有漏。" },
  { code: "/SCWM/MON", nameZh: "EWM 仓库监控", nameEn: "Warehouse Management Monitor", module: "WM", usage: "EWM 总控台：库存、任务、交货、异常一处看全。", confusion: "EWM 码都带 /SCWM/ 前缀，与经典 WM 的 LT/LS 系不是一套。" },
  { code: "/SCWM/PRDI", nameZh: "EWM 内向交货", nameEn: "Inbound Delivery (EWM)", module: "WM", usage: "维护 EWM 内向交货单，收货与上架的起点。" },
  { code: "/SCWM/PRDO", nameZh: "EWM 外向交货订单", nameEn: "Outbound Delivery Order (EWM)", module: "WM", usage: "维护 EWM 外向交货订单，拣货与发货的起点。", confusion: "PRDI 是入、PRDO 是出，尾字母 I/O 分方向。" },
  { code: "/SCWM/RFUI", nameZh: "EWM RF 终端", nameEn: "RF Framework (EWM)", module: "WM", usage: "手持终端作业入口：收货、上架、拣货扫码执行。" },

  // ---------- QM 质量 ----------
  { code: "QA01", nameZh: "创建检验批", nameEn: "Create Inspection Lot", module: "QM", usage: "手工建检验批（自动建批多由收货触发）。", confusion: "QA02 改、QA03 看。" },
  { code: "QA03", nameZh: "显示检验批", nameEn: "Display Inspection Lot", module: "QM", usage: "看检验批状态、样本与检验计划分配。" },
  { code: "QA11", nameZh: "使用决策", nameEn: "Record Usage Decision", module: "QM", usage: "对检验批做合格/不合格判定，库存随之放行或冻结。", confusion: "QA11 单批判定；结果录入在 QE51N，顺序别反。" },
  { code: "QA32", nameZh: "检验批工作清单", nameEn: "Inspection Lot Worklist", module: "QM", usage: "质检员日常清单：待检、待判定批次一处处理。" },
  { code: "QE51N", nameZh: "结果记录", nameEn: "Results Recording Worklist", module: "QM", usage: "按检验特性录入实测值与缺陷。", confusion: "QE01 是单批结果录入，QE51N 是工作清单式批量处理。" },
  { code: "QE01", nameZh: "记录检验结果", nameEn: "Record Inspection Results", module: "QM", usage: "对单个检验批录入特性结果。" },
  { code: "QM01", nameZh: "创建质量通知单", nameEn: "Create Quality Notification", module: "QM", usage: "登记来料/生产/客户投诉等质量问题并跟踪处理。", confusion: "QM02 改、QM03 看；通知单管问题闭环，检验批管批次判定。" },
  { code: "QM02", nameZh: "修改质量通知单", nameEn: "Change Quality Notification", module: "QM", usage: "更新通知单的任务、原因与处理状态。" },
  { code: "QM03", nameZh: "显示质量通知单", nameEn: "Display Quality Notification", module: "QM", usage: "只读查看通知单与处理历史。" },
  { code: "QP01", nameZh: "创建检验计划", nameEn: "Create Inspection Plan", module: "QM", usage: "定义物料的检验工序与特性，检验批按它生成。", confusion: "QP02 改、QP03 看；主检验特性在 QS21 维护。" },
  { code: "QP03", nameZh: "显示检验计划", nameEn: "Display Inspection Plan", module: "QM", usage: "查看检验计划的工序与特性配置。" },
  { code: "QS21", nameZh: "创建主检验特性", nameEn: "Create Master Inspection Characteristic", module: "QM", usage: "维护可复用的检验特性（如尺寸、含量）及其规格。" },
  { code: "QS23", nameZh: "显示主检验特性", nameEn: "Display Master Inspection Characteristic", module: "QM", usage: "查看特性的规格限与控制指标。" },
  { code: "QS41", nameZh: "维护目录", nameEn: "Edit Catalog", module: "QM", usage: "维护缺陷代码、决策代码等目录与代码组。" },
  { code: "QI01", nameZh: "创建质量信息记录", nameEn: "Create Quality Info Record (Procurement)", module: "QM", usage: "控制某供应商-物料是否需要检验、是否冻结采购。" },
  { code: "QA07", nameZh: "检验批期限监控", nameEn: "Deadline Monitoring of Inspection Lots", module: "QM", usage: "批量监控超期未检/未判定批次，催办用。" },
  { code: "QGA2", nameZh: "检验批结果汇总", nameEn: "Summarized Results for Inspection Lots", module: "QM", usage: "汇总多批次检验结果，看合格率趋势。" },
  { code: "MCXA", nameZh: "QM 信息系统分析", nameEn: "QMIS: Inspection Lot Analysis", module: "QM", usage: "按物料/供应商分析检验批数量与判定分布。" },
  { code: "QA51", nameZh: "使用决策工作清单", nameEn: "Usage Decision Worklist", module: "QM", usage: "批量处理待判定检验批。" },
  { code: "QF11", nameZh: "缺陷记录清单", nameEn: "Defects Recording List", module: "QM", usage: "查看与汇总已记录的缺陷条目。" },

  // ---------- SD 销售 ----------
  { code: "VA01", nameZh: "创建销售订单", nameEn: "Create Sales Order", module: "SD", usage: "建 SO，是 O2C 链的起点，含定价与可用性检查。", confusion: "VA02 改、VA03 看。" },
  { code: "VA02", nameZh: "修改销售订单", nameEn: "Change Sales Order", module: "SD", usage: "改 SO 数量、交期、价格或做拒绝原因。" },
  { code: "VA03", nameZh: "显示销售订单", nameEn: "Display Sales Order", module: "SD", usage: "只读查看 SO 及单据流（交货、开票进度）。" },
  { code: "VA05", nameZh: "销售订单清单", nameEn: "List of Sales Orders", module: "SD", usage: "按客户/物料批量查 SO 与未清量。" },
  { code: "VA21", nameZh: "创建报价单", nameEn: "Create Quotation", module: "SD", usage: "给客户出销售报价，后续转 SO。" },
  { code: "VA41", nameZh: "创建销售合同", nameEn: "Create Sales Contract", module: "SD", usage: "建数量/金额销售合同，SO 参照下达。" },
  { code: "VL01N", nameZh: "创建外向交货单", nameEn: "Create Outbound Delivery", module: "SD", usage: "参照 SO 生成交货单，进入拣货发货环节。", confusion: "VL02N 改（拣货/过账发货）、VL03N 看。" },
  { code: "VL02N", nameZh: "修改外向交货单", nameEn: "Change Outbound Delivery", module: "SD", usage: "确认拣货数量并过账发货，库存与成本同步扣减。" },
  { code: "VL03N", nameZh: "显示外向交货单", nameEn: "Display Outbound Delivery", module: "SD", usage: "只读查看交货单状态与单据流。" },
  { code: "VL10A", nameZh: "交货到期清单", nameEn: "Delivery Due List", module: "SD", usage: "批量筛选到期 SO 并生成交货单。" },
  { code: "VF01", nameZh: "创建开票凭证", nameEn: "Create Billing Document", module: "SD", usage: "参照交货单开票，生成应收与收入凭证。", confusion: "VF02 改、VF03 看、VF11 取消开票。" },
  { code: "VF03", nameZh: "显示开票凭证", nameEn: "Display Billing Document", module: "SD", usage: "只读查看发票金额、税额与会计凭证。" },
  { code: "VF11", nameZh: "取消开票凭证", nameEn: "Cancel Billing Document", module: "SD", usage: "冲销开错的发票，生成取消凭证。" },
  { code: "VF04", nameZh: "开票到期清单", nameEn: "Billing Due List", module: "SD", usage: "批量筛选待开票交货单并集中开票。" },
  { code: "VFX3", nameZh: "会计冻结的开票清单", nameEn: "Billing Documents Blocked for Accounting", module: "SD", usage: "排查开票已生成但未过账到 FI 的凭证。" },
  { code: "VK11", nameZh: "创建条件记录", nameEn: "Create Condition Records", module: "SD", usage: "维护销售价格、折扣、运费等定价条件。", confusion: "VK12 改、VK13 看；条件记录存价格，定价过程决定怎么算。" },
  { code: "VK13", nameZh: "显示条件记录", nameEn: "Display Condition Records", module: "SD", usage: "查看某条件类型的价格与有效期。" },
  { code: "VKM1", nameZh: "信用冻结单据清单", nameEn: "Blocked SD Documents (Credit)", module: "SD", usage: "查看因超信用额度被冻结的 SO 并决定放行。" },
  { code: "VT01N", nameZh: "创建装运单", nameEn: "Create Shipment", module: "SD", usage: "把多个交货单组合成一次运输并跟踪状态。" },
  { code: "BP", nameZh: "业务伙伴", nameEn: "Business Partner", module: "SD", usage: "S/4HANA 维护客户/供应商主数据的统一入口。", confusion: "ECC 的 XD01（客户）、XK01（供应商）在 S/4 已并入 BP。" },
] as const;

/**
 * 归一化：全角转半角、小写并去掉空白/斜杠/连字符/下划线，
 * 让「scwm mon」「/SCWM/MON」「ME-21N」「ＭＥ２１Ｎ」都能命中。
 */
function normalize(value: string): string {
  return value
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/　/g, " ")
    .toLowerCase()
    .replace(/[\s/_-]+/g, "");
}

/** 清洗 localStorage 收藏：非数组回落空，去重并丢弃已不存在的事务码。 */
export function parseTcodeFavorites(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const known = new Set(TCODES.map((e) => e.code));
  return [...new Set(raw.filter((v): v is string => typeof v === "string" && known.has(v)))];
}

/**
 * 即搜即得：多关键词 AND；匹配事务码、中英文名、用途与易混提示。
 * 排序：事务码精确 > 前缀 > 包含 > 名称 > 用途；空查询返回该模块全部。
 */
export function searchTcodes(
  query: string,
  module: TcodeModule | "ALL" = "ALL",
  entries: readonly TcodeEntry[] = TCODES,
): TcodeEntry[] {
  const pool = module === "ALL" ? entries : entries.filter((e) => e.module === module);
  if (!query.trim()) return [...pool];
  const terms = query.trim().split(/\s+/).filter(Boolean).map(normalize).filter(Boolean);
  // 纯标点查询（如只打了「/」）没有可搜词，不冒充「全部命中」。
  if (terms.length === 0) return [];

  const scored: { entry: TcodeEntry; score: number; index: number }[] = [];
  pool.forEach((entry, index) => {
    const code = normalize(entry.code);
    const nameZh = normalize(entry.nameZh);
    const nameEn = normalize(entry.nameEn);
    const usage = normalize(entry.usage);
    const confusion = normalize(entry.confusion ?? "");
    let score = 0;
    for (const term of terms) {
      if (code === term) score += 100;
      else if (code.startsWith(term)) score += 60;
      else if (code.includes(term)) score += 40;
      else if (nameZh.includes(term) || nameEn.includes(term)) score += 20;
      else if (usage.includes(term) || confusion.includes(term)) score += 5;
      else return;
    }
    scored.push({ entry, score, index });
  });
  return scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.entry);
}
