import { WORKS } from "@/lib/works";
import { X_PICKS } from "@/lib/x-picks";
import { SAP_KNOWLEDGE } from "@/lib/sap-knowledge";
import { SAP_GRAPH_EDGES, SAP_GRAPH_NODES } from "@/lib/sap-graph";
import { TOOL_COUNT } from "@/lib/tools-registry";

/**
 * 报表地基（R1）：内容快照 + 学习聚合数据。
 *
 * 口径（诚实优先，不编造历史）：
 * - 当前计数一律从各 lib 真实派生，内容增删后报表自动跟随；
 * - 历史锚点只有图谱节点数是已知事实（41 → 47 → 55），
 *   其余计数没有历史记录，以当前值占位并标 estimated，
 *   页面上必须注明「锚点估算」，不得当精确历史展示；
 * - 学习数据只放聚合数字（连续天数、课次、轮转篇数），
 *   不放明细、盲区或个人记录，公开页可直接用。
 * 后续每周追加一条真实快照到 SNAPSHOT_ANCHORS 即可，
 * 增长曲线会随时间自然变厚。
 */
export interface Snapshot {
  /** 快照日期 YYYY-MM-DD */
  date: string;
  works: number;
  xPicks: number;
  sapKnowledge: number;
  graphNodes: number;
  graphEdges: number;
  /** 图谱概念页数，与节点一一对应 */
  concepts: number;
  /** 站内工具数；工具箱未落地前为 0，落地后在此接入真实计数 */
  tools: number;
  /** true = 除已知锚点外其余计数为当前值占位的估算 */
  estimated?: boolean;
  note?: string;
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

/** 真实存在的 YYYY-MM-DD（拒绝 2026-02-30 这类会被 Date 静默滚动的日期）。 */
export function isValidISODate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** 当前快照：全部计数从内容 lib 真实派生。 */
export function currentSnapshot(date: string = todayISO()): Snapshot {
  if (!isValidISODate(date)) throw new RangeError(`快照日期必须是真实的 YYYY-MM-DD：${date}`);
  return {
    date,
    works: WORKS.length,
    xPicks: X_PICKS.length,
    sapKnowledge: SAP_KNOWLEDGE.length,
    graphNodes: SAP_GRAPH_NODES.length,
    graphEdges: SAP_GRAPH_EDGES.length,
    concepts: SAP_GRAPH_NODES.length,
    tools: TOOL_COUNT, // 工具箱注册表派生
  };
}

/**
 * 2026-12-19 当日计数，冻结为字面量：锚点是历史事实，
 * 不能随内容增删被 currentSnapshot 重新派生而漂移
 * （否则「当日真实值」会在内容更新后悄悄变成假历史）。
 * 之后追加新锚点时同样写死当日数字，不要 spread 当前快照。
 */
const FROZEN_2026_12_19 = {
  works: 6,
  xPicks: 12,
  sapKnowledge: 18,
  graphNodes: 55,
  graphEdges: 107,
  concepts: 55,
  tools: 7,
} as const;

/**
 * 历史锚点。图谱节点数是已知里程碑：
 * 2026-12-15 为 41 节点，12-16 增至 47，12-19 WM/EWM 落地后 55 节点 / 107 边。
 * 其余计数无历史记录，用 12-19 冻结值占位并标 estimated。
 */
export const SNAPSHOT_ANCHORS: readonly Snapshot[] = [
  {
    ...FROZEN_2026_12_19,
    date: "2026-12-15",
    graphNodes: 41,
    concepts: 41,
    estimated: true,
    note: "图谱 41 节点为已知锚点；其余计数无历史记录，以 12-19 冻结值占位（估算）",
  },
  {
    ...FROZEN_2026_12_19,
    date: "2026-12-16",
    graphNodes: 47,
    concepts: 47,
    estimated: true,
    note: "图谱 47 节点为已知锚点；其余计数无历史记录，以 12-19 冻结值占位（估算）",
  },
  {
    ...FROZEN_2026_12_19,
    date: "2026-12-19",
    estimated: false,
    note: "WM/EWM 节点落地，图谱 55 节点 / 107 边，全部计数为当日真实值",
  },
];

/**
 * 全部快照（锚点 + 当前），按日期升序；同日以当前真实计数为准。
 * 日期推进后自动多一个点，无需改代码。
 */
export function allSnapshots(today: string = todayISO()): Snapshot[] {
  const byDate = new Map<string, Snapshot>();
  for (const anchor of SNAPSHOT_ANCHORS) byDate.set(anchor.date, anchor);
  const lastAnchorDate = SNAPSHOT_ANCHORS[SNAPSHOT_ANCHORS.length - 1]!.date;
  // 日期无效或早于最后锚点（时钟回拨/误传）时只回锚点：
  // 把当前计数安到过去日期上等于编造历史。
  if (!isValidISODate(today) || today < lastAnchorDate) {
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
  const current = currentSnapshot(today);
  const existing = byDate.get(today);
  byDate.set(today, existing ? { ...current, note: existing.note } : current);
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * 内容总量：作品 + X 精选 + SAP 知识 + 图谱节点（概念页）+ 工具。
 * concepts 与 graphNodes 一一对应，只计一次，避免重复计数；
 * graphEdges 是关系数，不计入内容条数。
 */
export function totalContent(snapshot: Snapshot): number {
  return (
    snapshot.works +
    snapshot.xPicks +
    snapshot.sapKnowledge +
    snapshot.graphNodes +
    snapshot.tools
  );
}

/** 日期加减（UTC，避免时区漂移），输入输出均为 YYYY-MM-DD。 */
export function addDaysISO(date: string, days: number): string {
  if (!isValidISODate(date)) throw new RangeError(`日期必须是真实的 YYYY-MM-DD：${date}`);
  if (!Number.isInteger(days)) throw new RangeError(`天数必须是整数：${days}`);
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

/**
 * 学习聚合数据（R2/R7）：晨报自 2026-12-13 起每日一期，
 * 每期含 SAP 深读一篇、《新概念英语第一册》一课、11 本书体系一节。
 * 只存聚合数字，更新时改这里的常量即可。
 */
export const LEARNING = {
  /** 数据截至日期 */
  asOf: "2026-12-19",
  briefing: {
    startDate: "2026-12-13",
    /** 2026-12-13 至 12-19 连续 7 天未断 */
    streakDays: 7,
    totalDays: 7,
  },
  english: {
    /** 《新概念英语第一册》已学至第 97 课，全册 144 课，每日一课 */
    doneLessons: 97,
    totalLessons: 144,
    lessonsPerDay: 1,
  },
  /**
   * SAP 深读模块轮转 MM → WM → QM → SD，共 7 期；
   * 已知 2026-12-19 为 QM，按轮转顺序回推各模块篇数。
   */
  sapRotation: [
    { module: "MM", count: 2 },
    { module: "WM", count: 2 },
    { module: "QM", count: 2 },
    { module: "SD", count: 1 },
  ] as readonly { module: string; count: number }[],
  books: {
    /** 11 本书阅读体系，每日一节；只秀进度标记，不秀逐本明细 */
    totalBooks: 11,
    cursorDone: "goal-05",
    cursorNext: "cc-01",
  },
} as const;

/** 英语剩余课次。 */
export function englishRemaining(): number {
  return LEARNING.english.totalLessons - LEARNING.english.doneLessons;
}

/** 按每日一课推算的学完日期（最后一课当天）。 */
export function englishFinishDate(): string {
  const days = Math.ceil(englishRemaining() / LEARNING.english.lessonsPerDay);
  return addDaysISO(LEARNING.asOf, days);
}

export interface HeatmapDay {
  date: string;
  /** 当日学习单元数：晨报日 = SAP 深读 + 英语 + 读书 = 3；无记录为 0 */
  count: number;
}

/**
 * 近 N 天学习热力图数据（默认 90 天，截至 LEARNING.asOf）。
 * 晨报开始日之前无记录，count 为 0 只代表「无记录」，不代表未学习，
 * 页面文案须注明。
 */
export function heatmapDays(
  endDate: string = LEARNING.asOf,
  days: number = 90,
): HeatmapDay[] {
  const count = Number.isFinite(days) ? Math.min(366, Math.max(0, Math.floor(days))) : 0;
  if (count === 0) return [];
  const start = addDaysISO(endDate, -(count - 1));
  return Array.from({ length: count }, (_, index) => {
    const date = addDaysISO(start, index);
    const active =
      date >= LEARNING.briefing.startDate && date <= LEARNING.asOf;
    return { date, count: active ? 3 : 0 };
  });
}
