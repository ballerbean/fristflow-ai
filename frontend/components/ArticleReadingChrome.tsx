"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

interface HeadingItem {
  id: string;
}

/**
 * 文章详情页客户端阅读增强：
 * 1. 通过 Portal 挂载到 document.body 的视口顶部 2px 发丝阅读进度条（脱离 .u-enter transform 包含块）；
 * 2. 目录 Scroll Spy：随正文滚动自动高亮当前所在章节链接。
 */
export default function ArticleReadingChrome({ headings }: { headings: HeadingItem[] }) {
  const [mounted, setMounted] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const updateProgress = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      if (scrollable <= 0) {
        setProgress(0);
        return;
      }
      const ratio = Math.min(Math.max(window.scrollY / scrollable, 0), 1);
      setProgress(ratio);
    };

    updateProgress();
    window.addEventListener("scroll", updateProgress, { passive: true });
    window.addEventListener("resize", updateProgress, { passive: true });
    return () => {
      window.removeEventListener("scroll", updateProgress);
      window.removeEventListener("resize", updateProgress);
    };
  }, []);

  useEffect(() => {
    if (headings.length === 0) return;

    const ids = headings.map((h) => h.id);
    const setActiveId = (activeId: string | null) => {
      const links = document.querySelectorAll<HTMLAnchorElement>(
        ".article-toc-rail__link, .article-toc__link",
      );
      for (const link of links) {
        const href = link.getAttribute("href");
        const isCurrent = activeId !== null && href === `#${activeId}`;
        link.classList.toggle("is-active", isCurrent);
        if (isCurrent) {
          link.setAttribute("aria-current", "location");
        } else {
          link.removeAttribute("aria-current");
        }
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          setActiveId(visible[0].target.id);
        }
      },
      { rootMargin: "-88px 0px -65% 0px", threshold: 0 },
    );

    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
  }, [headings]);

  if (!mounted) return null;

  return createPortal(
    <div aria-hidden="true" className="reading-progress">
      <div
        className="reading-progress__bar"
        style={{ width: `${(progress * 100).toFixed(2)}%` }}
      />
    </div>,
    document.body,
  );
}
