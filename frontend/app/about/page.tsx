import type { Metadata } from "next";
import { apiGet } from "@/lib/api";
import EmptyState from "@/components/EmptyState";
import Prose from "@/components/Prose";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: "关于",
  description: "关于这个门户，以及内容背后的工作与生活。",
  path: "/about",
});

interface AboutData {
  content: string;
  updated_at: string;
}

export default async function AboutPage() {
  let content = "";
  try {
    const data = await apiGet<AboutData | string>("/pages/about");
    content = typeof data === "string" ? data : data.content;
  } catch {
    content = "";
  }

  return (
    <div className="page">
      <div className="container">
        <div className="document-column">
          <header className="page-header">
            <p className="eyebrow">ABOUT / BEAN</p>
            <h1 className="page-title">关于</h1>
            <p className="page-description">关于这个门户，以及内容背后的工作与生活。</p>
          </header>

          {content ? (
            <div className="about-document">
              <Prose content={content} />
            </div>
          ) : (
            <EmptyState
              actionHref="/"
              actionLabel="返回首页"
              description="关于页面内容整理完成后会在这里公开。"
              title="暂无公开内容"
            />
          )}
        </div>
      </div>
    </div>
  );
}
