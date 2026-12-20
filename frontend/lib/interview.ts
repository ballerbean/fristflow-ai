import { SAP_GRAPH_NODES, sapGraphDomainLabel, sapGraphNodeHref } from "@/lib/sap-graph";

/**
 * 面试题库 v1：由图谱节点派生概念题（每节点 1 题）+ 手工场景/排障题。
 * 参考要点只给答题框架与通用知识，不编造项目经历。
 */
export type InterviewKind = "概念" | "场景" | "排障";
export interface InterviewQuestion {
  id: string; question: string; points: readonly string[];
  module: string; kind: InterviewKind; difficulty: 1 | 2 | 3; href?: string;
}
const nodeQuestions: InterviewQuestion[] = SAP_GRAPH_NODES.map((n) => ({
  id: `node-${n.id}`,
  question: `讲讲「${n.label}」：它解决什么问题、和上下游怎么衔接、现场最容易踩什么坑？`,
  points: [n.description, n.tip, n.tcodes.length ? `常用入口：${n.tcodes.join(" / ")}` : "无单一事务码入口，从流程上下游进入。"],
  module: sapGraphDomainLabel(n.domain),
  kind: "概念" as const,
  difficulty: n.level,
  href: sapGraphNodeHref(n.id),
}));
const scenarioQuestions: InterviewQuestion[] = [
  { id: "sc-1", question: "收货时系统报「移动类型不允许」或库存地点不允许，你的排查顺序？", points: ["先看报错消息号与长文本定位配置层", "查移动类型与库存地点的允许组合", "再查物料视图与工厂/库存地点扩展", "最后看权限与期间是否打开"], module: "库存管理", kind: "排障", difficulty: 2 },
  { id: "sc-2", question: "PO 价格带不出来，你查哪几处？", points: ["采购信息记录是否存在且在有效期", "条件记录层级与定价过程", "物料/供应商主数据采购视图", "手工价是否被条件类型控制拦截"], module: "采购 P2P", kind: "排障", difficulty: 2 },
  { id: "sc-3", question: "设计一个外围系统推 SAP 建单的接口，你如何防重复建单？", points: ["外部单号作业务键唯一索引", "重复推送返回已建单号", "响应不带业务键时禁止自动重试", "异常池 + 日终对账兜底"], module: "跨模块集成", kind: "场景", difficulty: 3 },
  { id: "sc-4", question: "发票校验出现价格差异，业务说应该放行，你怎么处理？", points: ["先分清价格差异还是数量差异", "看容差配置与冻结原因", "核对 PO 价、收货量、发票量三方", "放行走审批与留痕，不直接改配置绕过"], module: "发票与定价", kind: "场景", difficulty: 2 },
  { id: "sc-5", question: "AI 在 SAP 后勤里能落地什么？举一个你做过或可验证的例子。", points: ["选高频、规则明确、可核查的场景", "数据先脱敏，示例用虚构数据", "输出要能被业务复核，不黑箱", "用站内工具/报表作证据演示"], module: "AI 应用", kind: "场景", difficulty: 2 },
  { id: "sc-6", question: "库存账实不符，你如何系统排查而不是直接调账？", points: ["先冻结相关移动，核对物料凭证流水", "分清数量差、价值差、地点差", "查未清的收货/发货与在途", "盘点差异走审批，复盘根因再调账"], module: "库存管理", kind: "排障", difficulty: 3 },
];
export const INTERVIEW_QUESTIONS: readonly InterviewQuestion[] = [...nodeQuestions, ...scenarioQuestions];
export const INTERVIEW_MODULES: readonly string[] = [...new Set(INTERVIEW_QUESTIONS.map((q) => q.module))];
export function filterQuestions(module: string, kind: string): InterviewQuestion[] {
  return INTERVIEW_QUESTIONS.filter((q) => (module === "全部" || q.module === module) && (kind === "全部" || q.kind === kind));
}
/** 确定性伪随机抽题（seed 注入便于测试）。 */
export function pickQuestion(list: readonly InterviewQuestion[], seed: number): InterviewQuestion | undefined {
  if (list.length === 0) return undefined;
  if (!Number.isFinite(seed)) return list[0];
  return list[Math.abs(Math.floor(seed)) % list.length];
}
/** 清洗 localStorage 里的卡壳标记：非数组回落空，去重并丢弃已不存在的题 id。 */
export function parseStuckQuestionIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const known = new Set(INTERVIEW_QUESTIONS.map((q) => q.id));
  return [...new Set(raw.filter((v): v is string => typeof v === "string" && known.has(v)))];
}
