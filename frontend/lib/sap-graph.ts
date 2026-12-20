/**
 * SAP 后勤知识图谱 · SAP 小镇：站内概念页数据源。
 *
 * 数据来源：图谱主文件 SAP_Logistics_3D.html 的 CATS / NODES / EDGES
 * （2026-12-19 提取，55 节点 / 107 条边 / 11 个域，与图谱页同源）。
 * 图谱页更新节点或边时，必须同步本文件，否则概念页、⌘K 索引与
 * sitemap 会与图谱不一致；tests/sap-graph.test.ts 锁住计数与引用完整性。
 *
 * 内容分级：概念页文案复用图谱节点 desc / tip，尚未逐条审阅，
 * 统一标「工作稿」；逐条核对 T-Code、表名与业务口径后再改「已审阅」。
 */

export type SapGraphDomainId =

  | "org"
  | "master"
  | "p2p"
  | "inv"
  | "iv"
  | "config"
  | "cross"
  | "sd"
  | "qm"
  | "wm"
  | "report";


export interface SapGraphDomain {
  id: SapGraphDomainId;
  label: string;
}

export interface SapGraphNode {
  id: string;
  label: string;
  en: string;
  domain: SapGraphDomainId;
  tcodes: readonly string[];
  tables: readonly string[];
  /** 图谱层级：1 核心 / 2 常用 / 3 进阶（沿用图谱 level 字段）。 */
  level: 1 | 2 | 3;
  description: string;
  tip: string;
  reviewStatus: "已审阅" | "工作稿";
}

/** 有向边：[起点节点 id, 终点节点 id]，方向沿用图谱 EDGES。 */
export type SapGraphEdge = readonly [string, string];

export const SAP_GRAPH_HREF = "/demos/sap-logistics/";
export const SAP_GRAPH_NODE_COUNT = 55;
export const SAP_GRAPH_EDGE_COUNT = 107;

export const SAP_GRAPH_DOMAINS: readonly SapGraphDomain[] = [
  { id: "org", label: "组织架构" },
  { id: "master", label: "主数据" },
  { id: "p2p", label: "采购 P2P" },
  { id: "inv", label: "库存管理" },
  { id: "iv", label: "发票与定价" },
  { id: "config", label: "配置与评估" },
  { id: "cross", label: "跨模块集成" },
  { id: "sd", label: "销售 SD / O2C" },
  { id: "qm", label: "质量 QM" },
  { id: "wm", label: "仓储 WM/EWM" },
  { id: "report", label: "报表分析" },
];

