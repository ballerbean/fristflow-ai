import { WORKS, type WorkEntry } from "@/lib/works";
import { SAP_GRAPH_EDGE_COUNT, SAP_GRAPH_NODE_COUNT } from "@/lib/sap-graph";
import { TOOL_COUNT } from "@/lib/tools-registry";

/**
 * 证据链页数据源（R6 + C1 叙事框架）：每件作品的证据完整度
 * 只按站内可核查字段计算（证据条目、站内可打开、技术构成），
 * 不编造访问量、截图或外部背书。
 *
 * STAR 文案逐件手写（STAR_BY_SLUG），只引用站内作品页已有信息：
 * 数字以 lib/works.ts 的证据字段与各作品页数据层为准，不引入
 * 真实项目背景；新作品未补 STAR 时回退到明确的「待补」文案，
 * 不用模板句冒充具体叙事（tests 锁住现网作品四字段互不重复）。
 */
export interface StarNarrative {
  situation: string;
  task: string;
  action: string;
  result: string;
}
export interface EvidenceItem {
  work: WorkEntry;
  /** 0-100：证据条目 50 + 站内直达 30 + 技术构成 20 */
  completeness: number;
  star: StarNarrative;
}
function nonEmptyCount(values: readonly string[]): number {
  return values.filter((v) => v.trim().length > 0).length;
}
export function evidenceCompleteness(work: WorkEntry): number {
  // 空字符串不算证据/技术构成；协议相对 URL（//host）是外链，不算站内直达。
  const evidenceScore = Math.min(50, nonEmptyCount(work.evidence) * 18);
  const href = work.href.trim();
  const directScore = href.startsWith("/") && !href.startsWith("//") ? 30 : href ? 10 : 0;
  const techScore = Math.min(20, nonEmptyCount(work.tech) * 10);
  return evidenceScore + directScore + techScore;
}

