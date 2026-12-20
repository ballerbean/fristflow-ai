"use client";

/* 作品列表 + hover 封面浮现（方案 A）。
   列表秩序不动：桌面精细指针悬停时，大封面在光标旁浮现（轻微 -2°）；
   触屏 / reduced-motion 不浮现，行内小封面照常显示。键盘聚焦时封面锚定行右侧。 */

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { WorkEntry } from "@/lib/works";
import styles from "./works.module.css";

export default function WorksList({ works }: { works: readonly WorkEntry[] }) {
  const [active, setActive] = useState<WorkEntry | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const previewRef = useRef<HTMLDivElement>(null);
  const raf = useRef(0);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  function pointerAllowed(): boolean {
    return (
      window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function movePreview(x: number, y: number) {
    const el = previewRef.current;
    if (!el) return;
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const px = Math.min(x + 28, window.innerWidth - 248);
      el.style.transform = `translate(${px}px, ${y - 130}px) rotate(-2deg)`;
    });
  }

  function onRowPointerMove(event: React.PointerEvent) {
    if (!pointerAllowed()) return;
    movePreview(event.clientX, event.clientY);
  }

  function onRowEnter(work: WorkEntry, event: React.PointerEvent) {
    if (!pointerAllowed()) return;
    setActive(work);
    movePreview(event.clientX, event.clientY);
  }

  function onRowFocus(work: WorkEntry, event: React.FocusEvent<HTMLAnchorElement>) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setActive(work);
    movePreview(rect.right - 300, rect.top + rect.height / 2);
  }

  return (
    <>
      <ul className={styles.list} onPointerLeave={() => setActive(null)}>
        {works.map((work) => {
          const rowProps = {
            "aria-label": work.href.startsWith("/demos/")
              ? `打开作品：${work.title}（新窗口）`
              : `打开作品：${work.title}`,
            className: styles.row,
            onBlur: () => setActive(null),
            onFocus: (event: React.FocusEvent<HTMLAnchorElement>) => onRowFocus(work, event),
            onPointerEnter: (event: React.PointerEvent) => onRowEnter(work, event),
            onPointerMove: onRowPointerMove,
          };
          return (
            <li className={styles.item} key={work.slug}>
              {work.href.startsWith("/demos/") ? (
                <a {...rowProps} href={work.href} rel="noopener noreferrer" target="_blank">
                  <WorkRow work={work} />
                </a>
              ) : (
                <Link {...rowProps} href={work.href}>
                  <WorkRow work={work} />
                </Link>
              )}
            </li>
          );
        })}
      </ul>

      {/* 浮现封面：纯装饰（行内已有封面与标题），对辅助技术隐藏。
          portal 到 body：祖先入场动画的 transform 会让 fixed 失效。 */}
      {mounted &&
        createPortal(
          <div
        aria-hidden="true"
        className={`${styles.preview} ${active ? styles.previewVisible : ""}`}
        ref={previewRef}
      >
        {works.map((work) => (
          <Image
            alt=""
            className={`${styles.previewImg} ${active?.slug === work.slug ? styles.previewImgActive : ""}`}
            height={260}
            key={work.slug}
            sizes="220px"
            src={work.cover}
            width={220}
          />
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

function WorkRow({ work }: { work: WorkEntry }) {
  return (
    <>
      <Image
        alt=""
        className={styles.cover}
        height={96}
        sizes="(max-width: 767px) 72px, 96px"
        src={work.cover}
        width={128}
      />
      <span className={styles.body}>
        <span className={`u-label-latin ${styles.itemLabel}`}>{work.latin}</span>
        <span className={styles.itemTitle}>{work.title}</span>
        <span className={styles.itemDesc}>{work.description}</span>
        <span className={styles.evidence}>
          <span className={styles.evidenceLabel}>证据</span>
          {work.evidence.join(" · ")}
        </span>
        <span className={styles.tech}>
          {work.tech.map((tag) => (
            <span className={styles.techTag} key={tag}>
              {tag}
            </span>
          ))}
        </span>
      </span>
      <span aria-hidden="true" className={styles.arrow}>
        →
      </span>
    </>
  );
}
