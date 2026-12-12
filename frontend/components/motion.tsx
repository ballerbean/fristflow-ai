"use client";

/* 方案 A「克制编辑增强」交互件：数字滚动 + 磁吸 CTA。
   纪律（DESIGN.md）：只动 transform/opacity、无无限循环、hover 位移 ≤6px；
   触屏与 prefers-reduced-motion 一律降级为静态终态。 */

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** 精细指针（鼠标/触控板）且未要求减少动效时才启用指针类效果。 */
function pointerMotionAllowed(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * 数字滚动：进入视口后只滚一次（900ms，easeOutCubic），停在终值。
 * SSR / 无 JS / reduced-motion 直接渲染终值，数字永远可读。
 */
export function CountUp({ value, className }: { value: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    const el = ref.current;
    if (!el || value <= 0) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!("IntersectionObserver" in window)) return;

    let raf = 0;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        const duration = 900;
        const start = performance.now();
        const tick = (now: number) => {
          const t = Math.min(1, (now - start) / duration);
          const eased = 1 - Math.pow(1 - t, 3);
          setDisplay(Math.round(value * eased));
          if (t < 1) raf = requestAnimationFrame(tick);
        };
        setDisplay(0);
        raf = requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value]);

  return (
    <span className={className} ref={ref} style={{ fontVariantNumeric: "tabular-nums" }}>
      {display}
    </span>
  );
}

/**
 * 磁吸文字 CTA：指针在链接附近时，文字向指针方向位移最多 6px，
 * 离开后 600ms 回位。触屏 / reduced-motion 时就是普通链接。
 */
export function MagneticLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLAnchorElement>(null);
  const raf = useRef(0);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  function onPointerMove(event: React.PointerEvent<HTMLAnchorElement>) {
    const el = ref.current;
    if (!el || !pointerMotionAllowed()) return;
    const rect = el.getBoundingClientRect();
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    const clamp = (n: number) => Math.max(-6, Math.min(6, n));
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      el.style.transition = "transform 300ms var(--ease)";
      el.style.transform = `translate(${clamp(dx * 0.25)}px, ${clamp(dy * 0.35)}px)`;
    });
  }

  function onPointerLeave() {
    const el = ref.current;
    if (!el) return;
    cancelAnimationFrame(raf.current);
    el.style.transition = "transform var(--dur-hover) var(--ease)";
    el.style.transform = "";
  }

  return (
    <Link
      className={className}
      href={href}
      onPointerLeave={onPointerLeave}
      onPointerMove={onPointerMove}
      ref={ref}
    >
      {children}
    </Link>
  );
}
