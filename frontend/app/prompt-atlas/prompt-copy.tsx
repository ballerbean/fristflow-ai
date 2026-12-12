"use client";

import { useEffect, useRef, useState } from "react";

type CopyState = "idle" | "copied" | "error";

const IDLE_LABEL = "复制提示词";
const COPIED_LABEL = "已复制";
const ERROR_LABEL = "复制失败，请手动选择";
const RESET_MS = 2000;

/**
 * 复制按钮（正文块右上角）：原生 clipboard API，成功改文案 2s 回退，失败给可手动操作的提示。
 * 本组件不带样式文件——外观一律由引用页的 page.module.css 以 `.copyBar button / svg / > span`
 * 选择器负责（新增 CSS Module 会超出本卡交付文件清单）。
 */
export default function PromptCopy({ text }: { text: string }) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  async function onCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      // 非安全上下文或被拒权限：不静默失败，告诉用户怎么自己取走正文
      setState("error");
    }
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), RESET_MS);
  }

  return (
    <>
      <button data-state={state} onClick={onCopy} type="button">
        {/* 文案随状态变化即按钮的可访问名变化，焦点仍在按钮上，不再另设 live 区避免重复播报 */}
        <span>{state === "copied" ? COPIED_LABEL : IDLE_LABEL}</span>
        <svg aria-hidden="true" height="14" viewBox="0 0 24 24" width="14">
          <rect
            fill="none"
            height="12"
            stroke="currentColor"
            strokeWidth="1.7"
            width="10"
            x="8.5"
            y="8.5"
          />
          <path d="M5.5 15.5V4.5h11" fill="none" stroke="currentColor" strokeWidth="1.7" />
        </svg>
      </button>
      {/* 成功/失败都播报（#9 微反馈统一 aria-live） */}
      <span aria-live="polite" className="visually-hidden">
        {state === "copied" ? "提示词已复制" : state === "error" ? ERROR_LABEL : ""}
      </span>
    </>
  );
}
