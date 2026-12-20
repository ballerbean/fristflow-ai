"use client";

import { useEffect, useMemo, useState } from "react";
import { copyText } from "@/lib/clipboard";
import {
  parseTcodeFavorites,
  searchTcodes,
  TCODE_MODULES,
  TCODES,
  type TcodeModule,
} from "@/lib/tcodes";
import styles from "../tools.module.css";

type ModuleFilter = TcodeModule | "ALL" | "FAVORITES";

const FAVORITES_KEY = "fristflow-tools-tcode-favorites";

const FILTERS: readonly { id: ModuleFilter; label: string }[] = [
  { id: "ALL", label: "全部" },
  ...TCODE_MODULES.map((m) => ({ id: m.id as ModuleFilter, label: m.label })),
  { id: "FAVORITES", label: "★ 收藏" },
];

/** 收藏只存本机 localStorage；读取失败（隐私模式等）时静默降级为空。 */
function loadFavorites(): string[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    return parseTcodeFavorites(raw ? (JSON.parse(raw) as unknown) : []);
  } catch {
    return [];
  }
}

export default function TcodeSearch() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ModuleFilter>("ALL");
  const [favorites, setFavorites] = useState<readonly string[]>([]);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // 收藏在挂载后读取，避免服务端/客户端首帧不一致。
  useEffect(() => {
    setFavorites(loadFavorites());
  }, []);

  const results = useMemo(() => {
    if (filter === "FAVORITES") {
      const favSet = new Set(favorites);
      return searchTcodes(query, "ALL").filter((entry) => favSet.has(entry.code));
    }
    return searchTcodes(query, filter);
  }, [query, filter, favorites]);

  const toggleFavorite = (code: string) => {
    setFavorites((prev) => {
      const next = prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code];
      try {
        window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
      } catch {
        // 存不下也不影响本次使用。
      }
      return next;
    });
  };

  const copyCode = async (code: string) => {
    if (await copyText(code)) {
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode((current) => (current === code ? null : current)), 1600);
    }
  };

  return (
    <>
      <div className={styles.searchRow}>
        <input
          aria-label="搜索 T-Code"
          autoComplete="off"
          className={styles.search}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜事务码 / 中文 / 英文 / 用途，如 ME21N、采购订单、invoice"
          type="search"
          value={query}
        />
        <span aria-live="polite" className={styles.hits}>
          {results.length} / {TCODES.length} 条
        </span>
      </div>

      <div aria-label="按模块筛选" className={styles.chips} role="group">
        {FILTERS.map((item) => (
          <button
            aria-pressed={filter === item.id}
            className={`${styles.chip} ${filter === item.id ? styles.chipActive : ""}`}
            key={item.id}
            onClick={() => setFilter(item.id)}
            type="button"
          >
            {item.label}
            {item.id === "FAVORITES" && favorites.length > 0 ? ` ${favorites.length}` : ""}
          </button>
        ))}
      </div>

      {results.length === 0 ? (
        <p className={styles.empty}>
          {filter === "FAVORITES" && favorites.length === 0
            ? "还没有收藏。点条目右侧的「收藏」，常用的事务码会留在这里（只存本机浏览器）。"
            : "没有命中的条目。换个关键词试试：事务码片段、中文名或英文名都可以。"}
        </p>
      ) : (
        <ul aria-label="T-Code 列表" className={styles.tcodeList}>
          {results.map((entry) => {
            const isFavorite = favorites.includes(entry.code);
            return (
              <li className={styles.tcodeItem} key={entry.code}>
                <span className={styles.tcodeCode}>{entry.code}</span>
                <span className={styles.tcodeName}>
                  {entry.nameZh}
                  <span className={styles.tcodeNameEn}>
                    {entry.module} · {entry.nameEn}
                  </span>
                </span>
                <span className={styles.tcodeActions}>
                  <button
                    aria-label={`复制 ${entry.code}`}
                    className={styles.iconButton}
                    onClick={() => void copyCode(entry.code)}
                    type="button"
                  >
                    {copiedCode === entry.code ? "已复制" : "复制"}
                  </button>
                  <button
                    aria-label={`${isFavorite ? "取消收藏" : "收藏"} ${entry.code}`}
                    aria-pressed={isFavorite}
                    className={`${styles.iconButton} ${isFavorite ? styles.favActive : ""}`}
                    onClick={() => toggleFavorite(entry.code)}
                    type="button"
                  >
                    {isFavorite ? "★ 已收藏" : "☆ 收藏"}
                  </button>
                </span>
                <span className={styles.tcodeUsage}>{entry.usage}</span>
                {entry.confusion && (
                  <span className={styles.tcodeConfusion}>易混：{entry.confusion}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
