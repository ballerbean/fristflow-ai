/**
 * SAP 知识专题：从 SAP Community 抓取、核实原文后整理的 MM / WM(EWM) / QM 内容。
 *
 * 新增一条：在 SAP_KNOWLEDGE 数组末尾追加一个对象即可，字段如下——
 *   id          唯一锚点 id（英文小写连字符）
 *   group       所属分组，必须是 SAP_KNOWLEDGE_GROUPS 里的 name 之一
 *   title       中文标题（自己拟，结合业务场景）
 *   author      原作者显示名（byline 未核实的标注 SAP Community 作者）
 *   date        原文日期 YYYY-MM（推算的加「约」）
 *   url         原文完整链接（必须经核实可打开）
 *   tags        中文主题标签 2-3 个
 *   scenario    业务场景：什么行业、什么痛点
 *   flow        业务流程讲解（单据与状态如何流转）
 *   operations  系统操作要点：T-Code / 配置 / 主数据
 *   solution    解决方案要点
 *   integration 与 MM / WM / QM 集成的关键点
 * 页面、⌘K 搜索索引与 sitemap 会自动收录新条目，无需改其他文件。
 * 要点均为转述提炼，不整段复制原文；观点归原作者。
 */

export type SapKnowledgeGroupName =
  | "MM 采购与库存"
  | "WM / EWM 仓储作业"
  | "QM 质量与集成"
  | "接口 FS 与集成";

export interface SapKnowledgeEntry {
  id: string;
  group: SapKnowledgeGroupName;
  title: string;
  author: string;
  date: string;
  /** 原文链接；原创整理条目可省略 */
  url?: string;
  tags: readonly string[];
  scenario: string;
  flow: string;
  operations: string;
  solution: string;
  integration: string;
}

export const SAP_KNOWLEDGE_GROUPS: readonly {
  name: SapKnowledgeGroupName;
  latin: string;
  lede: string;
}[] = [
  {
    name: "MM 采购与库存",
    latin: "MATERIALS MANAGEMENT",
    lede: "需求如何变成采购订单、库存如何记账、发票如何与收货对齐——采购到付款的财务内控主线。",
  },
  {
    name: "WM / EWM 仓储作业",
    latin: "WAREHOUSE MANAGEMENT",
    lede: "货进仓后放哪、怎么拣、怎么盘：仓位账与库存账分工，经典 WM 向 EWM 迁移的选型逻辑。",
  },
  {
    name: "接口 FS 与集成",
    latin: "INTERFACE FS",
    lede: "外围系统与 SAP 之间接口如何定义、FS 如何写给开发：方向、字段映射、幂等、回执与对账。以下为个人学习整理，场景已脱敏。",
  },
  {
    name: "QM 质量与集成",
    latin: "QUALITY MANAGEMENT",
    lede: "检验批由什么触发、质检库存如何冻结与放行、缺陷如何闭环退供应商——质量是库存状态的守门人。",
  },
];

/** MM-WM-QM 一体化全景：采购到发货的单据与状态流。 */
export const SAP_FLOW_OVERVIEW: readonly {
  stage: string;
  module: string;
  document: string;
  status: string;
}[] = [
  { stage: "需求与计划", module: "MM / MRP", document: "采购申请（ME51N / MD01N 生成）", status: "需求未清，等待转单" },
  { stage: "采购下单", module: "MM", document: "采购订单 ME21N、内向交货 VL31N", status: "在途库存，供应商已承诺" },
  { stage: "收货入库", module: "MM → WM/EWM", document: "MIGO / EWM 收货，物料凭证 101", status: "GR/IR 暂估入账；质检物料进质检库存" },
  { stage: "质量检验", module: "QM", document: "检验批（01 / 17 等）、QA32 记录结果", status: "质检库存冻结，不可用、不可拣" },
  { stage: "使用决策", module: "QM → MM/WM", document: "QA11 使用决策 + 后续动作", status: "合格转非限制；不合格冻结/报废/退货" },
  { stage: "上架落位", module: "WM / EWM", document: "转储单 TO / 仓库任务 WT 确认", status: "仓位账落位，库存真正可用" },
  { stage: "拣货发货", module: "WM/EWM → MM/SD", document: "波次、拣货 WT、外向交货、PGI", status: "库存扣减，生成物料与会计凭证" },
  { stage: "发票与付款", module: "MM / FI", document: "MIRO 三单匹配、F110 付款", status: "GR/IR 清账，应付结清" },
  { stage: "盘点与月结", module: "WM/EWM / MM / FI", document: "盘点单、差异过账、F.13 / MR11 / F.19", status: "实物、仓位账、估值账三账对齐" },
];

