import {
  SAP_GRAPH_EDGE_COUNT,
  SAP_GRAPH_HREF,
  SAP_GRAPH_NODE_COUNT,
} from "@/lib/sap-graph";

/**
 * 站内作品页清单（单轨说明）。
 *
 * 本文件是作品卡的唯一数据源：标题、描述、证据字段都以这里为准。
 * 后端 kind=artifact 记录只作发布状态与卡片墙镜像，slug 必须与这里
 * 一致、meta.entry_url 指向这里的 href；两边不一致时改后端记录对齐
 * 本文件，不要在页面里另写一份文案。图谱作品 slug 已随路由改名为
 * sap-logistics（旧 sap-mm），Admin 记录按新 slug 建。
 * 封面仍复用 public 下既有图片文件（图谱封面文件名暂为 sap-mm.jpg，
 * 只是图片文件名，不代表作品名）。
 */
export interface WorkEntry {
  slug: string;
  title: string;
  latin: string;
  description: string;
  cover: string;
  href: string;
  tech: readonly string[];
  /**
   * 证据字段：可核查的规模/数据口径，只写作品本身能证明的数字，
   * 不写无来源的更新日期或测试数。没有硬数字时写可核查的构成。
   */
  evidence: readonly string[];
}

export const WORKS: readonly WorkEntry[] = [
  {
    slug: "english-methodology",
    title: "英语口语方法论",
    latin: "SPOKEN ENGLISH",
    description:
      "三阶段口语路线 + 六段可直接粘贴的 ChatGPT 提示词，配过关清单与执行纪律。",
    cover: "/demos/english-methodology/cover.jpg",
    href: "/ai/works/english-methodology",
    tech: ["方法论", "提示词"],
    evidence: ["三阶段路线", "六段可粘贴提示词", "过关清单"],
  },
  {
    slug: "design-token-console",
    title: "设计令牌工作台",
    latin: "TOKEN CONSOLE",
    description:
      "把美观拆成可改的数字：拖动字阶、间距、圆角、阴影与主色，画布实时重绘。",
    cover: "/demos/design-token-console/cover.jpg",
    href: "/ai/works/design-token-console",
    tech: ["设计系统", "交互演示"],
    evidence: ["字阶/间距/圆角/阴影/主色可调", "画布实时重绘"],
  },
  {
    slug: "sap-data-health",
    title: "SAP 主数据体检报告",
    latin: "MASTER DATA AUDIT",
    description:
      "4,502 个物料、5,305 行 BOM、6,802 行路由的结构体检：三类会让 MRP 与成本失真的问题，附业务影响与修复动作。",
    cover: "/covers/sap-data-health.jpg",
    href: "/ai/works/sap-data-health",
    tech: ["SAP", "主数据", "数据审计"],
    evidence: ["4,502 个物料", "5,305 行 BOM", "6,802 行路由", "演示数据集"],
  },
  {
    slug: "sap-cost-rollup",
    title: "多级 BOM 展开与用量滚加",
    latin: "BOM EXPLOSION",
    description:
      "8 层深的真实结构逐层折算单件用量与废品率，汇总到叶料用量表；成本按演示假设单价折算。",
    cover: "/covers/sap-cost-rollup.jpg",
    href: "/ai/works/sap-cost-rollup",
    tech: ["SAP", "BOM", "成本滚加"],
    evidence: ["8 层 BOM 展开", "叶料用量表", "成本为演示假设单价"],
  },
  {
    slug: "sap-logistics",
    title: "SAP 后勤知识图谱 · SAP 小镇",
    latin: "LOGISTICS KNOWLEDGE GRAPH",
    description:
      `3D 交互探索：一张订单走全厂——${SAP_GRAPH_NODE_COUNT} 个节点、${SAP_GRAPH_EDGE_COUNT} 条关系的后勤知识图谱可旋转缩放，覆盖 MM 采购库存、SD 销售、QM 质检与 WM/EWM 仓储；SAP 小镇里点建筑下钻到仓库货架与物料实物，单据流、异常、面试闪卡与 T-Code 速查一并在内。`,
    cover: "/covers/sap-mm.jpg",
    href: SAP_GRAPH_HREF,
    tech: ["SAP", "MM", "SD", "QM", "WM/EWM", "3D 交互", "SAP 小镇", "闪卡"],
    evidence: [
      `${SAP_GRAPH_NODE_COUNT} 个节点`,
      `${SAP_GRAPH_EDGE_COUNT} 条边`,
      "11 个域",
      "P2P / O2C 单据流",
      "更新 2026-12-19",
    ],
  },
  {
    slug: "claude-fde",
    title: "Claude FDE 学习路径",
    latin: "FORWARD DEPLOYED ENGINEER",
    description:
      "Anthropic 驻场交付工程师路径精读：11 门课、约 9.5 小时，从模型边界、4D 框架到交付方法论与企业采用，附综合打法与可复制的试点计划模板。",
    cover: "/covers/claude-fde.jpg",
    href: "/ai/works/claude-fde",
    tech: ["Claude", "FDE", "交付方法论", "试点计划"],
    evidence: ["11 门课", "约 9.5 小时", "试点计划模板"],
  },
] as const;
