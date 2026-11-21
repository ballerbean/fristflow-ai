import type { Metadata } from "next";
import { pageMetadata } from "@/lib/metadata";
import RollupExplorer from "./rollup";

export const metadata: Metadata = pageMetadata({
  title: "多级 BOM 展开与用量滚加",
  description:
    "用 8 层深的真实结构演示多级 BOM 展开：逐层折算单件用量与废品率，汇总到叶料用量表，并给出按假设单价折算的成本（单价为演示假设，非真实成本）。",
  path: "/ai/works/sap-cost-rollup",
});

export default function Page() {
  return <RollupExplorer />;
}
