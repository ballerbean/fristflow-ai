import { describe, expect, it } from "vitest";
import { articleHref, hasArticleDetailPage } from "../lib/content";

describe("articleHref", () => {
  it("有详情页的分类指向 /<category>/<slug>", () => {
    expect(articleHref({ category: "notes", slug: "hello" })).toBe("/notes/hello");
    expect(articleHref({ category: "english", slug: "lesson-1" })).toBe("/english/lesson-1");
  });

  it("简历没有详情页，回落到 /resume", () => {
    expect(hasArticleDetailPage("resume")).toBe(false);
    expect(articleHref({ category: "resume", slug: "cv" })).toBe("/resume");
  });
});
