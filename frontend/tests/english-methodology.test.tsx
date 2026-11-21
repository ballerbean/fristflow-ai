import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Methodology from "@/app/ai/works/english-methodology/methodology";
import {
  emptyGates,
  gateCount,
  readGates,
  serializeGates,
} from "@/lib/english-methodology";

describe("英语口语方法论 · 勾选持久化", () => {
  it("只认 s1/s2/s3 的 true，忽略未知键与非布尔值", () => {
    expect(readGates('{"s1":true,"s2":false,"s3":1,"s9":true}')).toEqual({
      s1: true,
      s2: false,
      s3: false,
    });
  });

  it("坏 JSON、空值与数组一律回到全未勾选", () => {
    for (const raw of ["not-json", "", "null", "[]", '"s1"']) {
      expect(readGates(raw)).toEqual(emptyGates());
    }
  });

  it("序列化后能原样读回，计数同步", () => {
    const gates = { s1: true, s2: false, s3: true };
    const raw = serializeGates(gates);

    expect(readGates(raw)).toEqual(gates);
    expect(gateCount(gates)).toBe(2);
    expect(gateCount(emptyGates())).toBe(0);
  });
});

describe("英语口语方法论 · 页面结构", () => {
  it("渲染六段提示词的复制按钮、三条过关勾选与进度", () => {
    const html = renderToStaticMarkup(<Methodology />);

    expect((html.match(/>复制<\/button>/g) ?? []).length).toBe(6);
    expect(html).not.toContain("已复制");
    expect((html.match(/type="checkbox"/g) ?? []).length).toBe(3);
    expect(html).toContain("0 / 3 过关");
    expect(html).toContain("三阶段路线");
    expect(html).toContain("六段 ChatGPT 提示词");
    expect(html).toContain("过关清单");
    expect(html).toContain("四条执行纪律");
  });
});
