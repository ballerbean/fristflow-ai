"use client";

import type { ReactNode } from "react";
import { useRef, useState } from "react";

/** 纸感代码块容器：右上角提供极简纯文字复制按钮，零阴影。 */
export default function ProseCodeBlock({ children }: { children: ReactNode }) {
  const preRef = useRef<HTMLPreElement>(null);
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");

  const handleCopy = async () => {
    const text = preRef.current?.textContent ?? "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copied");
      window.setTimeout(() => setStatus("idle"), 1800);
    } catch {
      setStatus("error");
      window.setTimeout(() => setStatus("idle"), 1800);
    }
  };

  return (
    <div className="prose-code">
      <button
        aria-label="复制代码"
        className={`prose-code__copy${status === "copied" ? " is-copied" : ""}`}
        onClick={handleCopy}
        type="button"
      >
        {status === "copied" ? "已复制" : status === "error" ? "复制失败" : "复制"}
      </button>
      <span aria-live="polite" className="visually-hidden">
        {status === "copied" ? "代码已复制" : status === "error" ? "复制失败，请手动选取代码" : ""}
      </span>
      <pre ref={preRef}>{children}</pre>
    </div>
  );
}