export const SAP_GRAPH_NODES: readonly SapGraphNode[] = [
  { id: "company", label: "公司代码", en: "Company Code", domain: "org", tcodes: ["OX02"], tables: ["T001"], level: 1, description: "财务核算的最小组织单元。MM 的评估范围、自动记账最终都落到公司代码层级。", tip: "先问评估是工厂级还是公司代码级，这决定库存价值怎么算。", reviewStatus: "工作稿" },
  { id: "plant", label: "工厂", en: "Plant", domain: "org", tcodes: ["OX10"], tables: ["T001W"], level: 1, description: "MM 的核心组织单元：采购、库存、MRP、评估大多以工厂为粒度。", tip: "一个工厂必须归属一个公司代码，可以有多个库存地点。", reviewStatus: "工作稿" },
  { id: "sloc", label: "库存地点", en: "Storage Location", domain: "org", tcodes: ["OX09"], tables: ["T001L"], level: 1, description: "工厂内实物存放位置，库存数量按库存地点管理，价值仍在工厂层。", tip: "区分 IM 库存地点与 EWM 仓储的边界，是近年面试高频题。", reviewStatus: "工作稿" },
  { id: "porg", label: "采购组织", en: "Purchasing Org", domain: "org", tcodes: ["OX08"], tables: ["T024E"], level: 1, description: "负责对外采购谈判与合同的组织，可跨工厂（跨公司代码需谨慎）。", tip: "集中采购 vs 分散采购，决定采购组织怎么设计。", reviewStatus: "工作稿" },
  { id: "pgrp", label: "采购组", en: "Purchasing Group", domain: "org", tcodes: ["OME4"], tables: ["T024"], level: 1, description: "采购员/采购小组的分组，出现在 PR/PO 上，用于权限与报表统计。", tip: "采购组不是权限对象本身，别和角色权限混为一谈。", reviewStatus: "工作稿" },
  { id: "material", label: "物料主数据", en: "Material Master", domain: "master", tcodes: ["MM01", "MM02", "MM03"], tables: ["MARA", "MARC", "MBEW"], level: 2, description: "MM 的地基。基本、采购、MRP、会计、库存等视图分别被不同模块使用；物料类型与评估类决定能不能记价值、怎么记账。", tip: "排障先查视图有没有维护全：缺会计视图收货就会报错。", reviewStatus: "工作稿" },
  { id: "vendor", label: "供应商主数据", en: "Business Partner / Vendor", domain: "master", tcodes: ["BP", "XK01", "MK01"], tables: ["BUT000", "LFA1", "LFM1", "LFB1"], level: 2, description: "S/4HANA 用 BP 统一管理供应商：一般数据、采购组织数据、公司代码数据三层。付款条件、对账科目在这里定。", tip: "ECC 的 XK01 在 S/4 里被 BP 取代，但概念仍是三层结构。", reviewStatus: "工作稿" },
  { id: "inforec", label: "采购信息记录", en: "Purchasing Info Record", domain: "master", tcodes: ["ME11", "ME12"], tables: ["EINA", "EINE"], level: 2, description: "物料+供应商的价格记忆：带出 PO 价格、税码、计划交货时间、最小起订量。", tip: "PO 价格带不出来，先查信息记录是否有效、条件是否过期。", reviewStatus: "工作稿" },
  { id: "sourcelist", label: "货源清单", en: "Source List", domain: "master", tcodes: ["ME01"], tables: ["EORD"], level: 1, description: "规定某物料在某工厂只能/优先向谁采购，可锁定供应商、设有效期。", tip: "开了货源清单要求，MRP 自动建 PR 时会校验货源。", reviewStatus: "工作稿" },
  { id: "quota", label: "配额安排", en: "Quota Arrangement", domain: "master", tcodes: ["MEQ1"], tables: ["EQUP", "EQUK"], level: 2, description: "同一物料多供应商按比例分配需求，如 A 60% / B 40%，系统自动拆分。", tip: "寻源不只比价，还要控比例：配额比例主要决定 MRP 寻源分配，手工建单时作参考/校验。", reviewStatus: "工作稿" },
  { id: "pr", label: "采购申请 PR", en: "Purchase Requisition", domain: "p2p", tcodes: ["ME51N", "ME52N", "ME54N"], tables: ["EBAN"], level: 1, description: "内部需求的起点：谁要、要什么、要多少、何时要。可由 MRP 自动生成，也可手工创建，在配置了释放策略时，审批释放后才能转 PO。", tip: "PR 审批用释放策略（Release Strategy），和 PO 共用一套逻辑。", reviewStatus: "工作稿" },
  { id: "rfq", label: "询价 / 报价", en: "RFQ / Quotation", domain: "p2p", tcodes: ["ME41", "ME47", "ME49"], tables: ["EKPO"], level: 2, description: "向多家供应商询价、录入报价、比价（ME49），选定后报价可更新信息记录并转 PO。", tip: "比价不只是最低价：交期、付款条件、历史绩效都要看。", reviewStatus: "工作稿" },
  { id: "po", label: "采购订单 PO", en: "Purchase Order", domain: "p2p", tcodes: ["ME21N", "ME22N", "ME23N"], tables: ["EKKO", "EKPO"], level: 1, description: "P2P 的核心单据：对供应商的正式承诺。科目分配类别决定收货时费用/库存怎么记；订单类型与项目类别决定后续流程。", tip: "ME21N 带出价格失败的经验排查顺序：信息记录 → 框架协议 → 上一张 PO（非系统固定顺序，实际按定价程序与货源确定）。", reviewStatus: "工作稿" },
  { id: "agreement", label: "框架协议", en: "Outline Agreement", domain: "p2p", tcodes: ["ME31K", "ME31L"], tables: ["EKKO"], level: 2, description: "合同（MK）与计划协议（LP）：长期价格与数量约定，PO/交货计划引用它执行。", tip: "合同超量、过期是上线后最常见的 PO 报错之一。", reviewStatus: "工作稿" },
  { id: "release", label: "审批释放策略", en: "Release Strategy", domain: "p2p", tcodes: ["ME54N", "ME28", "CL24N"], tables: ["T16FC"], level: 3, description: "按金额、采购组、物料组等特征值分级审批。分类系统（CT04/CL02）+ 特征值匹配是配置难点。", tip: "审批不触发，先查分类是否分配、特征值是否和单据完全一致。", reviewStatus: "工作稿" },
  { id: "gr", label: "收货 GR", en: "Goods Receipt", domain: "inv", tcodes: ["MIGO", "MB01"], tables: ["MATDOC", "MKPF", "MSEG"], level: 1, description: "移动类型 101：货到入库，库存增加，同时生成物料凭证与会计凭证（库存科目借记、GR/IR 贷记）。", tip: "收货进质检/冻结/非限制，取决于 QM 与订单设置。", reviewStatus: "工作稿" },
  { id: "gi", label: "发货 / 领料", en: "Goods Issue", domain: "inv", tcodes: ["MIGO", "MB1A"], tables: ["MATDOC", "MSEG"], level: 1, description: "201 成本中心领料、261 生产订单领料、601 交货发货。库存减少并记入消耗/成本。", tip: "261 倒冲（Backflush）是 MM–PP 集成的关键动作。", reviewStatus: "工作稿" },
  { id: "transfer", label: "转储", en: "Transfer Posting", domain: "inv", tcodes: ["MIGO", "MB1B"], tables: ["MATDOC", "MSEG"], level: 1, description: "311 地点间转储、301 工厂间转储、309 物料转物料、状态转储（321 质检转非限制等）。", tip: "跨公司代码转储会产生会计凭证，STO 流程更完整。", reviewStatus: "工作稿" },
  { id: "reservation", label: "预留", en: "Reservation", domain: "inv", tcodes: ["MB21", "MB23"], tables: ["RESB", "RKPF"], level: 2, description: "为未来的领料先锁定库存：生产订单、成本中心、维护订单都可建预留，可用库存是否减少取决于 ATP 可用性检查范围（检查组/范围）。", tip: "可用库存对不上，先查未清预留 MB25。", reviewStatus: "工作稿" },
  { id: "pi", label: "库存盘点", en: "Physical Inventory", domain: "inv", tcodes: ["MI01", "MI04", "MI07"], tables: ["IKPF", "ISEG"], level: 2, description: "建盘点凭证 → 录入实盘数 → 过账差异（701/702）。盘点期间可冻结过账。", tip: "差异过账直接影响财务，权限与审批要单独管控。", reviewStatus: "工作稿" },
  { id: "batch", label: "批次管理", en: "Batch Management", domain: "inv", tcodes: ["MSC1N", "MB56"], tables: ["MCHA", "MCHB"], level: 2, description: "按批次追踪库存与特性（生产日期、效期），支持批次追溯与召回。", tip: "批次主数据层级（物料级/工厂级）一旦定下很难改。", reviewStatus: "工作稿" },
  { id: "special", label: "特殊库存", en: "Special Stock", domain: "inv", tcodes: ["MIGO", "ME2O"], tables: ["MSLB", "MSKU"], level: 3, description: "寄售（K）、委外加工（O）、客户寄售（W）等：货在你处、所有权可能不在你处，记账逻辑完全不同。", tip: "委外：发料 541、收货 101、消耗结算，一套组合拳。", reviewStatus: "工作稿" },
  { id: "miro", label: "发票校验 MIRO", en: "Invoice Verification", domain: "iv", tcodes: ["MIRO", "MR8M"], tables: ["RBKP", "RSEG"], level: 2, description: "三单匹配的终点：PO、收货、发票核对，差异在容差内自动过账，超容差冻结待处理。生成应付账款。", tip: "冻结发票查 MRBR；量差/价差要分开裁决，别一律让财务调。", reviewStatus: "工作稿" },
  { id: "pricing", label: "定价程序", en: "Pricing Procedure", domain: "iv", tcodes: ["M/08", "MEK1"], tables: ["PRCD_ELEMENTS", "KONH", "KONP"], level: 3, description: "条件类型（PB00 毛价、折扣、运费 FRA1 等）按步骤计算净价，决定 PO 价格构成与记账去向。", tip: "运费计入库存还是费用，由定价程序的科目键/应计键 + OBYC（如 FR1）决定。", reviewStatus: "工作稿" },
  { id: "movement", label: "移动类型", en: "Movement Type", domain: "config", tcodes: ["OMJJ", "MIGO"], tables: ["T156"], level: 2, description: "三位数字定义每一次库存移动的方向、价值更新与科目修饰符。101/201/261/311/701 是必背的一组。", tip: "复制标准移动类型改，而不是直接改标准——升级会被覆盖。", reviewStatus: "工作稿" },
  { id: "valuation", label: "评估与自动记账 OBYC", en: "Valuation & Account Determination", domain: "config", tcodes: ["OMWM", "OBYC", "OMSK"], tables: ["MBEW", "T030"], level: 3, description: "评估类 → 价值修改码 → OBYC 事务码（BSX/WRX/DIF 等）→ 总账科目。MM–FI 集成的核心配置，也是顾问与操作员的分界线。", tip: "收货会计分录对不上，90% 在 OBYC 或评估类上找原因。", reviewStatus: "工作稿" },
  { id: "mrp", label: "MRP 物料需求计划", en: "MRP", domain: "cross", tcodes: ["MD01N", "MD01", "MD02", "MD04"], tables: ["MDKP", "MDTB"], level: 2, description: "按需求与库存算净需求，自动生成计划订单/PR。MRP 类型、批量、再订货点在物料主数据 MRP 视图维护。", tip: "MRP 跑完先看 MD04 例外信息，别直接批量转单。", reviewStatus: "工作稿" },
  { id: "mmfi", label: "MM–FI 集成", en: "MM–FI Integration", domain: "cross", tcodes: ["OBYC", "MR11"], tables: ["ACDOCA", "BKPF", "BSEG"], level: 3, description: "有价值更新的库存移动同步生成会计凭证（转储/状态转移等例外）；GR/IR 清算科目是采购暂估的核心。", tip: "月结前必查 GR/IR 未清项，这是财务最盯 MM 的地方。", reviewStatus: "工作稿" },
  { id: "mmpp", label: "MM–PP 集成", en: "MM–PP Integration", domain: "cross", tcodes: ["MD04", "CO11N"], tables: ["RESB"], level: 2, description: "BOM 展开 → MRP 需求 → 预留 → 261 领料/倒冲 → 完工入库 101。生产不断料靠这条线。", tip: "倒冲失败多半是库存地点或批次确定没配好。", reviewStatus: "工作稿" },
  { id: "mmsd", label: "MM–SD 集成 · STO", en: "MM–SD / Stock Transport Order", domain: "cross", tcodes: ["ME21N", "VL10B", "VL31N", "MB5T"], tables: ["EKPO"], level: 3, description: "公司内/跨公司调拨用 STO + SD 交货单完成，带批次、序列号与在途库存管理。", tip: "普通 301 转储没有在途管理，正式项目优先用 STO。", reviewStatus: "工作稿" },
  { id: "mmqm", label: "MM–QM 集成", en: "MM–QM Integration", domain: "cross", tcodes: ["QA32", "QE51N", "QA11"], tables: ["QALS"], level: 2, description: "物料激活质检视图且检验类型 01 生效时，收货按 QM 控制码的库存过账设置进质检库存并生成检验批，QA11 使用决策后才转可用。", tip: "货到了却不能领用，先查是不是卡在质检库存。", reviewStatus: "工作稿" },
  { id: "mmewm", label: "MM–EWM 集成", en: "MM–EWM Integration", domain: "cross", tcodes: ["/SCWM/PRDI", "VL31N"], tables: ["/SCWM/ORDIM_O"], level: 3, description: "S/4HANA 中仓库精细作业交给 EWM：MM 管库存价值与数量，EWM 管仓位、任务与上架策略。", tip: "先分清 IM 与 EWM 的库存地点边界，再谈接口。", reviewStatus: "工作稿" },
  { id: "report", label: "报表与分析", en: "Reporting & Analytics", domain: "report", tcodes: ["ME2N", "MB51", "MB52", "MMBE", "ME5A", "MB5T", "CKM3"], tables: ["EKBE", "MATDOC"], level: 1, description: "ME2N 按供应商查 PO、MB51 物料凭证清单、MB5B 收发存、ME2M 按物料查订单——排障与月结的眼睛。", tip: "查问题先 MB51 拉凭证流，再回单据本身，别凭印象判断。", reviewStatus: "工作稿" },
  { id: "customer", label: "客户主数据", en: "Customer / Business Partner", domain: "cross", tcodes: ["BP", "XD03"], tables: ["BUT000", "KNA1", "KNVV"], level: 2, description: "O2C 的外部参与者：销售订单、交货与开票的对象。MM 侧在 STO 跨公司调拨、客户寄售（特殊库存 W）时与它发生关系，收款与核销落在 FI 应收。", tip: "客户寄售库存记在客户名下：发货 631 出、结算 633 转销售，别和自有库存混查。", reviewStatus: "工作稿" },
  { id: "sdquote", label: "询价 / 报价 SD", en: "Inquiry / Quotation", domain: "sd", tcodes: ["VA11", "VA21"], tables: ["VBAK", "VBAP"], level: 1, description: "O2C 售前：VA11 记录客户询价，VA21 给出有有效期的报价，报价可参照转成销售订单，单据流全程留痕。", tip: "询价/报价都不占用库存、不记账；报价有效期过了要重新定价，别直接照抄。", reviewStatus: "工作稿" },
  { id: "so", label: "销售订单 SO", en: "Sales Order", domain: "sd", tcodes: ["VA01", "VA02", "VA03"], tables: ["VBAK", "VBAP", "VBEP"], level: 1, description: "O2C 核心单据：组织数据（销售组织/分销渠道/产品组）、定价、ATP 可用性检查与信用检查在一单完成，计划行 VBEP 给出确认数量与交期。", tip: "确认数量为 0 先查 ATP 检查范围与库存；S/4 信用管理走 FSCM（UKM），ECC 经典信用为 FD32 一套。", reviewStatus: "工作稿" },
  { id: "credit", label: "信用管理", en: "Credit Management", domain: "sd", tcodes: ["BP", "FD32"], tables: ["UKMBP_CMS", "KNKK"], level: 3, description: "下单/交货/开票时按信用额度与未清项检查客户风险，超限冻结单据待释放。S/4HANA 用 FSCM Credit Management，ECC 经典信用管理（FD32/KNKK）在 S/4 已被取代。", tip: "订单建了却建不出交货单，先查信用冻结状态，再查 ATP。", reviewStatus: "工作稿" },
  { id: "delivery", label: "外向交货", en: "Outbound Delivery", domain: "sd", tcodes: ["VL01N", "VL02N", "VL10"], tables: ["LIKP", "LIPS"], level: 1, description: "引用销售订单生成交货单，组织拣配、包装与装运；库存地点、批次在这一步定死，拣配数量确认后才能发货过账。", tip: "VL10 可按到期日批量建交货；交货单建不出常见原因：信用冻结、未确认计划行、交货冻结。", reviewStatus: "工作稿" },
  { id: "pgi", label: "发货过账 PGI", en: "Post Goods Issue · 601", domain: "sd", tcodes: ["VL02N"], tables: ["MATDOC", "MSEG", "LIPS"], level: 2, description: "移动类型 601：库存减少、销售成本结转（借主营业务成本、贷库存），SD 与 MM/FI 的交界点。冲销用 VL09。", tip: "PGI 后库存与成本已动、收入还没确认——收入要等 VF01 开票，这段时差是月结对账重点。", reviewStatus: "工作稿" },
  { id: "billing", label: "销售开票", en: "Billing", domain: "sd", tcodes: ["VF01", "VF11", "VF04"], tables: ["VBRK", "VBRP"], level: 2, description: "引用交货单开票，科目确定（VKOA）把收入、销项税与应收过到 FI；开错用 VF11 冲销，不要直接改原票。", tip: "开票凭证生成了但会计凭证没释放，查 VFX3 与科目确定配置。", reviewStatus: "工作稿" },
  { id: "ar", label: "应收与收款", en: "Accounts Receivable", domain: "sd", tcodes: ["F-28", "F-32", "FBL5N"], tables: ["BSID", "BSAD", "ACDOCA"], level: 2, description: "F-28 收款并指定未清项清账，F-32 手工清账；部分收款留余额继续挂账，账龄用 FBL5N 看。", tip: "折扣与零头在清账时处理干净，否则未清项会一直挂着影响信用额度。", reviewStatus: "工作稿" },
  { id: "qmsetup", label: "检验设置与检验类型", en: "Inspection Setup & Inspection Types", domain: "qm", tcodes: ["MM02", "MM03"], tables: ["QMAT", "MARC"], level: 2, description: "标准场景下在物料 QM 视图激活检验设置：01 采购收货、04 生产收货、08 转储、09 周期复检；QM 控制码等设置决定是否建检验批、是否库存过账进质检状态，实际行为随配置变化。", tip: "收货没生成检验批，先查工厂层检验类型是否激活、控制码与收货场景是否匹配，别先怀疑 MIGO。", reviewStatus: "工作稿" },
  { id: "qmplan", label: "检验计划 / 特性", en: "Inspection Plan & Characteristics", domain: "qm", tcodes: ["QP01", "QS21", "QS41"], tables: ["PLKO", "PLPO"], level: 2, description: "QP01 维护检验计划与工序，QS21 主检验特性定义定量/定性判定口径，QS41 维护目录；检验批按适用计划带出要检什么、怎么判。动态修改规则属进阶配置，这里只提概念。", tip: "检验批建了却没有特性，多半是计划分配、用途/状态或有效期没对上。", reviewStatus: "工作稿" },
  { id: "qmlot", label: "检验批", en: "Inspection Lot", domain: "qm", tcodes: ["QA01", "QA32"], tables: ["QALS"], level: 1, description: "检验工作的载体：标准来料场景由 01 类型收货触发，也可 QA01 手工创建；QA32 工作清单按物料、工厂、状态查待检批，QALS 记录检验批头与来源。", tip: "货到了不能领，先 MMBE 看质检库存，再 QA32 找对应检验批和状态。", reviewStatus: "工作稿" },
  { id: "qmresult", label: "结果记录", en: "Results Recording", domain: "qm", tcodes: ["QE51N"], tables: ["QALS"], level: 2, description: "QE51N 按检验批的工序与特性录入实测值或定性结果、缺陷与估价；结果完整且估价后，使用决策才有依据。录结果本身不改变库存状态。", tip: "卡在使用决策前，先查必填特性是否漏录、结果是否已估价，而不是绕过 QM 直接转库存。", reviewStatus: "工作稿" },
  { id: "qmud", label: "使用决策与库存处置", en: "Usage Decision & Stock Posting", domain: "qm", tcodes: ["QA11"], tables: ["QAVE", "QALS"], level: 2, description: "QA11 对整批或部分数量作使用决策并库存过账：321 质检转非限制、350 转冻结；551 报废、122 采购退供应商须按各自业务前提与审批处理。批次管理时处置要落到具体批次。", tip: "321/350 是库存状态转移，不新增库存价值；报废和退供应商则会影响库存与财务，不能混为一谈。", reviewStatus: "工作稿" },
  { id: "qmnotif", label: "质量通知单", en: "Quality Notification", domain: "qm", tcodes: ["QM01", "QM02", "QM03"], tables: ["QMEL"], level: 2, description: "QM01 记录来料不良、内部问题或客户投诉，串起物料、批次、供应商、缺陷、任务与纠正措施；它管问题闭环，不替代检验批的使用决策和库存处置。", tip: "不良批处置完不等于问题关了：原因、责任与纠正措施要在通知单里留痕。", reviewStatus: "工作稿" },
  { id: "wmbound", label: "IM 与 WM/EWM 边界", en: "IM vs WM/EWM Boundary", domain: "wm", tcodes: ["/SCWM/MON", "LS24"], tables: ["T300", "T001L"], level: 3, description: "先分边界再谈作业：IM（库存管理）管库存地点层的数量与价值、移动类型与财务过账；经典 WM / EWM 管仓库内的仓位、任务与上架拣配。经典 WM 的仓库号分配给工厂+库存地点；EWM 仓库号与库存地点做映射，S/4HANA 的 Stock Room Management 是经典 WM 的延续，与 EWM 不是一回事。仓库任务确认不等于财务过账，101/311/601 等移动类型仍回 IM 层落账。", tip: "面试先答清：IM 看总量和钱，WM/EWM 看货在哪个仓位、谁去搬。两边对不上先查未确认任务与接口队列。", reviewStatus: "工作稿" },
  { id: "wmstruct", label: "仓库结构与仓位", en: "Warehouse Structure & Bins", domain: "wm", tcodes: ["LS01N", "LS02N", "LS03N", "LX03"], tables: ["T300", "T301", "LAGP"], level: 2, description: "经典 WM 结构：仓库号 → 存储类型（如高架、地面、收货暂存区）→ 存储区 → 仓位（Bin），LS01N 建仓位、LX03 查空仓位，LAGP 存仓位主数据。EWM 同理有仓库号/存储类型/存储区/仓位，仓位表为 /SCWM/LAGP，另有工作中心、暂存区等作业区概念。物料的仓储视图（MLGN/MLGT）决定它进哪个存储类型。", tip: "货找不到先分清是 IM 库存地点不对，还是仓位层放错/未确认，别只查 MMBE 总量。", reviewStatus: "工作稿" },
  { id: "wminbound", label: "内向交货与收货暂存", en: "Inbound Delivery & GR Staging", domain: "wm", tcodes: ["VL31N", "/SCWM/PRDI"], tables: ["LIKP", "LIPS"], level: 2, description: "仓储收货以交货为载体：采购订单或 ASN 生成内向交货（VL31N），EWM 侧对应 /SCWM/PRDI 内向交货。货先落收货暂存区，核对数量、批次与质检状态后再上架；IM 层 101 收货的时点取决于配置（先过账还是上架确认后过账），两边时序不一致是常见对账差异来源。", tip: "IM 已收货、仓位上没货，多半卡在暂存区或上架任务未确认，先查任务再查凭证。", reviewStatus: "工作稿" },
  { id: "wmputaway", label: "上架策略", en: "Putaway Strategy", domain: "wm", tcodes: ["LT01", "LT12"], tables: ["LTAK", "LTAP", "LQUA"], level: 2, description: "上架决定货放进哪个仓位：固定仓位、空仓位搜索、按容量/重量、邻近拣配区等策略在存储类型层配置，物料仓储视图带出上架存储类型。经典 WM 由转储单执行、LT12 确认；EWM 由仓库任务执行，确认后仓位库存（LQUA / EWM 库存）才更新。质检未放行的货通常先去质检区或带质检状态上架。", tip: "上架总进错区，先查物料仓储视图与存储类型搜索顺序，而不是手工改每一张任务。", reviewStatus: "工作稿" },
  { id: "wmhu", label: "处理单元 HU", en: "Handling Unit", domain: "wm", tcodes: ["HU02", "HUMO"], tables: ["VEKP", "VEPO"], level: 2, description: "HU 是托盘、箱、周转箱的系统身份：一个 HU 号打包一批物料（可嵌套），收货、上架、拣配、交货包装都可按 HU 整体搬运与扫描，HUMO 查 HU。EWM 中 HU 与仓位绑定更紧，任务可直接以 HU 为对象。HU 管实物包装层级，不改变 IM 库存数量与价值。", tip: "扫码对不上先分清扫的是物料、批次还是 HU 号，三者不是同一个对象。", reviewStatus: "工作稿" },
  { id: "wmtask", label: "转储单 TO / 仓库任务", en: "Transfer Order / Warehouse Task", domain: "wm", tcodes: ["LT01", "LT12", "LT21", "LB11"], tables: ["LTAK", "LTAP", "LTBK", "LTBP"], level: 2, description: "仓库内搬运的执行单据：经典 WM 中转储需求（LB11，LTBK/LTBP）转成转储单 TO（LT01，LTAK/LTAP），LT12 确认、LT21 查看；EWM 对应仓库任务（Warehouse Task），可在 /SCWM/MON 仓库监视器跟踪。TO/任务确认只更新仓位层库存，跨库存地点/工厂的价值与数量变化仍靠 IM 移动类型（如 311）过账。", tip: "仓位库存与 IM 总量对不齐，第一嫌疑是未确认或确认带差异的 TO/任务。", reviewStatus: "工作稿" },
  { id: "wmpick", label: "拣配与下架", en: "Picking & Stock Removal", domain: "wm", tcodes: ["VL02N", "/SCWM/PRDO", "/SCWM/RFUI"], tables: ["LIPS", "LTAP"], level: 2, description: "出库侧镜像上架：外向交货（EWM 为 /SCWM/PRDO）触发拣配，按下架策略（FIFO、效期、固定拣配仓位等）生成 TO/仓库任务，RF 枪（EWM /SCWM/RFUI）扫描确认。拣配确认只是把货搬到发货暂存区，IM 库存扣减与成本结转要等 PGI 601 发货过账。", tip: "拣配短缺先查仓位实物与批次状态，再看 IM 总量——总量够不等于拣配仓位有货。", reviewStatus: "工作稿" },
  { id: "wmcount", label: "仓库盘点与差异", en: "Warehouse Cycle Counting", domain: "wm", tcodes: ["LI01N", "LI11N", "LI20", "LI21"], tables: ["LAGP", "LQUA"], level: 2, description: "仓位层盘点：LI01N 按存储类型/仓位建盘点凭证，LI11N 录入实盘，差异先在 WM 层清理（LI20）再同步 IM 层（LI21），IM 差异最终以 701/702 过账影响财务。EWM 有自己的盘点流程与差异分析。仓位盘点管放对没有，IM 盘点（MI01）管总量对不对，两层要对齐。", tip: "盘点差异别直接改 IM 总量：先定位仓位层差异原因（未确认任务、放错仓位、HU 未拆），再走清理流程。", reviewStatus: "工作稿" },
];

