import type { Metadata } from "next";
import { pageMetadata } from "@/lib/metadata";
import HealthReport from "./health";

export const metadata: Metadata = pageMetadata({
  title: "SAP 主数据体检报告",
  description:
    "4,502 个物料、5,305 行 BOM、6,802 行路由的结构体检：工时字段为空、BOM 引用缺主数据、产品层次塌陷三类问题，附业务影响与修复动作，以及全部达标的一致性检查。",
  path: "/ai/works/sap-data-health",
});

export default function Page() {
  return <HealthReport />;
}
