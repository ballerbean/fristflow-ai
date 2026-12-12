import { describe, expect, it } from "vitest";
import {
  SAP_FLOW_OVERVIEW,
  SAP_KNOWLEDGE,
  SAP_KNOWLEDGE_GROUPS,
} from "@/lib/sap-knowledge";
import { searchStaticEntries } from "@/lib/search-index";

describe("SAP 知识专题数据", () => {
  it("精选 15 篇加接口 FS 3 篇且每组都有内容", () => {
    expect(SAP_KNOWLEDGE.length).toBe(18);
    for (const group of SAP_KNOWLEDGE_GROUPS) {
      expect(SAP_KNOWLEDGE.some((entry) => entry.group === group.name)).toBe(true);
    }
  });

  it("每篇都有核实链接、署名与五段要点", () => {
    const ids = new Set<string>();
    for (const entry of SAP_KNOWLEDGE) {
      if (entry.group === "接口 FS 与集成") {
        expect(entry.url).toBeUndefined();
      } else {
        expect(entry.url).toMatch(/^https:\/\/community\.sap\.com(:443)?\//);
      }
      expect(entry.author.length).toBeGreaterThan(0);
      expect(entry.date.length).toBeGreaterThan(0);
      expect(entry.scenario.length).toBeGreaterThan(40);
      expect(entry.flow.length).toBeGreaterThan(40);
      expect(entry.operations.length).toBeGreaterThan(40);
      expect(entry.solution.length).toBeGreaterThan(20);
      expect(entry.integration.length).toBeGreaterThan(20);
      expect(ids.has(entry.id)).toBe(false);
      ids.add(entry.id);
    }
  });

  it("一体化全景覆盖采购到月结", () => {
    expect(SAP_FLOW_OVERVIEW.length).toBeGreaterThanOrEqual(8);
    expect(SAP_FLOW_OVERVIEW[0].stage).toContain("需求");
    expect(SAP_FLOW_OVERVIEW[SAP_FLOW_OVERVIEW.length - 1].stage).toContain("月结");
  });

  it("⌘K 静态索引能搜到栏目与单篇", () => {
    expect(
      searchStaticEntries("SAP 知识专题").some(
        (hit) => hit.href === "/ai/sap-knowledge",
      ),
    ).toBe(true);
    expect(
      searchStaticEntries("接口 FS").some((hit) =>
        hit.href.startsWith("/ai/sap-knowledge#interface-fs"),
      ),
    ).toBe(true);
    expect(
      searchStaticEntries("GR/IR").some((hit) =>
        hit.href.startsWith("/ai/sap-knowledge#"),
      ),
    ).toBe(true);
  });
});