export const SAP_GRAPH_EDGES: readonly SapGraphEdge[] = [
  ["company", "plant"],
  ["plant", "sloc"],
  ["plant", "porg"],
  ["porg", "pgrp"],
  ["plant", "material"],
  ["material", "vendor"],
  ["vendor", "inforec"],
  ["inforec", "sourcelist"],
  ["inforec", "quota"],
  ["material", "mrp"],
  ["mrp", "pr"],
  ["pr", "rfq"],
  ["rfq", "po"],
  ["inforec", "po"],
  ["agreement", "po"],
  ["pr", "po"],
  ["po", "release"],
  ["po", "gr"],
  ["gr", "gi"],
  ["gr", "transfer"],
  ["reservation", "gi"],
  ["material", "batch"],
  ["batch", "gr"],
  ["special", "gr"],
  ["gr", "miro"],
  ["po", "miro"],
  ["pricing", "po"],
  ["pricing", "miro"],
  ["movement", "gr"],
  ["movement", "gi"],
  ["valuation", "gr"],
  ["valuation", "miro"],
  ["valuation", "material"],
  ["mrp", "mmpp"],
  ["mmpp", "gi"],
  ["mmfi", "miro"],
  ["mmfi", "valuation"],
  ["mmsd", "transfer"],
  ["mmqm", "gr"],
  ["mmewm", "gr"],
  ["report", "po"],
  ["report", "gr"],
  ["report", "miro"],
  ["quota", "po"],
  ["sourcelist", "po"],
  ["vendor", "po"],
  ["plant", "mrp"],
  ["sloc", "transfer"],
  ["pi", "transfer"],
  ["pi", "report"],
  ["customer", "mmsd"],
  ["customer", "report"],
  ["vendor", "agreement"],
  ["material", "pi"],
  ["inforec", "pricing"],
  ["batch", "pi"],
  ["sloc", "gi"],
  ["porg", "vendor"],
  ["customer", "sdquote"],
  ["sdquote", "so"],
  ["so", "credit"],
  ["so", "delivery"],
  ["delivery", "pgi"],
  ["pgi", "billing"],
  ["billing", "ar"],
  ["material", "so"],
  ["so", "mrp"],
  ["pgi", "gi"],
  ["pgi", "valuation"],
  ["billing", "mmfi"],
  ["ar", "mmfi"],
  ["delivery", "mmewm"],
  ["batch", "delivery"],
  ["report", "so"],
  ["material", "qmsetup"],
  ["mmqm", "qmsetup"],
  ["qmsetup", "qmplan"],
  ["qmsetup", "qmlot"],
  ["qmplan", "qmlot"],
  ["gr", "qmlot"],
  ["batch", "qmlot"],
  ["qmlot", "qmresult"],
  ["qmresult", "qmud"],
  ["qmud", "transfer"],
  ["qmud", "qmnotif"],
  ["vendor", "qmnotif"],
  ["qmnotif", "report"],
  ["sloc", "wmbound"],
  ["mmewm", "wmbound"],
  ["wmbound", "wmstruct"],
  ["plant", "wmstruct"],
  ["material", "wmstruct"],
  ["gr", "wminbound"],
  ["qmlot", "wminbound"],
  ["wminbound", "wmputaway"],
  ["wmputaway", "wmstruct"],
  ["wmtask", "wmputaway"],
  ["transfer", "wmtask"],
  ["wmputaway", "wmhu"],
  ["wmhu", "delivery"],
  ["delivery", "wmpick"],
  ["wmtask", "wmpick"],
  ["wmpick", "pgi"],
  ["batch", "wmpick"],
  ["wmcount", "pi"],
  ["wmcount", "wmstruct"],
  ["report", "wmcount"],
];