const STAR_BY_SLUG: Readonly<Record<string, StarNarrative>> = {
  "english-methodology": {
    situation:
      "口语练习最容易停在「背了单词、开不了口」：没有阶段目标，也不知道练到什么程度算过关，坚持几天就断。",
    task: "把口语路线拆成能逐段验收的阶段，并给每段配上可直接执行的练习入口，而不是一句「多开口」的口号。",
    action:
      "按打基础（《新概念英语》1 册，背诵对话、日常场景套用、录音对比纠音）、扩展表达（2 册，积累地道表达、录音后自我评价）、生活口语三阶段排路线；每阶段写明过关标准（如能脱口而出日常简单对话、能流畅讲述 2 分钟以上的故事），再配词汇、对话、语法、计划、写作、真实口语模式六段可直接粘贴的 ChatGPT 提示词。",
    result:
      "三阶段路线、六段提示词与过关清单都在站内作品页，过关勾选只存本机浏览器，打开即可照着练、逐段打勾。",
  },
  "design-token-console": {
    situation:
      "「页面看着廉价」往往说不清差在哪：字阶比例、间距节奏、圆角档位、阴影与主色用量互相牵连，靠感觉调一处、别处又失衡。",
    task: "把美观拆成可改的数字，让每个令牌改动的效果当场可见，而不是对着静态规范猜。",
    action:
      "做了一个令牌控制台：字阶、间距、圆角、阴影、主色与中性色温都可拖动调整，画布实时重绘；参数旁附取值纪律（如正文对比度 ≥4.5:1、圆角只留少数档位），改动可生成 :root 变量带走复用。",
    result:
      "站内可直接拖动验证每个令牌的影响范围——同一画布在不同字阶/间距/主色下的差异一目了然，调好的参数能导出为 CSS 变量。",
  },
  "sap-data-health": {
    situation:
      "主数据脏了不会当场报错，而是让 MRP 建议和成本核算悄悄失真：自制件缺 BOM 或工艺路线、BOM 引用了主数据里不存在的物料、工艺路线工时字段实质为空，跑出来的数没人敢信。",
    task: "对一份演示数据集做结构体检，把问题按「影响能否算得出数」排严重度，每条都说清业务后果与修复动作。",
    action:
      "以 4,502 个物料、5,305 行 BOM、6,802 行路由为样本逐项核查：自制件 BOM/路由缺失、外购件带 BOM、缺失物料引用、工时为空、销售与产品层次塌陷、状态与描述缺失等，组装成按严重度排序的问题清单，现象、影响、修复与支撑数字同表呈现；做对的部分同权重展示，避免只报忧。",
    result:
      "体检报告站内可打开：三类会让 MRP 与成本失真的问题被单独点名，每条问题都有可执行的修复动作；数据为演示数据集，口径在页内明示。",
  },
  "sap-cost-rollup": {
    situation:
      "多级 BOM 的单件用量不是把各层数字相加：父件累计用量要乘本层用量再计废品率，同一原材料挂在多个父件下还要合并，手工在表格里滚加极易漏层、漏合并。",
    task: "把一棵深层 BOM 逐层展开折算，汇总出可核对的叶料用量表，并让每一步的折算口径可追溯。",
    action:
      "对 8 层深的 BOM 结构逐层折算：节点用量按「父件累计 × 本层单件用量 × 废品率」累计，叶子按物料号合并同料多挂，缺主数据的行显式标注；成本按物料类型的演示假设单价折算，逐行四舍五入到分再合计，口径与数据文件一致并有单测对着数据校验合计。",
    result:
      "展开树与叶料用量表站内可逐层核对，任一叶料的累计用量能回溯到各层用量与废品率；金额明确标注为演示假设单价，不冒充真实成本。",
  },
  "sap-logistics": {
    situation:
      "SAP 后勤知识散在各模块里：采购、库存、销售、质检、仓储的单据互相咬合，只背 T-Code 和表名，遇到跨模块问题仍然串不起来。",
    task: "把后勤全景做成一张能走通的图：一张订单走全厂，节点之间是什么关系、单据怎么流、异常时卡在哪，一眼看清。",
    action:
      `以 ${SAP_GRAPH_NODE_COUNT} 个节点、${SAP_GRAPH_EDGE_COUNT} 条关系、11 个域建图，覆盖 MM 采购库存、SD 销售、QM 质检与 WM/EWM 仓储；3D 小镇里点建筑下钻到仓库货架与物料实物，P2P / O2C 单据流、异常事件、面试闪卡与 T-Code 速查挂在同一张图上，概念页与图谱同源、计数由测试锁住防漂移。`,
    result:
      "图谱站内可旋转缩放探索，每个节点能下钻到概念说明、相关 T-Code 与数据表；节点与边数在证据页与图谱页一致，可当场核对。",
  },
  "claude-fde": {
    situation:
      "把 AI 用进企业交付，难的不是调 prompt，而是判断什么能委派给模型、什么必须人来担责——只看工具演示，落到真实项目就无从下手。",
    task: "精读 Anthropic 驻场交付工程师（FDE）公开学习路径，把课程大纲转成自己能执行的交付方法与试点计划。",
    action:
      "按核心、构建、交付三组拆解 11 门课、约 9.5 小时内容：从模型边界与四种机器属性诊断、4D 框架（委派/描述/辨别/担责），到平台选型、模型选择与企业采用；要点为转述重组并以官方公开资料补齐框架细节，不转载需登录的课时正文，最后收束成综合打法与可复制的试点计划模板。",
    result:
      "学习路径站内成页：每门课有框架一句话与精髓要点，试点计划模板可直接套用到新项目立项，来源链接指向官方路径页可核对。",
  },
};

function starFor(work: WorkEntry): StarNarrative {
  return (
    STAR_BY_SLUG[work.slug] ?? {
      situation: `「${work.title}」的背景叙事待补：补齐前不以模板句充数。`,
      task: work.description,
      action: "行动叙事待补，作品本身可在站内打开验证。",
      result:
        work.evidence.filter((e) => e.trim()).join("；") || "暂无证据条目，待补充。",
    }
  );
}

export const EVIDENCE_ITEMS: readonly EvidenceItem[] = [...WORKS]
  .map((work) => ({
    work,
    completeness: evidenceCompleteness(work),
    star: starFor(work),
  }))
  .sort((a, b) => b.completeness - a.completeness || a.work.title.localeCompare(b.work.title, "zh-CN"));

export const EVIDENCE_FACTS: readonly { label: string; value: string; href: string }[] = [
  { label: "SAP 后勤知识图谱", value: `${SAP_GRAPH_NODE_COUNT} 节点 / ${SAP_GRAPH_EDGE_COUNT} 边`, href: "/ai/sap-knowledge/nodes" },
  { label: "站内工具", value: `${TOOL_COUNT} 件纯前端工具`, href: "/tools" },
  { label: "作品证据条目", value: `${WORKS.reduce((s, w) => s + w.evidence.length, 0)} 条可核查证据`, href: "/ai/works" },
  { label: "学习与内容增长", value: "聚合报表公开可查", href: "/data" },
] as const;
