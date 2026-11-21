import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ArtifactCard from "@/components/ArtifactCard";
import type { Article } from "@/lib/api";

/** 合成文章：只喂本卡关心的字段，meta 由用例覆盖。 */
function artifact(overrides: { entry_url?: string } = {}): Article {
  return {
    id: "a1",
    title: "提示词档案馆",
    slug: "prompt-atlas-entry",
    category: "ai",
    summary: "从知识库提炼的可复用提示词。",
    content_md: "正文",
    cover_image: null,
    status: "draft",
    reviewed: false,
    sensitive_scan_passed: false,
    deleted: false,
    published_at: null,
    updated_at: "2026-01-01T00:00:00Z",
    reading_minutes: 1,
    is_featured: false,
    tags: [],
    kind: "artifact",
    meta: { ...overrides },
  };
}

describe("ArtifactCard 站内入口形态", () => {
  it("合法 entry_url 渲染入口卡并链向站内路径", () => {
    const html = renderToStaticMarkup(<ArtifactCard article={artifact({ entry_url: "/prompt-atlas" })} />);

    expect(html).toContain("artifact-card--entry");
    expect(html).toContain('href="/prompt-atlas"');
    expect(html).toContain("打开作品");
    expect(html).toContain("作品");
    expect(html).not.toContain("进入档案馆");
  });

  it.each([
    ["协议相对地址", "//evil.com"],
    ["伪协议", "javascript:alert(1)"],
    ["外部 URL", "https://evil.com/x"],
  ])("非法 entry_url（%s）回退普通卡，不渲染入口形态", (_label, value) => {
    const html = renderToStaticMarkup(<ArtifactCard article={artifact({ entry_url: value })} />);

    expect(html).not.toContain("artifact-card--entry");
    expect(html).not.toContain("打开作品");
    expect(html).toContain("artifact-card--plain");
    expect(html).not.toContain(String(value));
  });
});

describe("ArtifactCard 站内演示形态", () => {
  it("合法 demo_path 优先于 tool_url，渲染沙箱演示卡", () => {
    const html = renderToStaticMarkup(
      <ArtifactCard
        article={{
          ...artifact(),
          meta: { demo_path: "/demos/design-token-console/", tool_url: "https://example.com" },
        }}
      />,
    );

    expect(html).toContain("artifact-card--demo");
    expect(html).toContain('src="/demos/design-token-console/"');
    expect(html).toContain('href="/demos/design-token-console/"');
    expect(html).toContain("在新窗口打开演示");
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain("打开工具");
  });

  it.each([
    ["协议相对地址", "//evil.com"],
    ["伪协议", "javascript:alert(1)"],
    ["外部 URL", "https://evil.com/x"],
  ])("非法 demo_path（%s）回退普通卡", (_label, value) => {
    const html = renderToStaticMarkup(
      <ArtifactCard article={{ ...artifact(), meta: { demo_path: value } }} />,
    );

    expect(html).not.toContain("artifact-card--demo");
    expect(html).toContain("artifact-card--plain");
    expect(html).not.toContain(String(value));
  });
});