const NODE_BY_ID = new Map(SAP_GRAPH_NODES.map((node) => [node.id, node]));
const DOMAIN_BY_ID = new Map(SAP_GRAPH_DOMAINS.map((domain) => [domain.id, domain]));

export function sapGraphNode(id: string): SapGraphNode | undefined {
  return NODE_BY_ID.get(id);
}

export function sapGraphDomainLabel(id: SapGraphDomainId): string {
  return DOMAIN_BY_ID.get(id)?.label ?? id;
}

export function sapGraphNodeHref(id: string): string {
  return `/ai/sap-knowledge/nodes/${encodeURIComponent(id)}`;
}

/** 指向本节点的节点（反链）：边 [x, id] 中的 x，按图谱节点顺序去重。 */
export function sapGraphIncoming(id: string): SapGraphNode[] {
  const ids = new Set(
    SAP_GRAPH_EDGES.filter(([, to]) => to === id).map(([from]) => from),
  );
  return SAP_GRAPH_NODES.filter((node) => ids.has(node.id));
}

/** 本节点指向的节点（下一步）：边 [id, x] 中的 x，按图谱节点顺序去重。 */
export function sapGraphOutgoing(id: string): SapGraphNode[] {
  const ids = new Set(
    SAP_GRAPH_EDGES.filter(([from]) => from === id).map(([, to]) => to),
  );
  return SAP_GRAPH_NODES.filter((node) => ids.has(node.id));
}

