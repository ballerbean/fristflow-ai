import { describe, expect, it } from "vitest";
import { activeNavZoneId, NAV_ZONES } from "@/lib/navigation";
import { STATIC_SEARCH_ENTRIES } from "@/lib/search-index";

/**
 * 信息架构防回归：四区归属唯一、入口不重复。
 * 2026-12-19 模块审查后锁定，避免栏目再跨区挂子标签或同名多义。
 */
describe("四区导航归属", () => {
  it("每个子链接只出现一次，且属于它所在区的 matchPrefixes", () => {
    const seen = new Set<string>();
    for (const zone of NAV_ZONES) {
      for (const link of zone.links) {
        expect(seen.has(link.href), `重复入口 ${link.href}`).toBe(false);
        seen.add(link.href);
        if (!link.hard) {
          expect(activeNavZoneId(link.href), `${link.href} 应归 ${zone.id}`).toBe(
            zone.id,
          );
        }
      }
    }
  });

  it("详情页归属正确：AI 文章归实验室，知识子页不被 /ai 前缀抢走", () => {
    expect(activeNavZoneId("/ai/some-article")).toBe("labs");
    expect(activeNavZoneId("/ai/works/claude-fde")).toBe("labs");
    expect(activeNavZoneId("/ai/sap-knowledge")).toBe("knowledge");
    expect(activeNavZoneId("/ai/sap-knowledge/nodes/po")).toBe("knowledge");
    expect(activeNavZoneId("/ai/x-picks")).toBe("knowledge");
    expect(activeNavZoneId("/work/some-project")).toBe("profile");
    expect(activeNavZoneId("/notes/some-note")).toBe("records");
    expect(activeNavZoneId("/english/lesson-1")).toBe("labs");
    expect(activeNavZoneId("/prompt-atlas/library")).toBe("labs");
    expect(activeNavZoneId("/")).toBeUndefined();
    expect(activeNavZoneId("/me")).toBeUndefined();
  });

  it("静态搜索索引无重复 href（同一入口只挂一次）", () => {
    const hrefs = STATIC_SEARCH_ENTRIES.map((entry) => entry.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});
