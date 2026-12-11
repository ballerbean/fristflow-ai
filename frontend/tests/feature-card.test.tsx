import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import FeatureCard from "@/app/project/features/feature-card";
import type { Article } from "@/lib/api";

/** 合成功能卡文章：只覆盖本卡关心的 meta.entry_url。 */
function feature(entryUrl?: string): Article {
  return {
    id: "f1",
    title: "提示词档案馆",
    slug: "prompt-atlas-entry",
    category: "project",
    summary: "可复用的提示词。",
    content_md: "正文",
    cover_image: null,
    status: "published",
    reviewed: true,
    sensitive_scan_passed: true,
    deleted: false,
    published_at: "2026-10-25T00:00:00Z",
    updated_at: "2026-10-25T00:00:00Z",
    reading_minutes: 1,
    is_featured: false,
    tags: [],
    kind: "feature",
    meta: entryUrl === undefined ? {} : { entry_url: entryUrl },
  };
}

describe("FeatureCard 入口链接语义", () => {
  it("站内路径同页跳转，不新开标签页", () => {
    const html = renderToStaticMarkup(<FeatureCard article={feature("/prompt-atlas")} />);

    expect(html).toContain('href="/prompt-atlas"');
    expect(html).not.toContain('target="_blank"');
    expect(html).not.toContain("新标签页打开");
  });

  it("外部 http(s) 链接新开标签页并切断 opener", () => {
    const html = renderToStaticMarkup(<FeatureCard article={feature("https://example.com/x")} />);

    expect(html).toContain('href="https://example.com/x"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("新标签页打开");
  });

  it.each([
    ["协议相对地址", "//evil.com"],
    ["伪协议", "javascript:alert(1)"],
    ["data URI", "data:text/html,x"],
  ])("非法入口（%s）回退普通卡，不渲染链接", (_label, value) => {
    const html = renderToStaticMarkup(<FeatureCard article={feature(value)} />);

    expect(html).not.toContain("feature-card--link");
    expect(html).not.toContain(String(value));
  });

  it("没有入口时仍是普通卡", () => {
    const html = renderToStaticMarkup(<FeatureCard article={feature()} />);

    expect(html).not.toContain("feature-card--link");
    expect(html).toContain("feature-card");
  });
});
