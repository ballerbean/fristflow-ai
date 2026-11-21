import type { Metadata } from "next";
import { pageMetadata } from "@/lib/metadata";
import Methodology from "./methodology";

export const metadata: Metadata = pageMetadata({
  title: "流利英语口语方法论",
  description:
    "三阶段口语路线：教材打底、表达扩展、真实语料；六段可直接粘贴的 ChatGPT 提示词、过关清单与四条执行纪律。",
  path: "/ai/works/english-methodology",
});

export default function Page() {
  return <Methodology />;
}
