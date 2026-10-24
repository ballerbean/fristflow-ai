import { describe, expect, it } from "vitest";
import { streakDays, todayInShanghai } from "@/lib/english-api";

describe("streakDays 连续打卡", () => {
  it("今天已打卡：从今天往回连续计数", () => {
    expect(streakDays(["2026-10-22", "2026-10-23", "2026-10-24"], "2026-10-24")).toBe(3);
  });

  it("今天未打卡但昨天有：从昨天起算", () => {
    expect(streakDays(["2026-10-22", "2026-10-23"], "2026-10-24")).toBe(2);
  });

  it("昨天也没打卡：归零", () => {
    expect(streakDays(["2026-10-20"], "2026-10-24")).toBe(0);
  });

  it("中间断档：只数最近一段连续", () => {
    expect(streakDays(["2026-10-20", "2026-10-23", "2026-10-24"], "2026-10-24")).toBe(2);
  });

  it("空记录：0", () => {
    expect(streakDays([], "2026-10-24")).toBe(0);
  });

  it("乱序与重复输入不影响结果", () => {
    expect(
      streakDays(["2026-10-24", "2026-10-22", "2026-10-24", "2026-10-23"], "2026-10-24"),
    ).toBe(3);
  });

  it("跨月连续正确", () => {
    expect(streakDays(["2026-09-30", "2026-10-01"], "2026-10-01")).toBe(2);
  });
});

describe("todayInShanghai", () => {
  it("UTC 上午对应上海同一天", () => {
    expect(todayInShanghai(new Date("2026-10-24T10:00:00Z"))).toBe("2026-10-24");
  });

  it("UTC 下午晚段跨到上海次日", () => {
    expect(todayInShanghai(new Date("2026-10-24T16:00:00Z"))).toBe("2026-10-25");
  });
});
