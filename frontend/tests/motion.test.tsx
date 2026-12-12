import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CountUp, MagneticLink } from "@/components/motion";

describe("方案 A 动效件降级语义", () => {
  it("CountUp 服务端直接渲染终值（无 JS 也可读）", () => {
    const html = renderToStaticMarkup(<CountUp value={42} />);
    expect(html).toContain(">42</span>");
  });

  it("MagneticLink 渲染为普通站内链接", () => {
    const html = renderToStaticMarkup(
      <MagneticLink className="home-hero__cta" href="/resume">
        查看简历 <span aria-hidden="true">→</span>
      </MagneticLink>,
    );
    expect(html).toContain('href="/resume"');
    expect(html).toContain("查看简历");
    expect(html).not.toContain("target=");
  });
});
