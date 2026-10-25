import type { Metadata } from "next";
import { fetchArticles } from "@/lib/api";
import EmptyState from "@/components/EmptyState";
import FeatureCard from "./feature-card";
import ProjectHeader from "../project-header";

export const metadata: Metadata = {
  title: "项目功能",
  description: "已上线与建设中的功能入口、技术栈一览。",
};

export default async function Page() {
  const data = await fetchArticles({
    category: "project",
    kind: "feature",
    pageSize: 100,
  }).catch(() => null);
  const features = data?.items ?? [];
  const total = data?.total ?? features.length;

  return (
    <div className="page">
      <div className="container">
        <ProjectHeader active="features" />

        <section aria-label="功能一览" className="category-archive">
          <div className="category-archive__head">
            <p className="category-archive__label u-label-latin">
              FEATURE WALL <span className="category-archive__zh">可直接使用的功能</span>
            </p>
            <span className="category-archive__count u-meta">{total} 个</span>
          </div>

          {features.length > 0 ? (
            <div className="feature-grid">
              {features.map((feature) => (
                <FeatureCard article={feature} key={feature.id} />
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
