/**
 * 站内作品页清单。
 *
 * 与后端 kind=artifact 记录一一对应：slug 相同，meta.entry_url 指向这里的 href。
 * 封面仍复用 public/demos/<slug>/cover.jpg（卡片封面），但页面本身已是站内原生路由。
 */
export interface WorkEntry {
  slug: string;
  title: string;
  latin: string;
  description: string;
  cover: string;
  href: string;
  tech: readonly string[];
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
  },
  {
    slug: "sap-mm",
    title: "SAP MM 知识图谱",
    latin: "MM KNOWLEDGE GRAPH",
    description:
      "3D 交互探索：一张订单走全厂——34 个节点、58 条关系的 MM 知识图谱可旋转缩放，SAP 小镇里点建筑下钻到仓库货架与物料实物，单据流、发票冻结异常、面试闪卡与 T-Code 速查一并在内。",
    cover: "/covers/sap-mm.jpg",
    href: "/demos/sap-mm/",
    tech: ["SAP", "MM", "3D 交互", "SAP 小镇", "闪卡"],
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
  },
] as const;
