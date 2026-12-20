/**
 * 接口 FS 模板生成器核心（纯函数）：输入结构化字段，输出五段式 Markdown。
 * 纯前端运行、数据不上传；默认示例为虚构「采购订单同步」场景。
 */
export interface FsField { source: string; target: string; type: string; required: boolean; rule: string }
export interface FsDraft {
  name: string; scenario: "push-in" | "push-out" | "query";
  background: string; trigger: string; idempotency: string;
  fields: FsField[]; rules: string; exceptions: string; openItems: string;
}
export const FS_SCENARIO_LABELS: Record<FsDraft["scenario"], string> = {
  "push-in": "外围系统推 SAP 建单", "push-out": "SAP 推外围同步", query: "查询类接口",
};
export const DEFAULT_FS_DRAFT: FsDraft = {
  name: "采购订单同步接口（虚构示例）",
  scenario: "push-out",
  background: "采购订单审批完成后，同步给供应商协同平台供确认与送货。",
  trigger: "审批完成状态事件后，定时扫描待发送清单逐单发送。",
  idempotency: "以采购订单号为业务键；发送成功且对方返回成功码才回写已发送标记。",
  fields: [
    { source: "订单号", target: "poNum", type: "string", required: true, rule: "业务键，全局唯一" },
    { source: "供应商编码", target: "supplierCode", type: "string", required: true, rule: "两边同码，联调前确认" },
    { source: "物料编码", target: "materialCode", type: "string", required: true, rule: "两边同码，联调前确认" },
    { source: "订购数量", target: "quantity", type: "number", required: true, rule: "大于 0，单位见 unit" },
    { source: "计量单位", target: "unit", type: "string", required: true, rule: "经单位映射表转换" },
    { source: "需求日期", target: "needByDate", type: "date", required: false, rule: "精度到天，时区口径待确认" },
  ],
  rules: "只同步审批完成的新增与变更订单；取消走独立取消通道，不在本接口删除。",
  exceptions: "对方返回业务失败码不回写标记，下轮自动重发；连续失败 3 次告警进异常池。",
  openItems: "供应商/物料/税码/币种是否同码；日期精度；变更后数量价格是否可改。",
};
/** 表格单元格：转义反斜杠与竖线，换行压成空格，避免撑破 Markdown 表格。 */
function cell(v: unknown): string {
  return String(v ?? "").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
}
/** 单行文本：标题/概述条目不允许换行注入新章节。 */
function line(v: unknown): string { return String(v ?? "").replace(/\s+/g, " ").trim(); }
function fieldsOf(d: FsDraft): FsField[] {
  return Array.isArray(d.fields) ? d.fields.filter((f) => f && typeof f === "object") : [];
}
/** 导出前自查：重复目标字段、半填行、必填缺目标、关键段落为空。 */
export function validateFsDraft(d: FsDraft): string[] {
  const warnings: string[] = [];
  if (!line(d.name)) warnings.push("接口名称为空，导出将用默认标题。");
  if (!FS_SCENARIO_LABELS[d.scenario]) warnings.push("场景未识别，请重新选择场景。");
  for (const [label, value] of [["背景", d.background], ["触发方式", d.trigger], ["幂等", d.idempotency], ["业务规则", d.rules], ["异常与重试", d.exceptions]] as const) {
    if (!line(value)) warnings.push(`「${label}」为空，导出将标（待填）。`);
  }
  const fields = fieldsOf(d);
  const filled = fields.filter((f) => line(f.source) || line(f.target));
  if (filled.length === 0) warnings.push("字段映射为空，至少填一行源/目标字段。");
  const seenTargets = new Set<string>();
  fields.forEach((f, i) => {
    const source = line(f.source); const target = line(f.target);
    if ((source && !target) || (!source && target)) warnings.push(`第 ${i + 1} 行字段只填了一边（源/目标需成对）。`);
    if (!source && !target && line(f.rule)) warnings.push(`第 ${i + 1} 行只有规则没有字段名，导出时会被丢弃。`);
    if (f.required && !target) warnings.push(`第 ${i + 1} 行标了必填但目标字段为空。`);
    const key = target.toLowerCase();
    if (key && seenTargets.has(key)) warnings.push(`目标字段「${target}」重复出现，请确认是否为同一字段。`);
    if (key) seenTargets.add(key);
  });
  return warnings;
}
export function buildFsMarkdown(d: FsDraft): string {
  const rows = fieldsOf(d).filter((f) => line(f.source) || line(f.target))
    .map((f) => `| ${cell(f.source)} | ${cell(f.target)} | ${cell(f.type)} | ${f.required ? "是" : "否"} | ${cell(f.rule)} |`)
    .join("\n");
  const open = String(d.openItems ?? "").split(/[；;\n]/).map((s) => line(s)).filter(Boolean)
    .map((s) => `- [ ] ${s}`).join("\n") || "- [ ] （无）";
  return [
    `# ${line(d.name) || "接口功能说明书"}`, "",
    "## 一、接口概述", "",
    `- 场景：${FS_SCENARIO_LABELS[d.scenario] ?? "（场景待确认）"}`,
    `- 背景：${line(d.background) || "（待填）"}`,
    `- 触发方式：${line(d.trigger) || "（待填）"}`,
    `- 幂等：${line(d.idempotency) || "（待填）"}`, "",
    "## 二、字段映射", "",
    "| 源字段 | 目标字段 | 类型 | 必填 | 取值/校验规则 |",
    "| --- | --- | --- | --- | --- |",
    rows || "| （待填） | | | | |", "",
    "## 三、业务规则", "", String(d.rules ?? "").trim() || "（待填）", "",
    "## 四、异常与重试", "", String(d.exceptions ?? "").trim() || "（待填）", "",
    "## 五、待确认清单", "", open, "",
    "> 本文档由站内 FS 模板生成器导出，示例数据为虚构；真实项目字段请勿填入公开页面。",
  ].join("\n");
}
