import { describe, expect, it } from "vitest";
import { searchStaticEntries } from "@/lib/search-index";
import { ogImageUrl, pageMetadata } from "@/lib/metadata";

describe("searchStaticEntries", () => {
  it("标题匹配排在摘要匹配之前", () => {
    const hits = searchStaticEntries("SAP");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].title).toContain("SAP");
  });

  it("标签可命中作品", () => {
    const hits = searchStaticEntries("知识图谱");
    expect(hits.some((hit) => hit.href === "/demos/sap-logistics/")).toBe(true);
    expect(hits.some((hit) => hit.href === "/demos/sap-mm/")).toBe(false);
  });

  it("概念页可按节点名与 T-Code 命中", () => {
    expect(
      searchStaticEntries("采购订单 PO").some(
        (hit) => hit.href === "/ai/sap-knowledge/nodes/po",
      ),
    ).toBe(true);
    expect(
      searchStaticEntries("QA11").some(
        (hit) => hit.href === "/ai/sap-knowledge/nodes/qmud",
      ),
    ).toBe(true);
  });

  it("多关键词 AND 且空查询无结果", () => {
    expect(searchStaticEntries("")).toEqual([]);
    expect(searchStaticEntries("SAP 不存在的词xyz")).toEqual([]);
  });
});

describe("og metadata", () => {
  it("pageMetadata 带 1200x630 OG 图与大图卡片", () => {
    const meta = pageMetadata({ title: "测试页", description: "d", path: "/x" });
    const images = meta.openGraph?.images as { url: string; width: number }[];
    expect(images[0].url).toContain("/og?");
    expect(images[0].width).toBe(1200);
    expect((meta.twitter as { card: string }).card).toBe("summary_large_image");
  });

  it("ogImageUrl 编码中文标题", () => {
    expect(ogImageUrl("知识图谱", "AI")).toContain(encodeURIComponent("知识图谱").replace(/%/g, "%"));
  });
});
