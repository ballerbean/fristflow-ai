"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { INTERVIEW_MODULES, filterQuestions, parseStuckQuestionIds, pickQuestion } from "@/lib/interview";
import styles from "../tools.module.css";

const KEY = "fristflow-interview-stuck-v1";
export default function Interview() {
  const [module, setModule] = useState("全部");
  const [kind, setKind] = useState("全部");
  const [seed, setSeed] = useState(0);
  const [open, setOpen] = useState(false);
  const [stuck, setStuck] = useState<string[]>([]);
  useEffect(() => {
    try { const raw = localStorage.getItem(KEY); if (raw) setStuck(parseStuckQuestionIds(JSON.parse(raw) as unknown)); } catch { /* ignore */ }
    setSeed(Math.floor(Math.random() * 100000));
  }, []);
  const list = useMemo(() => filterQuestions(module, kind), [module, kind]);
  const q = pickQuestion(list, seed);
  function toggleStuck(id: string): void {
    const next = stuck.includes(id) ? stuck.filter((s) => s !== id) : [...stuck, id];
    setStuck(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
  }
  return (
    <section className={styles.section}>
      <div className={styles.chips} aria-label="模块筛选">
        {["全部", ...INTERVIEW_MODULES].map((m) => (
          <button key={m} type="button" className={`${styles.chip} ${module === m ? styles.chipActive : ""}`} onClick={() => { setModule(m); setOpen(false); }}>{m}</button>
        ))}
      </div>
      <div className={styles.chips} aria-label="类型筛选">
        {["全部", "概念", "场景", "排障"].map((k) => (
          <button key={k} type="button" className={`${styles.chip} ${kind === k ? styles.chipActive : ""}`} onClick={() => { setKind(k); setOpen(false); }}>{k}</button>
        ))}
      </div>
      <p className={styles.note}>共 {list.length} 题 · 本机已标记卡壳 {stuck.length} 题</p>
      {q ? (
        <div>
          <p className={styles.note}>{q.module} · {q.kind} · 难度 {q.difficulty}/3{stuck.includes(q.id) ? " · 已标记卡壳" : ""}</p>
          <h2 className={styles.sectionTitle}>{q.question}</h2>
          {open ? (
            <ul className={styles.toolList}>
              {q.points.map((p) => <li className={styles.toolItem} key={p}><div className={styles.toolLink}><span className={styles.toolDesc}>{p}</span></div></li>)}
            </ul>
          ) : null}
          <div className={styles.chips}>
            <button className={styles.chip} type="button" onClick={() => setOpen((v) => !v)}>{open ? "收起要点" : "看答题要点"}</button>
            <button className={styles.chip} type="button" onClick={() => { setSeed((s) => s + 1); setOpen(false); }}>下一题</button>
            <button className={styles.chip} type="button" onClick={() => toggleStuck(q.id)}>{stuck.includes(q.id) ? "取消卡壳标记" : "标记卡壳"}</button>
            {q.href ? <Link className={styles.chip} href={q.href}>概念页</Link> : null}
          </div>
        </div>
      ) : <p className={styles.lead}>该筛选下暂无题目。</p>}
    </section>
  );
}
