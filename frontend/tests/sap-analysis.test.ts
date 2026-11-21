import { describe, it, expect } from "vitest";
import { depthRows, depthShare, percent, ratio, missingSamples } from "@/lib/sap-health";
import {
  aggregateLeaves,
  flattenTree,
  formatScrap,
  leafCosts,
  maxDepthOf,
  nodeCountOf,
  roleLabel,
  type BomNode,
} from "@/lib/sap-rollup";

/** 三层夹具：成品 → 半成品 ×2 路径 → 同一原料共用（验证合并与用量相加）。 */
const leaf = (id: string, qty: number, type = "YROH"): BomNode => ({
  id,
  name: `原料 ${id}`,
  type,
  uom: "KG",
  qty,
  plant: "F",
  lead: 7,
  leaf: true,
});

const half: BomNode = {
  id: "H1",
  name: "半成品 H1",
  type: "YHAL",
  uom: "KG",
  qty: 2,
  plant: "E",
  lead: 3,
  children: [leaf("R1", 1.5), leaf("R2", 0.5)],
};

const root: BomNode = {
  id: "F1",
  name: "成品 F1",
  type: "YFET",
  uom: "KG",
  qty: 1,
  plant: "E",
  lead: 5,
  children: [leaf("R1", 0.25, "YROH"), { ...half, qty: 2 }],
};

describe("SAP BOM 展开 · 结构", () => {
  it("flattenTree 按深度优先展开，并标出叶件", () => {
    const rows = flattenTree(root);
    expect(rows.map((row) => row.node.id)).toEqual(["F1", "R1", "H1", "R1", "R2"]);
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 1, 2, 2]);
    expect(rows.map((row) => row.isLeaf)).toEqual([false, true, false, true, true]);
  });

  it("同一原料挂在两处时合并用量、并记录出现次数", () => {
    const merged = aggregateLeaves(root);
    const r1 = merged.find((row) => row.id === "R1");
    // 树里的 qty 已是滚动后的绝对用量（展开时已乘过上层用量），合并只做相加。
    expect(r1?.qty).toBeCloseTo(1.75, 6); // 0.25（直接挂）+ 1.5（经半成品）
    expect(r1?.occurrences).toBe(2);
    expect(merged.map((row) => row.id)).toEqual(["R1", "R2"]); // 按用量降序
  });

  it("深度按 0 起算的层号统计，节点数含根", () => {
    expect(maxDepthOf(root)).toBe(2); // F1(0) → H1(1) → R1(2)
    expect(nodeCountOf(root)).toBe(5);
  });
});

describe("SAP BOM 展开 · 成本（假设单价）", () => {
  it("叶料级单价优先于按类型给的统一单价", () => {
    const result = leafCosts(root, { YROH: 10 }, 1, { R1: 4, R2: 2 });
    const r1 = result.rows.find((row) => row.id === "R1");
    expect(r1?.unit_price).toBe(4);
    expect(r1?.amount).toBeCloseTo(7, 6); // 1.75 × 4
    expect(result.total).toBeCloseTo(7 + 0.5 * 2, 6);
  });

  it("没有叶料级单价时回落到按类型的统一单价", () => {
    const result = leafCosts(root, { YROH: 10 }, 1);
    expect(result.rows.find((row) => row.id === "R1")?.unit_price).toBe(10);
    expect(result.total).toBeCloseTo(1.75 * 10 + 0.5 * 10, 6);
  });

  it("倍率同时放大用量与金额", () => {
    const once = leafCosts(root, { YROH: 10 }, 1, { R1: 4, R2: 2 });
    const hundred = leafCosts(root, { YROH: 10 }, 100, { R1: 4, R2: 2 });
    expect(hundred.total).toBeCloseTo(once.total * 100, 6);
    expect(hundred.totalQty).toBeCloseTo(once.totalQty * 100, 6);
  });
});

describe("SAP 主数据体检 · 层级分布", () => {
  const histogram = { "2": 8, "3": 123, "4": 636, "5": 453, "6": 769, "7": 745, "8": 610 };

  it("depthRows 按深度升序、过滤零值、份额之和为 1", () => {
    const rows = depthRows({ ...histogram, "9": 0 });
    expect(rows.map((row) => row.depth)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    const sum = rows.reduce((acc, row) => acc + row.share, 0);
    expect(sum).toBeCloseTo(1, 6);
  });

  it("depthShare 取区间占比（6–8 层 = 63.5%，5 层以上 = 77.1%）", () => {
    const rows = depthRows(histogram);
    expect(depthShare(rows, 6, 8)).toBeCloseTo(0.635, 3);
    expect(depthShare(rows, 5, 8)).toBeCloseTo(0.771, 3);
  });

  it("ratio / percent 处理边界：分母为 0 时返回 0，不产生 NaN", () => {
    expect(ratio(3, 0)).toBe(0);
    expect(percent(0, 0)).toBe("0.0%");
    expect(percent(635, 1000)).toBe("63.5%");
    expect(ratio(3, -1)).toBe(0);
  });

  it("missingSamples 只截取前 N 个，且不改变原数组", () => {
    const sample = ["M4503", "M4504", "M4505"];
    expect(missingSamples(sample, 2)).toEqual(["M4503", "M4504"]);
    expect(sample).toHaveLength(3);
  });
});

describe("SAP BOM 展开 · 显示helper", () => {
  it("废品率为 0 或缺省时显示破折号", () => {
    expect(formatScrap(0)).toBe("—");
    expect(formatScrap(undefined)).toBe("—");
    expect(formatScrap(2.5)).toBe("2.5%");
  });

  it("叶子标采购件、父件标自制件", () => {
    expect(roleLabel(true)).toBe("采购件");
    expect(roleLabel(false)).toBe("自制件");
  });
});
