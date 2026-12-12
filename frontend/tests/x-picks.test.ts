import { describe, expect, it } from "vitest";
import { X_PICK_GROUPS, X_PICKS } from "@/lib/x-picks";
import { searchStaticEntries } from "@/lib/search-index";

describe("X 精选数据", () => {
  it("精选 10-12 条且每组都有内容", () => {
    expect(X_PICKS.length).toBeGreaterThanOrEqual(10);
    expect(X_PICKS.length).toBeLessThanOrEqual(12);
    for (const group of X_PICK_GROUPS) {
      expect(X_PICKS.some((pick) => pick.group === group.name)).toBe(true);
    }
  });

  it("每条都有核实链接、署名与要点", () => {
    const ids = new Set<string>();
    for (const pick of X_PICKS) {
      expect(pick.url).toMatch(/^https:\/\/x\.com\/[^/]+\/status\/\d+$/);
      expect(pick.author.length).toBeGreaterThan(0);
      expect(pick.handle.length).toBeGreaterThan(0);
      expect(pick.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(pick.summary.length).toBeGreaterThanOrEqual(120);
      expect(pick.why.length).toBeGreaterThan(10);
      expect(ids.has(pick.id)).toBe(false);
      ids.add(pick.id);
    }
  });

  it("⌘K 静态索引能搜到栏目与单条", () => {
    expect(
      searchStaticEntries("X 精选").some((hit) => hit.href === "/ai/x-picks"),
    ).toBe(true);
    expect(
      searchStaticEntries("evals").some((hit) =>
        hit.href.startsWith("/ai/x-picks#"),
      ),
    ).toBe(true);
  });
});
