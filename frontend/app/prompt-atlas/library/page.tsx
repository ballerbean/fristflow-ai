import type { Metadata } from "next";
import { Suspense } from "react";
import type { CSSProperties } from "react";
import { pageMetadata } from "@/lib/metadata";
import { ATLAS_CATEGORIES, ATLAS_PROMPTS } from "@/lib/prompt-atlas/data";
import LibraryBrowser from "./browser";
import styles from "./page.module.css";

export const metadata: Metadata = pageMetadata({
  title: "提示词书架",
  description: "全部提示词馆藏的搜索与筛选：按分类、难度，或关键词命中标题、摘要、正文与标签。",
  path: "/prompt-atlas/library",
});

/**
 * 父段 app/prompt-atlas/page.tsx 导出了 force-dynamic，而 Next 的 `dynamic` 会向子段继承；
 * 本页是纯静态数据页，显式声明 force-static 抵消继承（否则书架不会静态生成）。
 */
export const dynamic = "force-static";

/** 交互区载入前的占位：保持同一容器高度，避免首屏跳动。 */
function BrowserPlaceholder() {
  return (
    <div aria-busy="true" className={styles.placeholder}>
      <p className={`u-meta ${styles.placeholderText}`}>正在准备检索…</p>
    </div>
  );
}

export default function LibraryPage() {
  return (
    <div className="page">
      <div className="container">
        {/* 页头三件依次错峰入场；检索区与结果列表的动效在 page.module.css 里（列表由 browser.tsx 渲染，不在本卡文件清单内） */}
        <header className={styles.head}>
          <p
            aria-hidden="true"
            className={`u-label-latin ${styles.kicker} u-enter-item`}
            style={{ "--i": 0 } as CSSProperties}
          >
            PROMPT ATLAS · LIBRARY
          </p>
          <h1 className={`u-section ${styles.title} u-enter-item`} style={{ "--i": 1 } as CSSProperties}>
            书架
          </h1>
          <p className={`u-meta ${styles.count} u-enter-item`} style={{ "--i": 2 } as CSSProperties}>
            共 {ATLAS_PROMPTS.length} 条 · {ATLAS_CATEGORIES.length} 类
          </p>
        </header>

        {/* useSearchParams 需要 Suspense 边界：静态生成时只出占位，客户端接管后填充交互区 */}
        <Suspense fallback={<BrowserPlaceholder />}>
          <LibraryBrowser />
        </Suspense>
      </div>
    </div>
  );
}
