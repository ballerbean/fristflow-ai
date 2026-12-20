import { describe, expect, it } from "vitest";
import { SAP_KNOWLEDGE } from "@/lib/sap-knowledge";
import {
  SAP_GRAPH_DOMAINS,
  SAP_GRAPH_EDGES,
  SAP_GRAPH_HREF,
  SAP_GRAPH_NODES,
  sapGraphIncoming,
  sapGraphNeighbors,
  sapGraphNodeHref,
  sapGraphOutgoing,
  sapKnowledgeNeighbors,
  sapKnowledgeNodes,
  sapNodeKnowledgeEntryIds,
} from "@/lib/sap-graph";
import { WORKS } from "@/lib/works";
import { NAV_ZONES, activeNavZoneId } from "@/lib/navigation";

describe("SAP 后勤知识图谱数据", () => {
  it("55 节点 / 107 边 / 11 域且 id 唯一、边引用完整", () => {
    expect(SAP_GRAPH_NODES.length).toBe(55);
    expect(SAP_GRAPH_EDGES.length).toBe(107);
    expect(SAP_GRAPH_DOMAINS.length).toBe(11);
    const ids = new Set(SAP_GRAPH_NODES.map((node) => node.id));
    expect(ids.size).toBe(55);
    for (const [from, to] of SAP_GRAPH_EDGES) {
      expect(ids.has(from)).toBe(true);
      expect(ids.has(to)).toBe(true);
      expect(from).not.toBe(to);
    }
    for (const domain of SAP_GRAPH_DOMAINS) {
      expect(
        SAP_GRAPH_NODES.some((node) => node.domain === domain.id),
      ).toBe(true);
    }
  });

  it("每节点有文案、T-Code、表与分级，覆盖 SD/QM/WM", () => {
    for (const node of SAP_GRAPH_NODES) {
      expect(node.label.length).toBeGreaterThan(0);
      expect(node.description.length).toBeGreaterThan(10);
      expect(node.tip.length).toBeGreaterThan(5);
      expect(node.tcodes.length).toBeGreaterThan(0);
      expect(node.tables.length).toBeGreaterThan(0);
      expect(["已审阅", "工作稿"]).toContain(node.reviewStatus);
    }
    for (const domain of ["sd", "qm", "wm"] as const) {
      expect(
        SAP_GRAPH_NODES.filter((node) => node.domain === domain).length,
      ).toBeGreaterThan(0);
    }
  });

  it("反链/出边/邻居来自边数据且互相对应", () => {
    // 边 po -> gr 与 pr -> po 是图谱既有边
    expect(sapGraphOutgoing("po").map((node) => node.id)).toContain("gr");
    expect(sapGraphIncoming("po").map((node) => node.id)).toContain("pr");
    const neighbors = sapGraphNeighbors("po").map((node) => node.id);
    expect(neighbors).toContain("gr");
    expect(neighbors).toContain("pr");
    expect(neighbors).not.toContain("po");
    expect(sapGraphNodeHref("po")).toBe("/ai/sap-knowledge/nodes/po");
  });

  it("专题条目全部映射到存在的概念节点，邻居排除自身概念", () => {
    const ids = new Set(SAP_GRAPH_NODES.map((node) => node.id));
    for (const entry of SAP_KNOWLEDGE) {
      const nodes = sapKnowledgeNodes(entry.id);
      expect(nodes.length).toBeGreaterThan(0);
      for (const node of nodes) expect(ids.has(node.id)).toBe(true);
      const own = new Set(nodes.map((node) => node.id));
      for (const neighbor of sapKnowledgeNeighbors(entry.id)) {
        expect(own.has(neighbor.id)).toBe(false);
      }
    }
    expect(sapNodeKnowledgeEntryIds("po")).toContain("p2p-end-to-end");
  });
});

describe("作品卡证据字段与图谱入口", () => {
  it("图谱卡已改名且链接新路由，证据含 55/107", () => {
    const graph = WORKS.find((work) => work.slug === "sap-logistics");
    expect(graph?.title).toBe("SAP 后勤知识图谱 · SAP 小镇");
    expect(graph?.href).toBe(SAP_GRAPH_HREF);
    expect(graph?.href).toBe("/demos/sap-logistics/");
    expect(graph?.description).toContain("55 个节点");
    expect(graph?.description).toContain("107 条");
    expect(graph?.evidence.join(" ")).toContain("55");
    expect(WORKS.some((work) => work.href === "/demos/sap-mm/")).toBe(false);
  });

  it("每件作品都有证据字段", () => {
    for (const work of WORKS) {
      expect(work.evidence.length).toBeGreaterThan(0);
    }
  });
});

describe("主导航四区", () => {
  it("档案/知识/实验室/记录且强内容在子链接里", () => {
    expect(NAV_ZONES.map((zone) => zone.label)).toEqual([
      "档案",
      "知识",
      "实验室",
      "记录",
    ]);
    const allHrefs = NAV_ZONES.flatMap((zone) =>
      zone.links.map((link) => link.href),
    );
    expect(allHrefs).toContain("/demos/sap-logistics/");
    expect(allHrefs).toContain("/ai/sap-knowledge");
    expect(allHrefs).toContain("/ai/works");
    expect(allHrefs).toContain("/resume");
  });

  it("路径归属不串区：/ai 归实验室，专题归知识", () => {
    expect(activeNavZoneId("/resume")).toBe("profile");
    expect(activeNavZoneId("/work/abc")).toBe("profile");
    expect(activeNavZoneId("/ai/sap-knowledge")).toBe("knowledge");
    expect(activeNavZoneId("/ai/sap-knowledge/nodes/po")).toBe("knowledge");
    expect(activeNavZoneId("/ai/x-picks")).toBe("knowledge");
    expect(activeNavZoneId("/ai/works")).toBe("labs");
    expect(activeNavZoneId("/ai")).toBe("labs");
    expect(activeNavZoneId("/english")).toBe("labs");
    expect(activeNavZoneId("/notes")).toBe("records");
    expect(activeNavZoneId("/")).toBeUndefined();
  });
});
