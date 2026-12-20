import { describe, expect, it } from "vitest";
import {
  allocateAmount,
  calcTax,
  convertBreakdown,
  convertCurrency,
  formatMoney,
  formatTaxSummary,
  fromGross,
  fromNet,
  fromTax,
  roundMoney,
  summarizeLines,
} from "@/lib/tax";

describe("roundMoney", () => {
  it("四舍五入到分，负数对称", () => {
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(1.004)).toBe(1);
    expect(roundMoney(-1.005)).toBe(-1.01);
    expect(roundMoney(1130)).toBe(1130);
  });
});

describe("三向反算", () => {
  it("不含税 → 税额 + 含税", () => {
    expect(fromNet(1000, 13)).toEqual({ net: 1000, tax: 130, gross: 1130, rate: 13 });
  });

  it("含税 → 不含税 + 税额，逐分对齐", () => {
    const result = fromGross(1130, 13);
    expect(result.net).toBe(1000);
    expect(result.tax).toBe(130);
    const odd = fromGross(100, 13);
    expect(odd.net + odd.tax).toBeCloseTo(odd.gross, 2);
  });

  it("税额 → 不含税 + 含税", () => {
    expect(fromTax(130, 13)).toEqual({ net: 1000, tax: 130, gross: 1130, rate: 13 });
  });

  it("calcTax 按 mode 分发，三端互为反算", () => {
    const byNet = calcTax("net", 888.88, 9);
    expect(calcTax("gross", byNet.gross, 9).net).toBe(byNet.net);
    expect(calcTax("tax", byNet.tax, 9).net).toBeCloseTo(byNet.net, 1);
  });

  it("税率 0：含税等于不含税；由税额反算抛错；负税率抛错", () => {
    expect(fromNet(500, 0)).toEqual({ net: 500, tax: 0, gross: 500, rate: 0 });
    expect(fromGross(500, 0).tax).toBe(0);
    expect(() => fromTax(10, 0)).toThrow(RangeError);
    expect(() => fromNet(100, -1)).toThrow(RangeError);
  });
});

describe("allocateAmount 折扣分摊", () => {
  it("按权重分摊且尾差补齐，总和逐分相等", () => {
    const shares = allocateAmount(100, [1, 1, 1]);
    expect(shares.reduce((sum, s) => sum + s, 0)).toBeCloseTo(100, 2);
    expect(allocateAmount(90, [200, 100])).toEqual([60, 30]);
  });

  it("权重全零时等分，无行返回空", () => {
    expect(allocateAmount(10, [0, 0])).toEqual([5, 5]);
    expect(allocateAmount(10, [])).toEqual([]);
  });
});

describe("summarizeLines 多行汇总", () => {
  it("数量 × 单价 × 税率逐行算税并汇总", () => {
    const summary = summarizeLines([
      { description: "物料 A", quantity: 10, unitPrice: 100, rate: 13 },
      { description: "服务 B", quantity: 2, unitPrice: 500, rate: 6 },
    ]);
    expect(summary.lines[0]).toMatchObject({ net: 1000, tax: 130, gross: 1130 });
    expect(summary.lines[1]).toMatchObject({ net: 1000, tax: 60, gross: 1060 });
    expect(summary.totals).toMatchObject({ net: 2000, tax: 190, gross: 2190 });
  });

  it("含税单价先拆出不含税基数", () => {
    const summary = summarizeLines([
      { quantity: 1, unitPrice: 113, rate: 13, priceIncludesTax: true },
    ]);
    expect(summary.lines[0]).toMatchObject({ baseNet: 100, net: 100, tax: 13, gross: 113 });
  });

  it("整单折扣与运费按占比分摊，合计与逐行之和一致", () => {
    const summary = summarizeLines(
      [
        { quantity: 1, unitPrice: 300, rate: 13 },
        { quantity: 1, unitPrice: 100, rate: 13 },
      ],
      { discount: 40, freight: 20 },
    );
    expect(summary.lines[0].discountShare).toBe(30);
    expect(summary.lines[1].discountShare).toBe(10);
    expect(summary.lines[0].freightShare).toBe(15);
    expect(summary.totals.discount).toBe(40);
    expect(summary.totals.net).toBe(380);
    const lineGrossSum = summary.lines.reduce((sum, line) => sum + line.gross, 0);
    expect(summary.totals.gross).toBeCloseTo(lineGrossSum, 2);
    expect(summary.totals.net + summary.totals.tax).toBeCloseTo(summary.totals.gross, 2);
  });

  it("空行汇总为零", () => {
    expect(summarizeLines([]).totals).toMatchObject({ net: 0, tax: 0, gross: 0 });
  });
});

describe("汇率换算与文本", () => {
  it("convertCurrency 与 convertBreakdown", () => {
    expect(convertCurrency(1000, 0.14)).toBe(140);
    expect(() => convertCurrency(100, 0)).toThrow(RangeError);
    const converted = convertBreakdown(fromNet(1000, 13), 0.14);
    expect(converted.net).toBe(140);
    expect(converted.net + converted.tax).toBeCloseTo(converted.gross, 2);
  });

  it("formatMoney 千分位两位小数", () => {
    expect(formatMoney(1234567.8)).toBe("1,234,567.80");
  });

  it("formatTaxSummary 带逐行、合计与换算", () => {
    const summary = summarizeLines(
      [{ description: "物料 A", quantity: 10, unitPrice: 100, rate: 13 }],
      { discount: 100 },
    );
    const text = formatTaxSummary(summary, {
      conversion: { rate: 0.14, currencyLabel: "USD" },
    });
    expect(text).toContain("物料 A");
    expect(text).toContain("整单折扣");
    expect(text).toContain("合计（CNY）");
    expect(text).toContain("USD");
  });
});
