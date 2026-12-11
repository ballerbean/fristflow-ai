import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { fetchArticles } from "@/lib/api";
import EmptyState from "@/components/EmptyState";
import { pageMetadata } from "@/lib/metadata";
import FeatureCard from "./feature-card";
import ProjectHeader from "../project-header";

export const metadata: Metadata = pageMetadata({
  title: "项目功能",
  description: "已上线与建设中的功能入口、技术栈一览。",
  path: "/project/features",
});

export default async function Page() {
  const data = await fetchArticles({
    category: "project",
    kind: "feature",
    pageSize: 100,
  }).catch(() => null);
  const features = data?.items ?? [];
  const total = data?.total ?? features.length;
  const isError = data === null;

  return (
    <div className="page">
      <div className="container">
        <ProjectHeader active="features" />

        {/* 归档区段头：只给标题与计数做入场（页头 ProjectHeader 与 /project 共用，不在本卡动它） */}
        <section aria-label="功能一览" className="category-archive">
          <div className="category-archive__head">
            <p
              className="category-archive__label u-label-latin u-enter-item"
              style={{ "--i": 0 } as CSSProperties}
            >
              FEATURE WALL <span className="category-archive__zh">可直接使用的功能</span>
            </p>
            <span
              className="category-archive__count u-meta u-enter-item"
              style={{ "--i": 1 } as CSSProperties}
            >
              {isError ? "—" : `${total} 个`}
            </span>
          </div>

          {isError ? (
            <EmptyState
              actionHref="/project/features"
              actionLabel="重试"
              description="请检查服务是否启动，或稍后重试。"
              title="内容暂时无法读取"
            />
          ) : features.length > 0 ? (
            <div className="feature-grid">
              {features.map((feature, index) => (
                /**
                 * 揭示动效挂在外包层而不是卡片根元素上：
                 * .u-reveal-item 以 fill-mode: both 收尾于 transform: none，
                 * 动画的产出优先级高于 :hover 声明，直接给卡片会让
                 * category.css 的 .feature-card--link:hover 抬 2px 失效。
                 * 包一层 display:grid 后卡片仍是「网格项」，几何与原来一致（CDP 实测同矩形）。
                 */
                <div
                  className="u-reveal-item"
                  key={feature.id}
                  style={{ display: "grid", "--i": index % 8 } as CSSProperties}
                >
                  <FeatureCard article={feature} />
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              description="功能入口开放后会出现在这里。"
              title="功能正在上线中"
            />
          )}
        </section>
      </div>
    </div>
  );
}
