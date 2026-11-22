import { describe, expect, it } from "vitest";
import { formatLessonNumber } from "@/lib/english-api";

describe("formatLessonNumber 课次号", () => {
  it("两课一讲：起始课号补三位，结束课号补两位", () => {
    expect(formatLessonNumber({ lesson_no: 91, lesson_end: 92 })).toBe("091 & 92");
  });

  it("单课：只给一个补三位课号", () => {
    expect(formatLessonNumber({ lesson_no: 7, lesson_end: 7 })).toBe("007");
  });

  it("结束课号缺省时按单课处理", () => {
    expect(formatLessonNumber({ lesson_no: 12, lesson_end: 0 })).toBe("012");
  });

  it("三位数课号不截断", () => {
    expect(formatLessonNumber({ lesson_no: 143, lesson_end: 144 })).toBe("143 & 144");
  });
});
