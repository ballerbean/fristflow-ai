"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  FLASHCARDS, MASTERY_LABELS, domainMastery, gradeCard, masterySummary,
  parseFlashcardProgress, sessionQueueIds, type ProgressMap,
} from "@/lib/flashcards";
import styles from "../tools.module.css";

const KEY = "fristflow-flashcards-v1";
/** 本地日期（不用 UTC，避免洛杉矶傍晚就跳到「明天」的队列）。 */
function today(): string {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function Flashcards() {
  const [progress, setProgress] = useState<ProgressMap>({});
  const [loaded, setLoaded] = useState(false);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  // 本次会话队列在载入时定格：评分后卡片到期日变明天、会离开实时队列，
  // 若队列随 progress 重算再 index+1，就会隔一张跳一张。
  const [queueIds, setQueueIds] = useState<string[]>([]);
  useEffect(() => {
    let initial: ProgressMap = {};
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) initial = parseFlashcardProgress(JSON.parse(raw) as unknown);
    } catch { /* 本地数据损坏则从零开始 */ }
    setProgress(initial);
    setQueueIds(sessionQueueIds(initial, today()));
    setLoaded(true);
  }, []);
  const queue = useMemo(
    () => queueIds.map((id) => FLASHCARDS.find((c) => c.id === id)).filter((c) => c !== undefined),
    [queueIds],
  );
  const card = queue[index];
  const summary = masterySummary(progress);
  function grade(g: "again" | "hard" | "good"): void {
    if (!card) return;
    const next = { ...progress, [card.id]: gradeCard(progress[card.id], g, today()) };
    setProgress(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* 隐私模式下仅内存 */ }
    setFlipped(false);
    setIndex((i) => i + 1);
  }
  if (!loaded) return <p className={styles.note}>正在读取本机复习进度…</p>;
  return (
    <section className={styles.section}>
      <p className={styles.sectionDescription}>
        共 {FLASHCARDS.length} 张 · 今日队列 {queue.length} 张 · {(Object.keys(MASTERY_LABELS) as (keyof typeof MASTERY_LABELS)[]).map((k) => `${MASTERY_LABELS[k]} ${summary[k]}`).join(" / ")}
      </p>
      {card && index < queue.length ? (
        <div>
          <p className={styles.note}>{card.domain} · 第 {index + 1} / {queue.length} 张{card.tcodes.length ? ` · ${card.tcodes.join(" / ")}` : ""}</p>
          <h2 className={styles.sectionTitle}>{card.front}</h2>
          {flipped ? (
            <div>
              <p className={styles.lead}>{card.back}</p>
              <p className={styles.note}>易错提示：{card.hint} · <Link href={card.href}>打开概念页</Link></p>
              <div className={styles.chips}>
                <button className={styles.chip} type="button" onClick={() => grade("again")}>忘了</button>
                <button className={styles.chip} type="button" onClick={() => grade("hard")}>想起但卡</button>
                <button className={styles.chip} type="button" onClick={() => grade("good")}>顺畅</button>
              </div>
            </div>
          ) : (
            <div className={styles.chips}><button className={styles.chip} type="button" onClick={() => setFlipped(true)}>翻面看答案</button></div>
          )}
        </div>
      ) : (
        <p className={styles.lead}>今日队列已完成。明天到期卡会自动排进来；也可以去 <Link href="/tools/interview">面试题库</Link> 练表达。</p>
      )}
      <h3 className={styles.sectionTitle}>各域掌握率（本机）</h3>
      <ul className={styles.toolList}>
        {domainMastery(progress).map((d) => (
          <li className={styles.toolItem} key={d.domain}>
            <div className={styles.toolLink}>
              <span className={styles.toolName}>{d.domain}</span>
              <span className={styles.toolMeta}>{d.mastered}/{d.total} · {d.rate}%</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
