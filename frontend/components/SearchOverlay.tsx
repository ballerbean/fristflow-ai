"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  searchStaticEntries,
  type SearchEntry,
} from "@/lib/search-index";

interface ApiArticle {
  title: string;
  slug: string;
  category: string;
  summary: string;
  tags?: { name: string }[];
}

interface Props {
  open: boolean;
  initialQuery: string;
  onClose: () => void;
}

/**
 * 全站搜索浮层：输入即搜（后端公开搜索 API），后端不可达时降级到静态索引。
 * 键盘：↑↓ 选择、Enter 打开、Esc 关闭；移动端全屏纸面。
 */
export default function SearchOverlay({ open, initialQuery, onClose }: Props) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchEntry[]>([]);
  const [active, setActive] = useState(0);
  const [degraded, setDegraded] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setActive(0);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(timer);
    };
  }, [open, initialQuery]);

  useEffect(() => {
    if (!open) return;
    const keyword = query.trim();
    if (!keyword) {
      setResults([]);
      setDegraded(false);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const staticHits = searchStaticEntries(keyword);
      try {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(keyword)}&page_size=8`,
          { signal: controller.signal, headers: { Accept: "application/json" } },
        );
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { items?: ApiArticle[] };
        const apiHits: SearchEntry[] = (data.items ?? []).map((item) => ({
          title: item.title,
          href: `/${item.category}/${encodeURIComponent(item.slug)}`,
          summary: item.summary ?? "",
          tags: (item.tags ?? []).map((tag) => tag.name),
          kind: "文章",
        }));
        const seen = new Set(apiHits.map((hit) => hit.href));
        setResults([
          ...apiHits,
          ...staticHits.filter((hit) => !seen.has(hit.href)),
        ].slice(0, 10));
        setDegraded(false);
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
        setResults(staticHits);
        setDegraded(true);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setActive(0);
        }
      }
    }, 200);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, query]);

  useEffect(() => {
    listRef.current
      ?.querySelector(`#search-option-${active}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const go = useCallback(
    (entry: SearchEntry) => {
      onClose();
      router.push(entry.href);
    },
    [onClose, router],
  );

  if (!open) return null;

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((value) => Math.min(value + 1, results.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((value) => Math.max(value - 1, 0));
    } else if (event.key === "Enter" && results[active]) {
      event.preventDefault();
      go(results[active]);
    }
  };

  return (
    <div className="search-overlay" role="presentation" onMouseDown={onClose}>
      <div
        aria-label="站内搜索"
        aria-modal="true"
        className="search-overlay__panel"
        onKeyDown={onKeyDown}
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="search-overlay__head">
          <span className="search-overlay__latin">SEARCH</span>
          <button
            aria-label="关闭搜索"
            className="search-overlay__close"
            onClick={onClose}
            type="button"
          >
            关闭 Esc
          </button>
        </div>
        <input
          aria-activedescendant={
            results[active] ? `search-option-${active}` : undefined
          }
          aria-controls="search-overlay-list"
          aria-expanded={results.length > 0}
          aria-label="搜索关键词"
          autoComplete="off"
          className="search-overlay__input"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索标题、摘要、标签…"
          ref={inputRef}
          role="combobox"
          type="search"
          value={query}
        />
        {query.trim() && (
          <p aria-live="polite" className="search-overlay__status">
            {loading
              ? "搜索中…"
              : results.length > 0
                ? `${results.length} 条结果${degraded ? "（后端不可达，仅站内固定页）" : ""}`
                : "没有匹配结果，换个关键词试试"}
          </p>
        )}
        <ul
          className="search-overlay__list"
          id="search-overlay-list"
          ref={listRef}
          role="listbox"
        >
          {results.map((entry, index) => (
            <li
              aria-selected={index === active}
              className={`search-overlay__item${index === active ? " is-active" : ""}`}
              id={`search-option-${index}`}
              key={entry.href}
              onClick={() => go(entry)}
              onMouseEnter={() => setActive(index)}
              role="option"
            >
              <span className="search-overlay__kind">{entry.kind}</span>
              <span className="search-overlay__body">
                <span className="search-overlay__title">{entry.title}</span>
                {entry.summary && (
                  <span className="search-overlay__summary">{entry.summary}</span>
                )}
              </span>
              <span aria-hidden="true" className="search-overlay__arrow">
                →
              </span>
            </li>
          ))}
        </ul>
        <p className="search-overlay__foot">
          ↑↓ 选择 · Enter 打开 ·{" "}
          <a href={`/search?q=${encodeURIComponent(query.trim())}`}>
            在搜索页查看全部
          </a>
        </p>
      </div>
    </div>
  );
}