/** 局部邻居：入边与出边节点的并集（不含自身），数据来自图谱边。 */
export function sapGraphNeighbors(id: string): SapGraphNode[] {
  const ids = new Set<string>();
  for (const [from, to] of SAP_GRAPH_EDGES) {
    if (from === id) ids.add(to);
    if (to === id) ids.add(from);
  }
  ids.delete(id);
  return SAP_GRAPH_NODES.filter((node) => ids.has(node.id));
}

/**
 * SAP 知识专题条目 -> 图谱概念节点（人工对应，节点 id 必须存在，
 * 由 tests/sap-graph.test.ts 校验）。专题页据此显示相关概念与
 * 图谱邻居；概念页据此反链回专题条目。
 */
export const SAP_KNOWLEDGE_NODE_LINKS: Readonly<Record<string, readonly string[]>> = {
  "p2p-end-to-end": ["pr", "po", "gr", "miro"],
  "grir-month-end": ["miro", "mmfi", "gr"],
  "mm-im-movement-types": ["movement", "gr", "gi", "transfer"],
  "mrp-live-pr-not-deleted": ["mrp", "pr"],
  "subcontractor-direct-ship": ["special", "po", "delivery"],
  "ewm-putaway-strategy": ["wmputaway", "wminbound", "mmewm"],
  "ewm-wave-management": ["wmpick", "delivery", "wmtask"],
  "ewm-annual-inventory": ["wmcount", "pi"],
  "ewm-batch-serial-qm": ["batch", "qmlot", "qmud"],
  "wm-to-ewm-migration": ["wmbound", "wmstruct", "mmewm"],
  "qm-usage-decision-102": ["qmud", "qmlot"],
  "qm-source-inspection": ["qmlot", "vendor", "qmsetup"],
  "qm-notification-vendor-return": ["qmnotif", "vendor", "po"],
  "wm-qm-full-chain": ["mmqm", "qmlot", "wmtask", "wmputaway"],
  "ewm-qm-end-to-end": ["mmewm", "mmqm", "qmlot", "qmud"],
  "interface-fs-methodology": ["po", "gr"],
  "interface-fs-peripheral-to-sap": ["po", "gr"],
  "interface-fs-po-create": ["po", "pricing", "release"],
};

