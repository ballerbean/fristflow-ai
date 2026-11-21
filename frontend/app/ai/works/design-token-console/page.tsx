import type { Metadata } from "next";
import { pageMetadata } from "@/lib/metadata";
import TokenConsole from "./console";

export const metadata: Metadata = pageMetadata({
  title: "设计令牌工作台",
  description:
    "把美观拆成可改的数字：拖动字阶、行长、间距、圆角、阴影与主色，画布实时重绘，并可复制当前 :root 令牌。",
  path: "/ai/works/design-token-console",
});

export default function Page() {
  return <TokenConsole />;
}
