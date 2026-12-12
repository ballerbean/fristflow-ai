"use client";

/* 文章回顶部（#7）：滚动超过一屏后出现发丝线按钮，44×44；
   reduced-motion 时直达顶部（behavior: auto），不做平滑滚动。 */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

const SHOW_AFTER_PX = 600;

export default function BackToTop() {
  const [visible, setVisible] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > SHOW_AFTER_PX);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const toTop = () => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  };

  if (!mounted) return null;

  /* Portal 到 body：页面转场 transform 会成为 fixed 的包含块（同阅读进度条处理） */
  return createPortal(
    <button
      aria-label="回到顶部"
      className={`back-to-top${visible ? " is-visible" : ""}`}
      onClick={toTop}
      tabIndex={visible ? 0 : -1}
      type="button"
    >
      <span aria-hidden="true">↑</span>
    </button>,
    document.body,
  );
}
