import { TCODES } from "@/lib/tcodes";

/** 工具箱唯一数据源：工具页、报表计数、搜索索引共用，避免三处各写一份。 */
export interface ToolEntry {
  href: string;
  name: string;
  meta: string;
  description: string;
  tags: readonly string[];
}

export const TOOLS: readonly ToolEntry[] = [
  {
    href: "/tools/tcode",
    name: "T-Code 速查",
    meta: `${TCODES.length} 条 · MM / WM / QM / SD`,
    description:
      "搜事务码、中文名、英文名或用途都能命中，带一句话用途与易混提示；常用条目可收藏，存在本机浏览器。",
    tags: ["T-Code", "事务码", "速查", "MM", "WM", "QM", "SD"],
  },
  {
    href: "/tools/tax-calculator",
    name: "税额 / 金额计算器",
    meta: "三向反算 · 多行汇总",
    description:
      "含税价、不含税价、税额任填一端自动反算；多行项目按数量 × 单价 × 税率汇总，支持整单折扣与运费分摊、汇率换算，结果可复制成文本对账。",
    tags: ["税额", "含税价", "计算器", "发票", "PO"],
  },
  {
    href: "/tools/flashcards",
    name: "闪卡间隔复习",
    meta: "图谱概念卡 · 本地进度",
    description:
      "由 SAP 后勤图谱节点生成的概念闪卡，按间隔重复排期；自评掌握状态（四态）只存本机浏览器，不上传。",
    tags: ["闪卡", "间隔复习", "记忆", "掌握度", "四态"],
  },
  {
    href: "/tools/fs-generator",
    name: "接口 FS 模板生成器",
    meta: "五段式 · 导出 Markdown",
    description:
      "填场景、字段映射与异常处理，一键导出结构完整的接口功能说明书草稿。纯前端运行，输入不上传；示例为虚构场景。",
    tags: ["接口", "FS", "功能说明书", "模板", "字段映射"],
  },
  {
    href: "/tools/interview",
    name: "面试题库",
    meta: "概念 / 场景 / 排障",
    description:
      "按模块与难度筛选或随机抽题，先自己答再看要点；自评卡壳的题会标记出来，方便回炉复习。",
    tags: ["面试", "题库", "SAP", "AI", "模拟面试"],
  },
  {
    href: "/tools/tables",
    name: "字段 / 表速查",
    meta: "图谱节点反查数据表",
    description:
      "搜表名、概念或 T-Code，反查数据落在哪张表、关联哪个图谱节点、平时用哪个事务码看。",
    tags: ["数据表", "字段", "表速查", "EKKO", "MARA"],
  },
  {
    href: "/tools/glossary",
    name: "SAP 术语词典",
    meta: "中英对照 · 一句解释",
    description:
      "从图谱概念与 T-Code 清单抽取的中英术语对照，培训与面试中英切换时快速查。",
    tags: ["术语", "中英对照", "词典", "英语", "Glossary"],
  },
] as const;

export const TOOL_COUNT = TOOLS.length;
