"use client";

import Link from "next/link";

/**
 * 全站 error boundary：后端宕机、5xx、网络错误等「服务不可用」落到这里，
 * 与 404（页面真的不存在）明确区分。不展示错误细节，避免泄露内部信息。
 */
export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="container not-found">
      <p className="not-found__code">ERROR / 服务暂不可用</p>
      <h1 className="not-found__title">内容服务暂时不可用。</h1>
      <p className="not-found__description">
        这不是页面不存在——内容服务暂时连不上，你要看的内容本身还在。
        稍等片刻重试，或先回首页看看其他内容。
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
        <button
          type="button"
          className="button button--primary not-found__action"
          onClick={() => reset()}
        >
          重新加载 <span aria-hidden="true">→</span>
        </button>
        <Link className="button button--secondary not-found__action" href="/">
          返回首页
        </Link>
      </div>
    </div>
  );
}
