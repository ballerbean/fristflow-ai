import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import TokenConsole from "@/app/ai/works/design-token-console/console";
import {
  DEFAULT_TOKEN_SETTINGS,
  buildTokenCss,
  formatRatio,
  parseTokenSettings,
} from "@/lib/token-console";

describe("设计令牌工作台 · 参数解析", () => {
  it("坏数据回落到默认值", () => {
    expect(parseTokenSettings("oops")).toEqual(DEFAULT_TOKEN_SETTINGS);
    expect(parseTokenSettings(null)).toEqual(DEFAULT_TOKEN_SETTINGS);
  });

  it("合并已存字段并把越界值夹回滑杆范围", () => {
    const parsed = parseTokenSettings(
      JSON.stringify({ unit: 99, ratio: 1.5, measure: 10, radius: -4, acc: "#123456", temp: "cool" }),
    );

    expect(parsed.unit).toBe(14);
    expect(parsed.ratio).toBe(1.5);
    expect(parsed.measure).toBe(40);
    expect(parsed.radius).toBe(0);
    expect(parsed.acc).toBe("#123456");
    expect(parsed.temp).toBe("cool");
    // 未提供的字段沿用默认
    expect(parsed.pad).toBe(DEFAULT_TOKEN_SETTINGS.pad);
    expect(parsed.elev).toBe(DEFAULT_TOKEN_SETTINGS.elev);
  });

  it("ratio 读数去掉多余尾零", () => {
    expect(formatRatio(1.25)).toBe("1.25");
    expect(formatRatio(1.05)).toBe("1.05");
    expect(formatRatio(1.4)).toBe("1.4");
  });
});

describe("设计令牌工作台 · :root 生成", () => {
  it("间距取 unit 整数倍，字号由 ratio 推导", () => {
    const css = buildTokenCss({
      ...DEFAULT_TOKEN_SETTINGS,
      unit: 8,
      ratio: 1.25,
      measure: 68,
      radius: 10,
      acc: "#123456",
    });

    expect(css).toContain("--space-1: 8px");
    expect(css).toContain("--space-2: 16px");
    expect(css).toContain("--space-8: 64px");
    expect(css).toContain("--text-lg: 20px");
    expect(css).toContain("--text-xl: 25px");
    expect(css).toContain("--measure: 68ch");
    expect(css).toContain("--radius: 10px");
    expect(css).toContain("--accent: #123456");
  });

  it("改变 unit / 色温后输出同步重写", () => {
    const css = buildTokenCss({
      ...DEFAULT_TOKEN_SETTINGS,
      unit: 4,
      temp: "cool",
      elev: 0,
      pad: 1.4,
    });

    expect(css).toContain("--space-4: 16px");
    expect(css).toContain("--pad-mult: 1.4");
    expect(css).toContain("--surface: #F3F5F7");
    expect(css).toContain("--elev: 0");
  });
});

describe("设计令牌工作台 · 页面结构", () => {
  it("渲染五个滑块、六个 AI 味开关、复制输出按钮与初始 :root", () => {
    const html = renderToStaticMarkup(<TokenConsole />);

    expect((html.match(/type="range"/g) ?? []).length).toBe(5);
    expect((html.match(/type="checkbox"/g) ?? []).length).toBe(6);
    expect(html).toContain(">复制</button>");
    expect(html).toContain("--text-base: 16px");
    expect(html).toContain("0 / 10");
  });
});
