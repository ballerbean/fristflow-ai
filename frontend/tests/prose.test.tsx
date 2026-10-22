import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Prose from "@/components/Prose";

describe("Prose", () => {
  it("renders GFM tables and /media images", () => {
    const markdown = [
      "| 列一 | 列二 |",
      "| --- | --- |",
      "| A | B |",
      "",
      "![示例图](/media/x.png)",
    ].join("\n");

    const html = renderToStaticMarkup(<Prose content={markdown} />);

    expect(html).toContain("<table>");
    expect(html).toContain("<th>列一</th>");
    expect(html).toContain("<td>A</td>");
    expect(html).toContain("<img");
    expect(html).toContain('src="/media/x.png"');
  });

  it("rejects javascript: image sources", () => {
    const html = renderToStaticMarkup(
      <Prose content={"![x](javascript:alert(1))"} />,
    );

    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<img");
  });

  it("renders external https images without a referrer", () => {
    const html = renderToStaticMarkup(
      <Prose content={"![图](https://example.com/a.png)"} />,
    );

    expect(html).toContain('src="https://example.com/a.png"');
    expect(html).toContain('referrerPolicy="no-referrer"');
  });
});