/** 专题条目对应的概念节点（顺序按映射表）。 */
export function sapKnowledgeNodes(entryId: string): SapGraphNode[] {
  return (SAP_KNOWLEDGE_NODE_LINKS[entryId] ?? [])
    .map((id) => NODE_BY_ID.get(id))
    .filter((node): node is SapGraphNode => Boolean(node));
}

/**
 * 专题条目的局部邻居：其概念节点的图谱邻居并集，
 * 排除条目自身已列的概念节点，按图谱节点顺序返回。
 */
export function sapKnowledgeNeighbors(entryId: string): SapGraphNode[] {
  const own = new Set(SAP_KNOWLEDGE_NODE_LINKS[entryId] ?? []);
  const ids = new Set<string>();
  for (const nodeId of own) {
    for (const neighbor of sapGraphNeighbors(nodeId)) {
      if (!own.has(neighbor.id)) ids.add(neighbor.id);
    }
  }
  return SAP_GRAPH_NODES.filter((node) => ids.has(node.id));
}

/** 概念节点反链到的专题条目 id（哪些专题文章讲到这个概念）。 */
export function sapNodeKnowledgeEntryIds(nodeId: string): string[] {
  return Object.entries(SAP_KNOWLEDGE_NODE_LINKS)
    .filter(([, nodeIds]) => nodeIds.includes(nodeId))
    .map(([entryId]) => entryId);
}
