import { SAP_GRAPH_NODES, sapGraphDomainLabel, sapGraphNodeHref } from "@/lib/sap-graph";

/**
 * 闪卡间隔复习 + 图谱四态掌握度（本地版）。
 * 卡组由图谱节点派生（概念 -> 一句话 + 易错提示），不另写一份文案；
 * 排期用 SM-2 简化版：答对间隔 1->3->7->16->35 天递增，答错重置为 1 天。
 * 全部进度只存浏览器 localStorage，公开页不展示个人盲区明细。
 */
export type MasteryState = "unseen" | "learning" | "mastered" | "teachable";
export const MASTERY_LABELS: Record<MasteryState, string> = {
  unseen: "未学", learning: "学习中", mastered: "已掌握", teachable: "能讲授",
};
export interface Flashcard {
  id: string; front: string; back: string; hint: string;
  domain: string; href: string; tcodes: readonly string[];
}
export interface CardProgress {
  /** 连续答对次数 */ streak: number;
  /** 下次到期日 YYYY-MM-DD */ due: string;
  mastery: MasteryState;
  reviews: number; lapses: number;
}
export type ProgressMap = Record<string, CardProgress>;

export const FLASHCARDS: readonly Flashcard[] = SAP_GRAPH_NODES.map((n) => ({
  id: n.id,
  front: `${n.label}（${n.en}）是什么？在后勤流程里管什么？`,
  back: n.description,
  hint: n.tip,
  domain: sapGraphDomainLabel(n.domain),
  href: sapGraphNodeHref(n.id),
  tcodes: n.tcodes,
}));

const INTERVALS = [1, 3, 7, 16, 35, 75] as const;
const MASTERY_STATES: readonly MasteryState[] = ["unseen", "learning", "mastered", "teachable"];
/** 真实存在的 YYYY-MM-DD（拒绝 2026-02-30 这类会被 Date 静默滚动的日期）。 */
export function isValidISODate(iso: unknown): iso is string {
  if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}
function assertISODate(iso: string): void {
  if (!isValidISODate(iso)) throw new RangeError(`日期必须是真实的 YYYY-MM-DD：${iso}`);
}
export function addDays(iso: string, days: number): string {
  assertISODate(iso);
  if (!Number.isInteger(days)) throw new RangeError(`天数必须是整数：${days}`);
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function nonNegInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}
function masteryFromStreak(streak: number): MasteryState {
  return streak >= 4 ? "teachable" : streak >= 2 ? "mastered" : streak >= 1 ? "learning" : "unseen";
}
/**
 * 清洗一条进度（localStorage 可能是旧版/手改/损坏数据）：
 * 字段类型不对、due 不是真实日期则整条丢弃（卡片回到未学，不会永久消失）；
 * mastery 非法时按 streak 推导，计数钳制为非负整数。
 */
export function sanitizeCardProgress(raw: unknown): CardProgress | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (!isValidISODate(r.due)) return undefined;
  const streak = nonNegInt(r.streak);
  const mastery = MASTERY_STATES.includes(r.mastery as MasteryState)
    ? (r.mastery as MasteryState)
    : masteryFromStreak(streak);
  return { streak, due: r.due, mastery, reviews: nonNegInt(r.reviews), lapses: nonNegInt(r.lapses) };
}
/** 解析 localStorage 原文对象：只保留现存卡片 id，未知 id 与坏条目丢弃。 */
export function parseFlashcardProgress(raw: unknown): ProgressMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const known = new Set(FLASHCARDS.map((c) => c.id));
  const out: ProgressMap = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!known.has(id)) continue;
    const clean = sanitizeCardProgress(value);
    if (clean) out[id] = clean;
  }
  return out;
}
/** 评分：again=忘了 / hard=想起但卡 / good=顺畅。返回新进度（纯函数）。 */
export function gradeCard(prev: CardProgress | undefined, grade: "again" | "hard" | "good", today: string): CardProgress {
  assertISODate(today);
  const base: CardProgress = sanitizeCardProgress(prev) ?? { streak: 0, due: today, mastery: "unseen", reviews: 0, lapses: 0 };
  if (grade === "again") {
    return { streak: 0, due: addDays(today, 1), mastery: "learning", reviews: base.reviews + 1, lapses: base.lapses + 1 };
  }
  const streak = grade === "good" ? base.streak + 1 : Math.max(1, base.streak);
  const interval = INTERVALS[Math.min(streak - 1, INTERVALS.length - 1)] ?? 1;
  const mastery: MasteryState = streak >= 4 ? "teachable" : streak >= 2 ? "mastered" : "learning";
  return { streak, due: addDays(today, grade === "hard" ? Math.max(1, Math.floor(interval / 2)) : interval), mastery, reviews: base.reviews + 1, lapses: base.lapses };
}
/** 今日队列：到期卡优先（按到期日），再补未学新卡，限量。 */
export function dueQueue(progress: ProgressMap, today: string, limit = 20): Flashcard[] {
  assertISODate(today);
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  const clean = parseFlashcardProgress(progress);
  const order = new Map(FLASHCARDS.map((c, i) => [c.id, i]));
  const due = FLASHCARDS.filter((c) => clean[c.id] && clean[c.id]!.due <= today)
    .sort((a, b) => clean[a.id]!.due.localeCompare(clean[b.id]!.due) || (order.get(a.id)! - order.get(b.id)!));
  const fresh = FLASHCARDS.filter((c) => !clean[c.id]);
  return [...due, ...fresh].slice(0, cap);
}
/**
 * 本次会话队列（id 快照）：载入时定格，评分过程中不再重算。
 * 若每评一张就重算 dueQueue，刚评的卡因到期日变明天离开队列、
 * 后面所有卡前移一位，再 index+1 就会隔一张跳一张。
 */
export function sessionQueueIds(progress: ProgressMap, today: string): string[] {
  return dueQueue(progress, today, FLASHCARDS.length).map((c) => c.id);
}
export function masterySummary(progress: ProgressMap): Record<MasteryState, number> {
  const out: Record<MasteryState, number> = { unseen: 0, learning: 0, mastered: 0, teachable: 0 };
  const clean = parseFlashcardProgress(progress);
  for (const c of FLASHCARDS) out[clean[c.id]?.mastery ?? "unseen"] += 1;
  return out;
}
/** 各域掌握率（已掌握+能讲授占比），供本地自查，不公开盲区名单。 */
export function domainMastery(progress: ProgressMap): { domain: string; total: number; mastered: number; rate: number }[] {
  const clean = parseFlashcardProgress(progress);
  const map = new Map<string, { total: number; mastered: number }>();
  for (const c of FLASHCARDS) {
    const e = map.get(c.domain) ?? { total: 0, mastered: 0 };
    e.total += 1;
    const m = clean[c.id]?.mastery;
    if (m === "mastered" || m === "teachable") e.mastered += 1;
    map.set(c.domain, e);
  }
  return [...map].map(([domain, e]) => ({ domain, ...e, rate: e.total ? Math.round((e.mastered / e.total) * 100) : 0 }));
}
