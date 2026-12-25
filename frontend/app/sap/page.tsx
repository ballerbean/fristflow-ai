import CategoryPage from "@/components/workbench/CategoryPage";
import { SAP_GRAPH_HREF } from "@/lib/sap-graph";
export default function SapPage() {
  return <CategoryPage title="SAP" intro="本职线：后勤知识图谱、接口方法论与 MM 知识沉淀（脱敏公开版）。" entries={[
    { icon: "town", tag: "图谱", title: "SAP 后勤知识图谱 · SAP小镇", desc: "MM/SD/QM/WM 55 节点可玩图谱。", href: SAP_GRAPH_HREF },
    { icon: "book", tag: "专题", title: "SAP 知识专题", desc: "MM 核心流程与配置笔记。", href: "/ai/sap-knowledge" },
    { icon: "link", tag: "接口", title: "接口集成专题", desc: "SAP 与外部系统对接的方法论与踩坑。", href: "/ai/interface-integration" },
    { icon: "grid", tag: "概念", title: "图谱概念页", desc: "图谱节点逐个深读。", href: "/ai/sap-knowledge/nodes" },
  ]} />;
}
