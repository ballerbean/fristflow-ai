import { describe, expect, it } from "vitest";
import { searchTcodes, TCODES, TCODE_MODULES } from "@/lib/tcodes";
import { activeNavZoneId } from "@/lib/navigation";
import { searchStaticEntries } from "@/lib/search-index";

describe("T-Code 数据", () => {
  it("四模块共 80 条左右且每模块都有内容", () => {
    expect(TCODES.length).toBeGreaterThanOrEqual(80);
    expect(TCODES.length).toBeLessThanOrEqual(100);
    for (const { id } of TCODE_MODULES) {
      expect(TCODES.filter((entry) => entry.module === id).length).toBeGreaterThanOrEqual(15);
    }
  });

  it("事务码唯一，每条字段完整", () => {
    const codes = TCODES.map((entry) => entry.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const entry of TCODES) {
      expect(entry.code.length).toBeGreaterThan(0);
      expect(entry.nameZh.length).toBeGreaterThan(0);
      expect(entry.nameEn.length).toBeGreaterThan(0);
      expect(entry.usage.length).toBeGreaterThan(8);
    }
  });
});

describe("searchTcodes", () => {
  it("空查询返回全部，模块筛选只回该模块", () => {
    expect(searchTcodes("")).toHaveLength(TCODES.length);
    const mm = searchTcodes("", "MM");
    expect(mm.length).toBeGreaterThan(0);
    expect(mm.every((entry) => entry.module === "MM")).toBe(true);
  });

  it("事务码精确命中排第一，大小写与斜杠不敏感", () => {
    expect(searchTcodes("me21n")[0].code).toBe("ME21N");
    expect(searchTcodes("/SCWM/MON")[0].code).toBe("/SCWM/MON");
    expect(searchTcodes("scwm mon")[0].code).toBe("/SCWM/MON");
  });

  it("中文名、英文名、用途都能命中", () => {
    expect(searchTcodes("采购订单").some((entry) => entry.code === "ME21N")).toBe(true);
    expect(searchTcodes("invoice").some((entry) => entry.code === "MIRO")).toBe(true);
    expect(searchTcodes("三单匹配").some((entry) => entry.code === "MIRO")).toBe(true);
  });

  it("多关键词 AND，模块筛选与关键词叠加", () => {
    expect(searchTcodes("采购 订单 不存在的词xyz")).toEqual([]);
    const hits = searchTcodes("检验", "QM");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((entry) => entry.module === "QM")).toBe(true);
    expect(searchTcodes("采购订单", "SD")).toEqual([]);
  });
});

describe("工具箱入口接线", () => {
  it("工具箱三页归实验室区", () => {
    expect(activeNavZoneId("/tools")).toBe("labs");
    expect(activeNavZoneId("/tools/tcode")).toBe("labs");
    expect(activeNavZoneId("/tools/tax-calculator")).toBe("labs");
  });

  it("⌘K 静态索引能搜到工具箱与两个工具", () => {
    expect(searchStaticEntries("工具箱").some((hit) => hit.href === "/tools")).toBe(true);
    expect(searchStaticEntries("事务码").some((hit) => hit.href === "/tools/tcode")).toBe(true);
    expect(
      searchStaticEntries("含税价").some((hit) => hit.href === "/tools/tax-calculator"),
    ).toBe(true);
  });
});
