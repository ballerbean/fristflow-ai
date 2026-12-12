"use client";

/* 试点计划模板：可展开预览 + 一键复制 Markdown。
   主 CTA 按 DESIGN.md 用文字 + 箭头，不做实心按钮。 */

import { useState } from "react";
import { copyText } from "@/lib/clipboard";
import { FDE_PILOT_TEMPLATE } from "@/lib/claude-fde";
import styles from "./fde.module.css";

export default function PilotTemplate() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<"idle" | "done" | "fail">("idle");

  async function onCopy(): Promise<void> {
    const ok = await copyText(FDE_PILOT_TEMPLATE);
    setCopied(ok ? "done" : "fail");
    window.setTimeout(() => setCopied("idle"), 2400);
  }

  return (
    <div>
      <div className={styles.templateActions}>
        <button type="button" className={styles.textCta} onClick={onCopy}>
          {copied === "done"
            ? "已复制，去粘贴填写 ✓"
            : copied === "fail"
              ? "复制失败，展开后手动选取"
              : "复制模板 Markdown →"}
        </button>
        <span aria-live="polite" className="visually-hidden">
          {copied === "done" ? "模板已复制" : copied === "fail" ? "复制失败，请展开后手动选取" : ""}
        </span>
        <button
          type="button"
          className={styles.textCta}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "收起预览 ↑" : "展开预览 ↓"}
        </button>
      </div>
      {open ? <pre className={styles.templatePre}>{FDE_PILOT_TEMPLATE}</pre> : null}
    </div>
  );
}
