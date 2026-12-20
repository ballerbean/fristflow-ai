"use client";
import { useMemo, useState } from "react";
import { DEFAULT_FS_DRAFT, FS_SCENARIO_LABELS, buildFsMarkdown, validateFsDraft, type FsDraft, type FsField } from "@/lib/fs-template";
import styles from "../tools.module.css";

export default function FsGenerator() {
  const [draft, setDraft] = useState<FsDraft>(DEFAULT_FS_DRAFT);
  const markdown = useMemo(() => buildFsMarkdown(draft), [draft]);
  const warnings = useMemo(() => validateFsDraft(draft), [draft]);
  const [copyState, setCopyState] = useState<"idle" | "ok" | "fail">("idle");
  const set = (patch: Partial<FsDraft>): void => setDraft((d) => ({ ...d, ...patch }));
  const setField = (i: number, patch: Partial<FsField>): void =>
    set({ fields: draft.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  function download(): void {
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "interface-fs.md"; a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const text = (label: string, value: string, onChange: (v: string) => void) => (
    <label className={styles.field}><span className={styles.fieldLabel}>{label}</span>
      <textarea className={styles.input} rows={3} value={value} onChange={(e) => onChange(e.target.value)} /></label>
  );
  return (
    <section className={styles.section}>
      <div className={styles.formGrid}>
        <label className={styles.field}><span className={styles.fieldLabel}>接口名称</span>
          <input className={styles.input} value={draft.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className={styles.field}><span className={styles.fieldLabel}>场景</span>
          <select className={styles.input} value={draft.scenario} onChange={(e) => set({ scenario: e.target.value as FsDraft["scenario"] })}>
            {(Object.keys(FS_SCENARIO_LABELS) as FsDraft["scenario"][]).map((k) => <option key={k} value={k}>{FS_SCENARIO_LABELS[k]}</option>)}
          </select></label>
      </div>
      {text("背景", draft.background, (v) => set({ background: v }))}
      {text("触发方式", draft.trigger, (v) => set({ trigger: v }))}
      {text("幂等", draft.idempotency, (v) => set({ idempotency: v }))}
      <h2 className={styles.sectionTitle}>字段映射</h2>
      {draft.fields.map((f, i) => (
        <div className={styles.formGrid} key={i}>
          <input aria-label="源字段" className={styles.input} value={f.source} onChange={(e) => setField(i, { source: e.target.value })} />
          <input aria-label="目标字段" className={styles.input} value={f.target} onChange={(e) => setField(i, { target: e.target.value })} />
          <input aria-label="类型" className={styles.input} value={f.type} onChange={(e) => setField(i, { type: e.target.value })} />
          <input aria-label="规则" className={styles.input} value={f.rule} onChange={(e) => setField(i, { rule: e.target.value })} />
          <label className={styles.checkbox}><input type="checkbox" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} /> 必填</label>
          <button className={styles.textButton} type="button" onClick={() => set({ fields: draft.fields.filter((_, j) => j !== i) })}>删除行</button>
        </div>
      ))}
      <div className={styles.chips}>
        <button className={styles.chip} type="button" onClick={() => set({ fields: [...draft.fields, { source: "", target: "", type: "string", required: false, rule: "" }] })}>新增字段行</button>
      </div>
      {text("业务规则", draft.rules, (v) => set({ rules: v }))}
      {text("异常与重试", draft.exceptions, (v) => set({ exceptions: v }))}
      {text("待确认清单（分号分隔）", draft.openItems, (v) => set({ openItems: v }))}
      <div className={styles.chips}>
        <button className={styles.chip} type="button" onClick={download}>导出 Markdown</button>
        <button className={styles.chip} type="button" onClick={() => {
          if (!navigator.clipboard) { setCopyState("fail"); return; }
          navigator.clipboard.writeText(markdown).then(() => setCopyState("ok"), () => setCopyState("fail"));
        }}>复制 Markdown</button>
        {copyState === "ok" ? <span className={styles.note}>已复制。</span> : null}
        {copyState === "fail" ? <span className={styles.note}>复制失败（浏览器未授权），请用「导出 Markdown」或手动复制预览。</span> : null}
      </div>
      {warnings.length > 0 ? (
        <div>
          <h2 className={styles.sectionTitle}>导出前自查（{warnings.length} 项）</h2>
          <ul className={styles.toolList}>
            {warnings.map((w, i) => <li className={styles.toolItem} key={`${i}-${w}`}><div className={styles.toolLink}><span className={styles.toolDesc}>{w}</span></div></li>)}
          </ul>
        </div>
      ) : <p className={styles.note}>导出前自查通过：字段成对、无重复目标字段、关键段落齐全。</p>}
      <h2 className={styles.sectionTitle}>预览</h2>
      <pre className={styles.note} style={{ whiteSpace: "pre-wrap" }}>{markdown}</pre>
    </section>
  );
}
