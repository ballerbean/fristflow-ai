"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ATLAS_CATEGORIES,
  ATLAS_LEVELS,
  ATLAS_PROMPTS,
  atlasCategory,
  atlasCountByCat,
  type AtlasPrompt,
} from "@/lib/prompt-atlas/data";
import PromptCopy from "../prompt-copy";
import styles from "./page.module.css";

/** 「全部」用哨兵值表示，避免与任何分类 id / 难度名冲突。 */
const ALL = "all";
const ALL_LABEL = "全部";
const PLACEHOLDER = "搜索标题、摘要、正文或标签";

/** 只读取用的最小接口：useSearchParams 返回的是只读类型，不能当 URLSearchParams 传。 */
type QueryReader = {
  get(name: string): string | null;
  toString(): string;
};

function initialCat(params: QueryReader): string {
  const raw = params.get("cat");
  return raw !== null && ATLAS_CATEGORIES.some((cat) => cat.id === raw) ? raw : ALL;
}

function initialLevel(params: QueryReader): string {
  const raw = params.get("level");
  return raw !== null && (ATLAS_LEVELS as readonly string[]).includes(raw) ? raw : ALL;
}

/** 关键词命中标题、摘要、正文或标签任一即可（大小写不敏感）。 */
function matches(prompt: AtlasPrompt, cat: string, level: string, needle: string): boolean {
  if (cat !== ALL && prompt.cat !== cat) return false;
  if (level !== ALL && prompt.level !== level) return false;
  if (needle === "") return true;
  const haystack = [prompt.id, prompt.title, prompt.summary, prompt.prompt, ...prompt.tags]
    .join("\n")
    .toLowerCase();
  return haystack.includes(needle);
}

/** 难度分布：数据是只读常量，与 Z1 概览页的条数口径一致。 */
const LEVEL_COUNTS: Record<string, number> = Object.fromEntries(
  ATLAS_LEVELS.map((level) => [level, ATLAS_PROMPTS.filter((p) => p.level === level).length]),
);

function Browser({ params }: { params: QueryReader }) {
  const [cat, setCat] = useState<string>(() => initialCat(params));
  const [level, setLevel] = useState<string>(() => initialLevel(params));
  const [rawQuery, setRawQuery] = useState<string>(() => params.get("q") ?? "");
  const [openId, setOpenId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const needle = rawQuery.trim().toLowerCase();
  const hits = useMemo(
    () => ATLAS_PROMPTS.filter((prompt) => matches(prompt, cat, level, needle)),
    [cat, level, needle],
  );
  const filtered = cat !== ALL || level !== ALL || needle !== "";

  // 「/」聚焦搜索框（沿用原站习惯）：输入态与编辑区不劫持按键
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) {
          return;
        }
      }
      event.preventDefault();
      inputRef.current?.focus();
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function clearFilters(): void {
    setCat(ALL);
    setLevel(ALL);
    setRawQuery("");
  }

  return (
    <div className={styles.browser}>
      <div className={styles.searchRow}>
        <label className="sr-only" htmlFor="atlas-search">
          {PLACEHOLDER}
        </label>
        <input
          className={styles.search}
          id="atlas-search"
          onChange={(event) => setRawQuery(event.target.value)}
          placeholder={PLACEHOLDER}
          ref={inputRef}
          type="search"
          value={rawQuery}
        />
        <span className={`u-meta ${styles.hits}`}>命中 {hits.length} 条</span>
      </div>

      <div aria-labelledby="atlas-cat-label" className={styles.filterGroup} role="group">
        <p className={`u-label-cjk ${styles.groupLabel}`} id="atlas-cat-label">
          分类
        </p>
        <button
          aria-pressed={cat === ALL}
          className={cat === ALL ? styles.chipActive : styles.chip}
          onClick={() => setCat(ALL)}
          type="button"
        >
          {ALL_LABEL}
          <span className={styles.chipCount}>{ATLAS_PROMPTS.length}</span>
        </button>
        {ATLAS_CATEGORIES.map((item) => (
          <button
            aria-pressed={cat === item.id}
            className={cat === item.id ? styles.chipActive : styles.chip}
            key={item.id}
            onClick={() => setCat(item.id)}
            type="button"
          >
            {item.name}
            <span className={styles.chipCount}>{atlasCountByCat(item.id)}</span>
          </button>
        ))}
      </div>

      <div aria-labelledby="atlas-level-label" className={styles.filterGroup} role="group">
        <p className={`u-label-cjk ${styles.groupLabel}`} id="atlas-level-label">
          难度
        </p>
        <button
          aria-pressed={level === ALL}
          className={level === ALL ? styles.chipActive : styles.chip}
          onClick={() => setLevel(ALL)}
          type="button"
        >
          {ALL_LABEL}
          <span className={styles.chipCount}>{ATLAS_PROMPTS.length}</span>
        </button>
        {ATLAS_LEVELS.map((item) => (
          <button
            aria-pressed={level === item}
            className={level === item ? styles.chipActive : styles.chip}
            key={item}
            onClick={() => setLevel(item)}
            type="button"
          >
            {item}
            <span className={styles.chipCount}>{LEVEL_COUNTS[item]}</span>
          </button>
        ))}
      </div>

      {hits.length > 0 ? (
        <ul className={styles.list}>
          {hits.map((prompt) => {
            const category = atlasCategory(prompt.cat);
            return (
              <li className={styles.row} key={prompt.id}>
                <button
                  aria-expanded={openId === prompt.id}
                  className={styles.rowLink}
                  onClick={() => setOpenId(openId === prompt.id ? null : prompt.id)}
                  type="button"
                >
                  <span className={`u-meta ${styles.rowId}`}>{prompt.id}</span>
                  <span className={styles.rowContent}>
                    <span className={styles.rowTitle}>{prompt.title}</span>
                    <span className={styles.rowSummary}>{prompt.summary}</span>
                  </span>
                  <span className={styles.rowAside}>
                    <span className={styles.rowCategory}>{category?.name ?? prompt.cat}</span>
                    <span className={styles.rowLevel}>{openId === prompt.id ? "收起" : "查看"}</span>
                  </span>
                </button>
                {openId === prompt.id && (
                  <div className={styles.promptBody}>
                    <div className={styles.copyBar}><PromptCopy text={prompt.prompt} /></div>
                    <pre className={styles.promptText}>{prompt.prompt}</pre>
                    <p className={styles.promptTip}>心法：{prompt.tip}</p>
                    <Link className={styles.promptDetail} href={`/prompt-atlas/${prompt.id}`}>打开详情页 →</Link>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className={styles.empty}>
          <p className={styles.emptyText}>没有匹配的馆藏。</p>
          {filtered && (
            <button className={styles.clear} onClick={clearFilters} type="button">
              清除筛选 <span aria-hidden="true">→</span>
            </button>
          )}
        </div>
      )}

      <nav aria-label="提示词档案馆" className={styles.back}>
        <Link className="back-link" href="/prompt-atlas">
          <span aria-hidden="true">←</span> 返回档案馆
        </Link>
      </nav>
    </div>
  );
}

/**
 * 外层只做一件事：把 URL 查询串当作重挂载的 key。
 * 从 Z1 分类卡再次进入书架（?cat= 变化）时组件已挂载、初读不会再跑，
 * 换 key 强制重建才能按新链接的初始值显示筛选。
 */
export default function LibraryBrowser() {
  const searchParams = useSearchParams();
  return <Browser key={searchParams.toString()} params={searchParams} />;
}