export const SAP_KNOWLEDGE: readonly SapKnowledgeEntry[] = [
  {
    id: "p2p-end-to-end",
    group: "MM 采购与库存",
    title: "采购到付款 P2P 全流程：五步单据与三单匹配",
    author: "behram581（SAP Community）",
    date: "约 2026-09",
    url: "https://community.sap.com/t5/supply-chain-management-blog-posts-by-members/four-core-sap-processes-every-consultant-should-master/ba-p/14489667",
    tags: ["采购流程", "三单匹配", "跨模块集成"],
    scenario:
      "制造业与分销企业最常见的采购风险是多付、重付，运营侧则是库存不可靠、支出不可见。MM、PP、SD、PM 若被当作孤岛，只背 T-Code 不懂单据衔接，排障就找不到问题源头。",
    flow:
      "需求（成本中心/项目/MRP 产生采购申请）→ 采购订单（带价格与交货条款，对供应商有约束力）→ 收货入库（库存实时更新，同时 GR/IR 暂估入账）→ 发票校验（发票与 PO、收货单三单匹配数量价格税额）→ 到期付款清供应商未清项。",
    operations:
      "T-Code 链 ME51N → ME21N → MIGO → MIRO → F110；移动类型 101 收货、102 冲销；OMR6 发票校验容差决定三单匹配是防多付还是天天堵单。实操提醒：上线后多数 P2P 问题源于采购申请的税码或科目分配类别填错，源头拦住下游少出事。",
    solution:
      "把 P2P 当财务内控设计：三单匹配是 MM 对企业最有价值的财务控制。财务拿到准确暂估、运营拿到可靠库存、采购靠支出集中可见拿到议价筹码。排障方法：追踪一件实物走完流程，复杂度在模块交接处，集成测试按端到端业务验证。",
    integration:
      "MIGO 收货在 WM/EWM 仓库产生转储单/仓库任务，上架确认后库存才可用；物料激活检验类型时 101 进质检库存并触发检验批，使用决策放行后转非限制。销售订单触发 MRP 生成采购申请，P2P 是这条链的物料入口。",
  },
  {
    id: "grir-month-end",
    group: "MM 采购与库存",
    title: "GR/IR 月结实战：F.13 清账、MR11 核销、F.19 重分类的顺序",
    author: "Farrukh Gillani（SAP Community）",
    date: "约 2026-11",
    url: "https://community.sap.com/t5/financial-management-blog-posts-by-members/gr-ir-at-month-end-the-end-user-consultant-and-management-view/ba-p/14517421",
    tags: ["GR/IR", "月结", "发票校验"],
    scenario:
      "GR/IR 是每笔采购必经的清算科目，只在年末看它就会攒出陈年未清项和审计质询。贷方余额是已收货未开票（暂估负债），借方是已开票未收货，净额列示会同时低估资产与负债；外币采购还有汇率残差。",
    flow:
      "先 F.13 自动清账（测试运行看哪些能清）→ MR11 只处理确认不会再有收货/发票的差异 → 再跑 F.13 清平已调行 → 最后 F.19 重分类（已收货未开票列负债、已开票未收货列资产，月初冲回）。时序纪律：必须在应付与供应链关账之后跑。",
    operations:
      "F.13 自动清账、MR11/MR11SHOW 核销、F.19 重分类、MB5S 按 PO 行看余额、FBL3N 看科目行项目。MR11 风控：分开跑交货/发票盈余、用账龄与金额阈值只选陈旧小额、填参照文本留审计轨迹、先审清单再过账。配置 OBYC 事务键 WRX 定 GR/IR 科目，OB74 定清账分组，OBYP 定重分类科目；科目须开未清项管理、只允许自动过账。",
    solution:
      "一句话分工：F.13 清对得上的，MR11 修对不上的，F.19 管报表怎么列。MR11 写的是损益，必须有金额账龄门槛与审批。管理 KPI：GR/IR 余额趋势、未清项账龄、月度核销金额、自动清账与人工调查项数，每月看，年末审计答案现成。",
    integration:
      "收货数量以仓库实收为准，WM 上架/盘点差异最终沉淀为 GR/IR 未清项，月结前仓库收货须全部过账。质检库存已产生 GR 入账，检验退货 122 与发票时序错位是残差常见来源，排查要连检验批与退货单一起看。",
  },
  {
    id: "mm-im-movement-types",
    group: "MM 采购与库存",
    title: "MM-IM 库存排障手册：移动类型体系与过账失败排查",
    author: "fabio_almeida（SAP 员工）",
    date: "2013-09（ECC 时代，逻辑至今通用）",
    url: "https://community.sap.com/t5/enterprise-resource-planning-blogs-by-sap/tips-amp-tricks-about-mm-im/ba-p/13019663",
    tags: ["移动类型", "库存管理", "排障"],
    scenario:
      "货移动过不了账时新手无从下手：号码段、期间、库存不一致还是增强惹的祸？月末关账前夕最致命；负库存与价值为负若不分真伪，会误判为生产停机。",
    flow:
      "MM-IM 在工厂层管库存数量与价值，存储地点是细分；每次货移动同步更新数量、价值、科目分配与 FI 总账。移动分外部（采购收货、销售发货）与内部（生产收货、领用、转储），盘点把系统账与实物拉平。每笔生成物料凭证，估价物料再生成会计凭证，过账后不可改只能冲销。",
    operations:
      "移动类型是三位码，决定数量控制、价值控制、屏幕布局与 WM/QM/序列号连接；大类速记 1xx 收货退货、2xx 消耗、3xx 转移、4xx 特殊库存、5xx 无参照收货、7xx 盘点。OMJJ 看配置，MB51 查凭证，MIGO 是统一入口。排障先分级：全系统过不了查号码段 OMBT 与过账期间；单物料查不一致报错与负库存配置 OMJ1；再查配置变更、出口/BAdI、dump 与更新终止。S/4HANA 表结构变为 MATDOC/ACDOCA。",
    solution:
      "先分级再动手：不一致只有挡住紧急过账或拖延关账时才算关键。移动类型即业务语义，先问这笔移动在数量、价值、特殊库存上意味着什么，再选 T-Code。号码段与期间是月末高频雷区，关账日历应预检。",
    integration:
      "IM 管工厂/存储地点层，WM 管仓库号/仓位层，移动类型配置带 WM 连接，盘点移动类型 IM 与 WM 分别为 70x/71x，WM 差异最终回写 IM。收货可进质检库存触发检验，质检库存转移与盘点有专属移动类型，使用决策决定状态流转。",
  },
  {
    id: "mrp-live-pr-not-deleted",
    group: "MM 采购与库存",
    title: "MRP Live 删不掉采购申请：重排期间撞上工厂日历有效期",
    author: "SAP Community 作者",
    date: "约 2026-11",
    url: "https://community.sap.com/t5/enterprise-resource-planning-blog-posts-by-members/sap-s-4hana-mrp-live-md01n-pr-not-deleted-due-to-rescheduling-horizon-and/ba-p/14512736",
    tags: ["MRP", "MD01N", "采购申请"],
    scenario:
      "S/4HANA 上同一物料 MRP Live（MD01N）跑完旧采购申请不按预期删除，经典 MRP 却正常。计划员看到幽灵需求，容易重复采购、积压库存；直觉以为配置错了，真因却藏在时间相关配置的组合里。",
    flow:
      "重排期间定义 MRP 检查已有固定收货要素、判断是否重排的时间窗，按工厂日历工作日计算。本案工厂级重排期间设为 999 天，而工厂日历只维护到 2026 年底，推算超出有效期后日期计算失效，采购申请处理随之失效。",
    operations:
      "对照实验：同物料分别跑 MD01N 与 MD01/MD02，在 MD04 对比。OMDW 查工厂级重排设置与 MRP 组覆盖；物料 MRP 组为空时确认是否有物料类型匹配的 MRP 组暗中生效；查工厂日历有效期。修正：按业务收敛重排期间、延长日历，先在质量环境复测。结论基于作者系统调查，内部行为可能随版本而异。",
    solution:
      "MRP Live 与经典 MRP 不一致时，不要只比 MRP 参数，还要查重排期间、日历有效期、工厂级与 MRP 组级设置。时间相关配置成套治理：重排期间、计划时界、工厂日历有效期跨年与升级时一起评审。",
    integration:
      "MRP 只认 IM 层可用库存，WM 已收货未上架、盘点冻结若与 IM 不一致，净需求会被算偏。质检库存是否计入可用量取决于配置，检验放行慢会让 MRP 以为缺货重复生成申请，与幽灵需求症状相似，排查应一并看检验批状态。",
  },
  {
    id: "subcontractor-direct-ship",
    group: "MM 采购与库存",
    title: "分包商直发客户：原料发外协、成品进客户寄售库存",
    author: "Zeyad Hossam（SAP Community）",
    date: "约 2025-01",
    url: "https://community.sap.com/t5/enterprise-resource-planning-blog-posts-by-members/sell-from-subcontractor-with-shipment-processing-part-2/ba-p/13978351",
    tags: ["分包", "客户寄售", "分割评估"],
    scenario:
      "自有产能不足又要快速满足客户：原料发分包商加工，成品不回本厂、直接以客户寄售库存备在分包商处，客户下单后直发，省一程物流。难点是同时管住分包采购、寄售所有权、销售订单成本与自产/外协两种成本价不串账。",
    flow:
      "原料出库发分包商（带装运处理，在途可见）→ 分包商加工，成品收货进客户寄售库存（所有权仍属本公司）→ 客户需求出现时授权分包商直发，绕过本厂仓储。靠分包采购订单、寄售库存管理与交货流程串起端到端可见性。",
    operations:
      "计划行类别 VOV6 复制标准类型做寄售补货与分包出库（移动类型改 30A 实现在途）；需求类 OVZG/OVZH/OVZI 定科目分配、特殊库存与评估标识；销售订单成本估算 OKY9 由 BOM、工艺路线与信息记录带出；分割评估 OMW0/OMWC/OMSK 分开外协价与自产价；库存确定 OSPX 自动带评估类型。所有新单据类型复制标准，避免污染标准确定逻辑。",
    solution:
      "用复制标准类型加专属项目/计划行类别隔离特殊场景，标准流程不受影响。成本双轨：订单成本估算决定寄售补货价，分割评估保证库存价值不串账。在途可见让物流与库存状态对齐。",
    integration:
      "原料出库走拣配包装与装运，WM 仓位扣减与 IM 特殊库存（供应商库存 O）同步；成品为客户寄售库存 W，本厂无实物，对账靠特殊库存与分包商报表。直发意味着本厂无收货检验，质量前移到分包商过程审核与出厂证书，落地需单独设计。",
  },
  {
    id: "ewm-putaway-strategy",
    group: "WM / EWM 仓储作业",
    title: "嵌入式 EWM 上架策略：收货后系统自动决定放哪个仓位",
    author: "Mannem Leelamohan（SAP Community）",
    date: "约 2026-02",
    url: "https://community.sap.com/t5/enterprise-resource-planning-blog-posts-by-members/sap-s-4hana-embedded-ewm-putaway-strategy-step-by-step-with-real-business/ba-p/14322838",
    tags: ["上架策略", "仓库任务", "入库流程"],
    scenario:
      "原材料到货靠仓管员经验找位置：冷藏、危化、原材料混放，高频料放远端，收货区积压，账上有货生产领不到。上架的本质是速度、空间利用率、准确率的平衡，系统应在收货时自动指向正确存储类型与仓位。",
    flow:
      "PO → 内向交货 → 货物先收进 GR 区过账收货 → 系统按上架策略自动创建仓库任务 WT，目标存储类型与仓位由策略决定 → 操作员确认 WT 后库存才落到目标仓位可供消耗。WT 未确认前库存停在 GR-ZONE，这是排查 MMBE 有库存但拣不到的关键状态。",
    operations:
      "前置映射 ERP 库存地点到 EWM。配置链：存储类型搜索顺序、上架控制标识（维护到仓库产品主数据）、优化访问策略；仓库流程类型类别选 1 上架，源存储类型 9010、源仓位 GR-ZONE。主数据 MM01 物料、/SCWM/MAT1 仓库产品、/SCWM/LS01 仓位。执行 ME21N → VL31N 分发 EWM → /SCWM/PRDI 收货 → /SCWM/MON 看 WT 并确认 → MMBE 核对。",
    solution:
      "用上架控制标识乘存储类型搜索顺序替代人工选位：新物料维护对标识就自动走对存储类型。GR-ZONE 作统一入口缓冲，WT 确认才算真正上架，状态可视化消除已收货未上架黑洞。",
    integration:
      "PO 与内向交货是入库源头，库存地点与 EWM 仓库映射决定库存账与仓位账一致，收货同步产生 MM 物料凭证。物料启用质检时收货先进质检状态，上架可能导向隔离区，放行后再转正式仓位。",
  },
  {
    id: "ewm-wave-management",
    group: "WM / EWM 仓储作业",
    title: "EWM 波次管理：按客户、路线、重量攒单再拣货",
    author: "Gaurav Sharma（SAP Community）",
    date: "约 2025-09",
    url: "https://community.sap.com/t5/supply-chain-management-blog-posts-by-members/sap-ewm-wave-management-configuration-amp-execution/ba-p/14065842",
    tags: ["拣货", "波次", "仓库订单"],
    scenario:
      "出库订单一张张下发拣货，拣货员在库区反复折返，整托与拆零混拣，急单插队，高峰人力排不开。波次思路是把仓库请求按优先级、客户、路线、活动区攒成一波，到释放时间统一生成任务，同一区域的活一次干完。",
    flow:
      "销售订单 → 外向交货分发 EWM 成为仓库请求 → 按波次模板条件自动分配进波次 → 波次释放时才生成仓库任务 WT，释放前可模拟预看 → WT 按仓库订单创建规则打包成仓库订单派给拣货员 → 拣货确认后打包、暂存、装车、发货过账。",
    operations:
      "仓库流程类型类别 2 出库；出库策略按库存移除控制标识与移除规则定来源存储类型，FIFO/FEFO 在此生效。波次配置含波次类型、自动组波、条件确定；/SCWM/WAVETMP 维护模板（截止、释放、完成时间与日历必填），/SCWM/WDGCM 维护确定条件。WO 打包靠排序规则、重量过滤、件数限制与活动区搜索顺序。/SCWM/MON 监控分配、释放与 PPF 日志。",
    solution:
      "波次只负责何时把哪些行攒在一起生成任务，任务如何打包成一单活靠仓库订单创建规则，两层分工是实施中最易混淆的点。先模拟后释放，避免高峰释放出无法执行的巨型波次。",
    integration:
      "外向交货源于销售或转储订单，拣货确认与发货过账回写 ERP 扣库存生成凭证；批次确定与效期在拣货策略层与 MM 批次主数据联动。质检与冻结库存不参与可用量和拣货分配，缺货行需异常处理。",
  },
  {
    id: "ewm-annual-inventory",
    group: "WM / EWM 仓储作业",
    title: "EWM 年度盘点：先清系统再数货，三本账如何对齐",
    author: "varunreddyg（SAP Community）",
    date: "约 2026-11",
    url: "https://community.sap.com/t5/supply-chain-management-blog-posts-by-members/annual-physical-inventory-process-in-sap-s-4hana-extended-warehouse/ba-p/14519354",
    tags: ["盘点", "差异分析", "财务关账"],
    scenario:
      "年末盘点是 EWM 上线后第一个大考：实物、EWM 仓位账、S/4 估值账任何一处对不上财务就关不了账。翻车点不在数错，而在数之前系统没清干净：未确认 WT、卡住的消息队列、暂存区有货、质检未处置。",
    flow:
      "现场准备（分组、仓位分配、盘点包、非盘点品贴标）→ 系统清理清单逐项清零（生产确认、发货、退货、暂存区、未结 WT、消息队列、旧盘点单、差异待过账）→ 冻结移动出盘前快照 → 按仓位或产品建盘点单，RF 计数 → 差异分析器审核过账生成物料凭证 → ERP Stock Check 确认两边一致，出盘后报表。",
    operations:
      "/SCWM/PI_USER 分配计数容差组、/SCWM/PI_USER_DIFF 分配差异过账容差组，盘点员与主管权限分离。/SCWM/MON 查队列与未结 WT，COGI 处理失败移动。经典 WM 对照：LI01N 建单、LI11N 录入、LI20 清 WM 差异、LI21 过账到 MM；循环计数 LX26 与配置 OMNK。",
    solution:
      "盘点质量等于盘前清理质量：清零清单加盘前盘后快照加 ERP Stock Check 做成标准动作，差异才可解释可审计。容差组把谁能数、谁能批差异制度化，避免自数自批。",
    integration:
      "差异过账生成 MM 物料凭证并联动总账，盘盈盘亏直接影响关账，盘前试算表是财务对账依据。质检状态库存必须盘前由 QA 处置放行、拒收或退货，否则盘点口径混乱。",
  },
  {
    id: "ewm-batch-serial-qm",
    group: "WM / EWM 仓储作业",
    title: "批次、序列号、质检三合一：电子元器件入库防伪与放行",
    author: "Rahul Gandi（SAP Community）",
    date: "约 2024-10",
    url: "https://community.sap.com:443/t5/supply-chain-management-blog-posts-by-members/batch-serial-and-quality-management-in-sap-ewm/ba-p/14024624",
    tags: ["批次管理", "序列号", "QM 集成"],
    scenario:
      "电子元器件怕假货、怕 defective 批次混入、怕库存对不上：需要单件级追溯管保修防伪，批次级 FIFO/FEFO 防呆滞，收货即检不合格不能进正式库位。",
    flow:
      "PO → 内向交货带批次与序列号，供应商 ASN 自动建批次分配序列号 → EWM 收货后自动生成检验单据，库存质检状态 → QM 使用决策后按后续动作自动生成 WT：合格上架正式仓位，拒收去报废区，可退货去隔离区 → EWM 新建批次序列号自动复制回 S/4。",
    operations:
      "批次配置含批次级别与内部号段；序列号三层参数文件（LE、集成、EWM 仓库级）须对齐，序列化层级与基本单位一致；QM 配置检验对象类型、后续动作及其与 EWM 流程类型映射；物料同时启用批次、序列号、质检视图。执行 ME21N → MSC1N 预建批次 → VL31N → /SCWM/PRDI → QA32 使用决策 → /SCWM/MON 确认 WT。",
    solution:
      "三件事分工：序列号管哪一件，批次管哪一批谁先出，QM 管能不能进库。配置难点在三层序列号参数对齐与 QM 后续动作到 EWM 流程类型的映射。质检不是仓外流程，决策直接驱动仓内任务三路分流。",
    integration:
      "批次主数据、ASN 与内向交货、收货凭证在 MM 侧，批次在 EWM 与 S/4 双向同步。检验类型、检验批、使用决策与后续动作是核心集成；质检库存不可用，拣货与可用量须排除。",
  },
  {
    id: "wm-to-ewm-migration",
    group: "WM / EWM 仓储作业",
    title: "老 WM 何去何从：Stock Room 够用还是必须上 EWM",
    author: "SAP Community 作者",
    date: "2020-05 前后（后续更新）",
    url: "https://community.sap.com/t5/enterprise-resource-planning-blogs-by-members/should-i-migrate-from-le-wm-to-stock-room-management/bc-p/13439795",
    tags: ["WM vs EWM", "S/4HANA 迁移", "选型"],
    scenario:
      "上 S/4HANA 的企业绕不开：经典 LE-WM 只是兼容范围，使用权到 2025 年底为止，之后只能在 Stock Room Management 与 EWM 之间选。误区是以为什么都不改顺延最省事，作者明确反对，应按仓库参数与长期规划重新评估。",
    flow:
      "小型简单仓库 Stock Room 可直接承接：属 S/4 许可、复用 LE-WM 数据模型、无需技术迁移。但它只覆盖基础功能且 SAP 不再投入创新，新功能只进 EWM。决策前先跑范围合规检查，超范围仓库必须规划迁 EWM；未来要自动化、波次、劳动力管理就直接规划 EWM。",
    operations:
      "实施 SAP Note 2882809 后在生产系统运行报表 STOCKROOM_COMPLIANCE_CHECK 逐仓库检查。关键 Notes 2577428、2269324、2270211、2881166。经典 WM 以转储单为核心 LT01/LT03/LT12，EWM 以仓库任务加仓库订单替代，支持流程导向存储控制多步作业。",
    solution:
      "选型不是站队，而是逐仓库评估：合规结果、复杂度、长期路线图共同决定，简单仓留 Stock Room、复杂仓上 EWM 是常见组合。前者价值是无迁移续命，代价功能冻结；后者是战略能力，代价实施投入。",
    integration:
      "无论哪条路库存账都在 MM 库存地点层，仓位账在 WM/EWM；迁移时库存地点与仓库映射、批次序列号、特殊库存承接是 MM 侧主要工作。质检联动在 EWM 更深，Stock Room 仅承接既有范围，超范围用法会在合规检查暴露。",
  },
  {
    id: "qm-usage-decision-102",
    group: "QM 质量与集成",
    title: "QA11 使用决策进阶：完工检验不合格量退回生产订单",
    author: "SAP Community 作者",
    date: "2020-01",
    url: "https://community.sap.com:443/t5/enterprise-resource-planning-blog-posts-by-members/qm-specific-inventory-posting/ba-p/13441269",
    tags: ["使用决策", "QA11", "生产订单"],
    scenario:
      "生产确认并完工收货 101 后，来源 04 检验批发现部分不合格。业务希望只确认合格量、不合格退回订单重新生产且已发生成本不变。标准使用决策没有冲销订单收货 102 选项，直接报废或冻结会扭曲订单成本与未清数量。",
    flow:
      "生产确认（工时与组件消耗）→ 101 完工收货生成来源 04 检验批，库存质检状态 → 判定合格与不合格 → 使用决策把不合格量记入退货交货栏位 → 系统以 102 冲回订单收货，订单未清数量重新打开，成本保留在订单上。",
    operations:
      "两处配置：QM 库存过账定义中为来源 04 新增专用过账条目，把退货栏位映射移动类型 102；移动类型 102 定制中把 QA11 加入允许事务，否则保存被拒。操作 QA11 库存过账页签填退货数量，合格量转非限制。这是特定客户需求技巧非标准推荐，引用须标注前提并与 CO 确认差异处理。",
    solution:
      "本质是给使用决策扩一个标准没有的过账去向：QM 过账配置加移动类型允许事务两处小改动，让 QA11 合法触发 102，无需开发。",
    integration:
      "QM 与 PP 联动决定订单完工数量是否重新打开；移动类型 101/102 是 MM 库存凭证；成本不随数量冲回减少，订单差异与结算口径受影响，财务须确认符合成本政策。",
  },
  {
    id: "qm-source-inspection",
    group: "QM 质量与集成",
    title: "把质检搬到供应商门口：货源检验与分批多次记录",
    author: "SAPFaizan（SAP Community）",
    date: "约 2024-02",
    url: "https://community.sap.com:443/t5/supply-chain-management-blog-posts-by-members/source-inspection-with-multiple-inspection-results-in-qm-quality-management/ba-p/13615426",
    tags: ["货源检验", "供应商质量", "检验点"],
    scenario:
      "关键外购件等货到厂再检退货成本极高，需要在供应商处发货前检验；且一批货可能分多次多时点检验，最后统一判定，单次结果记录满足不了。",
    flow:
      "主数据齐备后 PO 下达 → 按提前期触发货源检验批 → 在供应商处执行检验，按检验点分段记录结果 → 最终使用决策判定整批接受或拒绝 → 到厂收货时按设置决定是否再建收货检验批，避免重复检验。",
    operations:
      "质量信息记录 QI01 激活货源检验，设检验类型（原文示例 0102，标准常见 0101，以本系统为准）、提前期与有效期，关键开关决定通过后收货还检不检。物料 QM 视图激活采购中 QM；检验计划 QP01 用途 52，计划头设检验点，抽样程序支持其他检验点。执行 ME21N → QI07 拉未清订单行建批（或 QA51 后台自动）→ 分段记录 → QA11 决策，决策后不能补录。",
    solution:
      "用 Q-Info 记录把哪个供应商哪种物料提前检、提前几天、检完收货还检不检固化成规则；用检验点把一个检验批拆成多次记录，保留过程数据又只做一次最终判定。",
    integration:
      "货源检验批与库存无关（货未到厂，决策无库存过账），与收货检验 01 的冻结形成前后两道关；Q-Info 与 PO、收货检验衔接去重；结果与供应商评估质量分数挂钩，支撑供应商分级。",
  },
  {
    id: "qm-notification-vendor-return",
    group: "QM 质量与集成",
    title: "发票验完才发现不良：质量通知自动生成退货单",
    author: "Sudeep（SAP Community）",
    date: "2013-10（ECC 时代，流程思想仍可借鉴）",
    url: "https://community.sap.com:443/t5/enterprise-resource-planning-blog-posts-by-members/vendor-return-through-quality-notification/bc-p/13267655",
    tags: ["质量通知", "退供应商", "缺陷闭环"],
    scenario:
      "收货检验拒收可用 122 直接退，但很多不良上产线后才暴露，发票校验已完成，122 走不通必须走退货采购订单。手工协调质量、采购、仓库开单建交货发货冲发票，链条长且缺陷与单据脱节。",
    flow:
      "质量建通知记录缺陷数量 → 采购在通知清单补采购信息，一键生成退货采购订单与退货交货 → 仓库按交货拣配过账发货 PGI → 财务贷项凭证冲减应付。通知全程作为退货依据与缺陷档案。",
    operations:
      "配置通知类型与号码范围，可选退货订单类型，为退供应商建销售区域。主数据前提：供应商关联客户主数据（退货交货走 SD 逻辑，S/4 已统一业务伙伴 BP 需按新口径改写），物料扩展销售区域并勾自动采购订单。执行 QM01 建通知 → QM10 补采购组织生成退货 PO 与交货 → VL02N 拣配 PGI → MIRO 贷项。",
    solution:
      "把质量通知从记录缺陷的纸升级为驱动退货的流程引擎：缺陷、责任、退货单据、发货、财务冲减串成一条链，部分自动化减少跨部门传话。",
    integration:
      "通知触发退货 PO 与信息记录取价、MIRO 贷项是 QM 与 MM/FI；退货交货借用 SD 逻辑；不良品通常先转冻结库存再退货，与质检库存状态衔接。",
  },
  {
    id: "wm-qm-full-chain",
    group: "QM 质量与集成",
    title: "收货到上架全链：经典 WM 如何与 QM 质检库存联动",
    author: "SAP Community 作者",
    date: "约 2023-04（经典 LE-WM 方案）",
    url: "https://community.sap.com:443/t5/enterprise-resource-planning-blog-posts-by-members/warehouse-management-integration-with-quality-management/ba-p/13565141",
    tags: ["WM-QM 集成", "质检库存", "转储单"],
    scenario:
      "制药、化工、食品要求待检物料物理隔离、样品单独存放、合格才进正式仓位。WM 与 QM 没打通时，IM 层是质检状态仓位却已上正常货架被误拣，或决策做完 WM 仓位状态没跟上账实不符。",
    flow:
      "PO → MIGO 收货以质检类别 Q 入账并生成转储需求 TR → TR 转转储单 TO 时分出样品，样品进质检存储类型、余量留收货区 → 确认 TO 样品落位 → QA32 使用决策（可部分接受）→ 过账变更 LU04 转 TO 确认，WM 库存由 Q 转非限制 → LT10 仓位转储移样品到最终仓位。",
    operations:
      "配置三步在 SPRO 后勤执行仓库管理接口质量管理：定义检验样品模型（仓库与质量控制标识关联、质检存储类型、临时仓位、样品处理）、激活 QM 临时存储类型搜索、确定存储类型搜索。质量控制标识是接口总开关。主数据 WM1 视图上架标识、QM 视图检验类型 01 并过账到质检库存。执行链 ME21N → MIGO → LT04 → LT12 → QA32 → LU04 → LT10。",
    solution:
      "IM 库存状态与 WM 存储类型仓位通过质量控制标识同步：收货即隔离样品，决策即触发仓位状态变更，全程 TR/TO 可追。S/4 中 LE-WM 已演进为 Stock Room 且战略方向 EWM，引用须标注适用系统并与 EWM 方案对照。",
    integration:
      "收货产生 TR，库存类别 Q 决定 WM 上架去向；使用决策库存过账在 WM 以过账变更落地，需 TO 确认才完成转换，这是最易漏环节；部分接受部分冻结更需逐笔处理。",
  },
  {
    id: "ewm-qm-end-to-end",
    group: "QM 质量与集成",
    title: "EWM 与 QM 同步实战：检验批建不出来多半漏了配置",
    author: "Naveen Chandra Sharma（SAP Community）",
    date: "约 2026-05",
    url: "https://community.sap.com:443/t5/supply-chain-management-blog-posts-by-members/end-to-end-warehouse-and-quality-synchronization-in-sap-s-4hana-using-sap/ba-p/14402259",
    tags: ["EWM-QM 集成", "检验规则", "来源 17"],
    scenario:
      "嵌入式 EWM 项目中 EWM-QM 是公认配置长链：检验对象类型、检验规则、检验类型、决策代码组任一环漏配，症状就是收货后检验批不生成、决策选不到代码、决策后仓库状态不更新，排查耗时。",
    flow:
      "PO → VL31N 内向交货分发 EWM → /SCWM/PRDI 建仓库任务时生成检验批（来源 17）→ /SCWM/MON 确认任务，仓库与 MMBE 同步质检库存 → QA32 记录特性结果 → 使用决策选代码并指定后续动作 → EWM 与 MMBE 同步转非限制，可上架出库。",
    operations:
      "EWM 侧生成并维护检验对象类型版本（须选最新，最易漏）、仓库级激活、维护后续动作。QM 侧维护检验类型与来源 17 分配、默认值、决策代码组与精选集（漏配 QA11 选不到代码）、工厂层设置。主数据物料 QM 视图分配检验类型，/SCWM/QRSETUP 检验规则把仓库、检验类型、IOT、后续动作绑在一起，是决定建不建批的核心。原文自定义编号前后不一致，不要照抄以本系统为准；函数模块建批属非常规手段不推荐。",
    solution:
      "把检验批为什么没生成拆成可逐项打勾的清单：IOT 版本与激活、仓库级 IOT、来源 17 检验类型、检验规则、决策精选集、后续动作，按清单排查而非盲目改主数据。",
    integration:
      "内向交货分发与库存地点同步是 MM 与 EWM；来源 17、检验规则与 IOT 决定建批，决策通过后续动作驱动 EWM 状态转换与仓库任务。三方库存（EWM 仓位、IM 地点、QM 检验批数量）必须一致，任一层未同步表现为账上有仓里不能用。",
  },
  {
    id: "interface-fs-methodology",
    group: "接口 FS 与集成",
    title: "SAP 外围系统接口 FS 写作方法论：先想清四件事",
    author: "个人学习整理",
    date: "2026-12",
    tags: ["接口 FS", "方法论", "幂等对账"],
    scenario:
      "SAP 与 WMS、SRM、MES 等外围系统对接时，最常见的返工不是技术问题，而是接口定义没想清：方向反了、同步异步选错、异常没人管。写 FS 前先回答四个问题：谁是业务主人、同步还是异步、推还是拉、幂等与对账怎么做。",
    flow:
      "方向由业务归属决定：单据在谁那产生谁就是源头。PO 在 SAP 产生就由 SAP 推给外围，收货实绩在外围产生就由外围回传 SAP 过账。同步只留给不查不能干活的校验场景，单据下发与状态回传一律异步，配回执、重试与对账。",
    operations:
      "FS 标准九部分：接口总览表、业务背景与流程、字段映射表（每字段写清从哪来怎么变加示例值）、触发与过滤、回执与状态、异常处理、对账机制、测试场景、非功能要求。通道可选 PI/PO、CPI、RFC、IDoc、REST/OData，按双方系统能力与运维体系选。",
    solution:
      "口诀：单据谁生谁发，实绩谁做谁回；校验类同步查，单据类异步发；每条消息有唯一键，每批数据能对账。常见坑是只写字段不写规则、不写异常、不写幂等、字段无示例、漏变更与删除场景。",
    integration:
      "接口是 MM/WM/QM 业务链的延伸：PO 下发要带质检标志联动 QM，收货回传决定库存状态与 GR/IR 入账。给开发讲 FS 的顺序是业务流程、总览表、字段映射逐个过、异常与对账、测试场景，讲完让开发复述业务规则再开工。",
  },
  {
    id: "interface-fs-peripheral-to-sap",
    group: "接口 FS 与集成",
    title: "外围系统推 SAP 场景：业务真相在外围，SAP 是账本",
    author: "个人学习整理（场景已脱敏）",
    date: "2026-12",
    tags: ["外围推 SAP", "责任边界", "跨国项目"],
    scenario:
      "某制造企业外围系统规则已定、单据在外围产生，需推送到海外 SAP 系统建单或过账，实施方负责接口落地。此类接口核心不是传数据，而是保证账过对、不重、不漏、可追溯。先确认 SAP 侧是建单据还是直接过账，这决定整个 FS 写法。",
    flow:
      "外围单据审批后触发推送，SAP 校验主数据后建单或过账，成功回凭证号、失败回错误码，外围回写状态。外围侧维护待发、已发、成功、失败、待人工状态机；每日对账核对双方单据数量与金额，差异出清单人工处理。",
    operations:
      "开工前向 SAP 方确认七件事：版本与通道、SAP 侧谁开发、主数据编码是否需映射表、单据类型到移动类型映射谁定、拒单校验与错误码清单、测试环境与时区、日单量峰值。唯一键用外围单号加行号，SAP 存外部单号，重复推送返回原凭证号。",
    solution:
      "责任边界写进 FS：实施方负责发送逻辑、映射转换、重试监控与对账报表；SAP 方负责接收程序、主数据与过账校验；字段映射表与业务规则双方签字确认，这是验收与免责依据。变更与取消必须业务先拍板：冲销重过还是红冲流程。",
    integration:
      "跨国项目特别注意过账日期以工厂本地时区为准、月结期间切换时点、币种与税码由谁确定、错误消息语言与数据跨境合规。上线要处理存量单据、期初未清订单导入与并行期对账。",
  },
  {
    id: "interface-fs-po-create",
    group: "接口 FS 与集成",
    title: "实例：外围 PO 在 SAP 创建采购订单，数量价格锁定",
    author: "个人学习整理（场景已脱敏）",
    date: "2026-12",
    tags: ["PO 创建", "字段映射", "BAPI_PO_CREATE1"],
    scenario:
      "某制造企业外围系统创建并审批 PO，需要接口在海外 SAP 系统同步创建同一张采购订单，且 SAP 侧不允许人工修改传入的数量与价格。角色定义：外围是调用方主动发起，SAP 是接收方提供接口服务并镜像记账。",
    flow:
      "外围 PO 审批通过组装报文，SAP 先查唯一键，重复直接返回原 PO 号；不存在则校验主数据后用 BAPI_PO_CREATE1 创建，回执 PO 号或错误码，外围回写。变更走接口变更消息并留变更凭证，已收货行数量不得小于已收数量；取消置删除标记不物理删除；每日对账核对单号、金额与行数。",
    operations:
      "字段映射分抬头与行项目：外围 PO 号存参考字段做幂等键，供应商、采购组织、公司代码靠映射表或推导规则；行项目含物料、数量单位、单价（必须定义含税口径）、交货日期、工厂库位、税码。数量价格三层锁：专用订单类型区分接口单、字段状态设为仅显示且普通用户无修改权限、BAdI 兜底拦截人工修改。",
    solution:
      "一句话定义写进 FS：外围 PO 审批通过后调用 SAP 接口创建对应采购订单，SAP 返回 PO 号回写外围，数量与价格锁定。需业务拍板：价格含税口径与税码归属、改单走变更还是红冲、部分收货后能否改量、映射表维护责任、SAP 侧是否自动批准。",
    integration:
      "接口 PO 后续收货、质检、发票校验沿用 MM/QM 标准链：收货移动类型与质检库存由物料主数据决定，发票三单匹配以接口传入价格为准，价格锁定正是为保证三单匹配不被人工改价破坏。",
  },
];
