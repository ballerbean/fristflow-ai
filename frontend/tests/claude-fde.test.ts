import { describe, expect, it } from "vitest";
import { FDE_COURSES, FDE_PILOT_TEMPLATE, FDE_STAGES } from "@/lib/claude-fde";
import { searchStaticEntries } from "@/lib/search-index";
import { WORKS } from "@/lib/works";

describe("Claude FDE 专题", () => {
  it("11 门课齐全且时长合计 575 分钟", () => {
    expect(FDE_COURSES).toHaveLength(11);
    expect(FDE_COURSES.reduce((sum, course) => sum + course.minutes, 0)).toBe(575);
    expect(FDE_COURSES.map((course) => course.no)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ]);
  });

  it("每门课有官方链接与精髓要点", () => {
    for (const course of FDE_COURSES) {
      expect(course.url).toMatch(/^https:\/\/(anthropic-partners\.skilljar\.com|academy\.claude\.com)\//);
      expect(course.essence.length).toBeGreaterThanOrEqual(3);
      expect(course.framework.length).toBeGreaterThan(0);
    }
  });

  it("综合打法阶段 0–8 与试点模板完整", () => {
    expect(FDE_STAGES).toHaveLength(9);
    expect(FDE_PILOT_TEMPLATE).toContain("用例资格审查");
    expect(FDE_PILOT_TEMPLATE).toContain("ROI 计分卡");
  });

  it("作品条目与静态搜索索引可命中", () => {
    const work = WORKS.find((entry) => entry.slug === "claude-fde");
    expect(work?.href).toBe("/ai/works/claude-fde");
    const hits = searchStaticEntries("FDE");
    expect(hits.some((hit) => hit.href === "/ai/works/claude-fde")).toBe(true);
  });
});
