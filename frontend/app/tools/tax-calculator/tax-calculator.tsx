"use client";

import { useMemo, useRef, useState } from "react";
import { copyText } from "@/lib/clipboard";
import {
  calcTax,
  convertCurrency,
  formatMoney,
  formatTaxSummary,
  summarizeLines,
  type TaxInputMode,
} from "@/lib/tax";
import styles from "../tools.module.css";

/** 通用税率档位示例（可改）；不预置任何项目的税码对应关系。 */
const RATE_PRESETS = ["0", "6", "9", "13"] as const;

function parseNumber(value: string): number {
  const trimmed = value.trim();
  // 只认十进制写法：拒绝 0x10、Infinity、千分位逗号等 Number() 的宽容解析。
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) return Number.NaN;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function parseOrZero(value: string): number {
  const parsed = parseNumber(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

interface LineRow {
  id: number;
  description: string;
  quantity: string;
  unitPrice: string;
  rate: string;
  includesTax: boolean;
}

const INITIAL_ROWS: LineRow[] = [
  { id: 1, description: "示例物料 A", quantity: "10", unitPrice: "100", rate: "13", includesTax: false },
  { id: 2, description: "示例服务 B", quantity: "2", unitPrice: "500", rate: "6", includesTax: false },
];

export default function TaxCalculator() {
  // ---- 三向反算 ----
  const [rate, setRate] = useState("13");
  const [fields, setFields] = useState<Record<TaxInputMode, string>>({
    net: "1000",
    tax: "130.00",
    gross: "1130.00",
  });
  const [lastEdited, setLastEdited] = useState<TaxInputMode>("net");
  const [singleError, setSingleError] = useState<string | null>(null);

  const recompute = (mode: TaxInputMode, amountValue: string, rateValue: string) => {
    const amount = parseNumber(amountValue);
    const rateNumber = parseNumber(rateValue);
    if (Number.isNaN(amount) || Number.isNaN(rateNumber) || rateNumber < 0) {
      setSingleError(null);
      return;
    }
    try {
      const result = calcTax(mode, amount, rateNumber);
      setSingleError(null);
      setFields((prev) => ({
        ...prev,
        net: mode === "net" ? prev.net : result.net.toFixed(2),
        tax: mode === "tax" ? prev.tax : result.tax.toFixed(2),
        gross: mode === "gross" ? prev.gross : result.gross.toFixed(2),
      }));
    } catch {
      setSingleError("税率为 0 时税额恒为 0，无法由税额反算；请改填不含税价或含税价。");
    }
  };

  const editField = (mode: TaxInputMode, value: string) => {
    setLastEdited(mode);
    setFields((prev) => ({ ...prev, [mode]: value }));
    recompute(mode, value, rate);
  };

  const editRate = (value: string) => {
    setRate(value);
    recompute(lastEdited, fields[lastEdited], value);
  };

  // ---- 多行汇总 ----
  const [rows, setRows] = useState<LineRow[]>(INITIAL_ROWS);
  const [discount, setDiscount] = useState("0");
  const [freight, setFreight] = useState("0");
  const [fxRate, setFxRate] = useState("");
  const [fxCurrency, setFxCurrency] = useState("USD");
  const [copied, setCopied] = useState(false);
  const nextId = useRef(INITIAL_ROWS.length + 1);

  const { summary, summaryError } = useMemo(() => {
    try {
      return {
        summary: summarizeLines(
          rows.map((row) => ({
            description: row.description,
            quantity: parseOrZero(row.quantity),
            unitPrice: parseOrZero(row.unitPrice),
            rate: parseOrZero(row.rate),
            priceIncludesTax: row.includesTax,
          })),
          { discount: parseOrZero(discount), freight: parseOrZero(freight) },
        ),
        summaryError: null as string | null,
      };
    } catch (error) {
      // 极值溢出/负税率等不让整页崩：保留空汇总并把原因说清。
      return {
        summary: summarizeLines([]),
        summaryError: error instanceof Error ? error.message : "输入超出可计算范围",
      };
    }
  }, [rows, discount, freight]);

  const fxRateNumber = parseNumber(fxRate);
  const hasConversion = !Number.isNaN(fxRateNumber) && fxRateNumber > 0;

  const updateRow = (id: number, patch: Partial<LineRow>) => {
    setRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const addRow = () => {
    const id = nextId.current;
    nextId.current += 1;
    setRows((prev) => [
      ...prev,
      { id, description: "", quantity: "1", unitPrice: "0", rate: "13", includesTax: false },
    ]);
  };

  const removeRow = (id: number) => {
    setRows((prev) => (prev.length <= 1 ? prev : prev.filter((row) => row.id !== id)));
  };

  const copySummary = async () => {
    if (summaryError) return; // 汇总算不出来时不复制空结果冒充对账文本
    const text = formatTaxSummary(summary, {
      currencyLabel: "CNY",
      conversion: hasConversion
        ? { rate: fxRateNumber, currencyLabel: fxCurrency.trim() || "USD" }
        : undefined,
    });
    if (await copyText(text)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const singleFields: { mode: TaxInputMode; label: string }[] = [
    { mode: "net", label: "不含税价" },
    { mode: "tax", label: "税额" },
    { mode: "gross", label: "含税价" },
  ];

  return (
    <>
      <section aria-labelledby="tax-single-title" className={styles.section}>
        <h2 className={styles.sectionTitle} id="tax-single-title">
          三向反算
        </h2>
        <p className={styles.sectionDescription}>
          任填一端，其余两端自动反算；金额四舍五入到分，含税价与不含税价 + 税额逐分对齐。
        </p>
        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>税率 %</span>
            <input
              className={styles.input}
              inputMode="decimal"
              onChange={(event) => editRate(event.target.value)}
              type="text"
              value={rate}
            />
          </label>
          {singleFields.map(({ mode, label }) => (
            <label className={styles.field} key={mode}>
              <span className={styles.fieldLabel}>{label}</span>
              <input
                className={`${styles.input} ${mode === lastEdited ? "" : styles.inputDerived}`}
                inputMode="decimal"
                onChange={(event) => editField(mode, event.target.value)}
                type="text"
                value={fields[mode]}
              />
            </label>
          ))}
        </div>
        <div aria-label="常用税率档位" className={styles.chips} role="group">
          {RATE_PRESETS.map((preset) => (
            <button
              aria-pressed={rate === preset}
              className={`${styles.chip} ${rate === preset ? styles.chipActive : ""}`}
              key={preset}
              onClick={() => editRate(preset)}
              type="button"
            >
              {preset}%
            </button>
          ))}
        </div>
        {singleError ? (
          <p className={styles.feedback} role="alert">
            {singleError}
          </p>
        ) : [fields.net, fields.tax, fields.gross, rate].some(
            (v) => Number.isNaN(parseNumber(v)),
          ) || parseNumber(rate) < 0 ? (
          <p className={styles.feedback} role="alert">
            输入不完整或税率为负：填好金额与非负税率后自动反算（当前显示的其余两端是上一次有效结果）。
          </p>
        ) : (
          <p aria-live="polite" className={styles.resultLine}>
            不含税 <span className={styles.resultStrong}>{formatMoney(parseOrZero(fields.net))}</span>
            {" + 税额 "}
            <span className={styles.resultStrong}>{formatMoney(parseOrZero(fields.tax))}</span>
            {" = 含税 "}
            <span className={styles.resultStrong}>{formatMoney(parseOrZero(fields.gross))}</span>
            {`（税率 ${rate || "0"}%）`}
          </p>
        )}
      </section>

      <section aria-labelledby="tax-lines-title" className={styles.section}>
        <h2 className={styles.sectionTitle} id="tax-lines-title">
          多行汇总
        </h2>
        <p className={styles.sectionDescription}>
          模拟 PO / 发票行核对：数量 × 单价 × 税率逐行算税；整单折扣与运费按各行
          不含税金额占比分摊（运费计入计税基数），分摊尾差自动补齐。
        </p>

        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">行说明</th>
                <th scope="col">数量</th>
                <th scope="col">单价</th>
                <th scope="col">含税单价</th>
                <th scope="col">税率 %</th>
                <th scope="col">不含税</th>
                <th scope="col">税额</th>
                <th scope="col">含税</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const result = summary.lines[index];
                return (
                  <tr key={row.id}>
                    <td>
                      <input
                        aria-label={`第 ${index + 1} 行说明`}
                        className={`${styles.input} ${styles.inputWide}`}
                        onChange={(event) => updateRow(row.id, { description: event.target.value })}
                        placeholder={`第 ${index + 1} 行`}
                        type="text"
                        value={row.description}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`第 ${index + 1} 行数量`}
                        className={styles.input}
                        inputMode="decimal"
                        onChange={(event) => updateRow(row.id, { quantity: event.target.value })}
                        type="text"
                        value={row.quantity}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`第 ${index + 1} 行单价`}
                        className={styles.input}
                        inputMode="decimal"
                        onChange={(event) => updateRow(row.id, { unitPrice: event.target.value })}
                        type="text"
                        value={row.unitPrice}
                      />
                    </td>
                    <td className={styles.checkboxCell}>
                      <input
                        aria-label={`第 ${index + 1} 行单价含税`}
                        checked={row.includesTax}
                        className={styles.checkbox}
                        onChange={(event) => updateRow(row.id, { includesTax: event.target.checked })}
                        type="checkbox"
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`第 ${index + 1} 行税率`}
                        className={styles.input}
                        inputMode="decimal"
                        onChange={(event) => updateRow(row.id, { rate: event.target.value })}
                        type="text"
                        value={row.rate}
                      />
                    </td>
                    <td>{result ? formatMoney(result.net) : "—"}</td>
                    <td>{result ? formatMoney(result.tax) : "—"}</td>
                    <td>{result ? formatMoney(result.gross) : "—"}</td>
                    <td>
                      <button
                        aria-label={`删除第 ${index + 1} 行`}
                        className={styles.iconButton}
                        disabled={rows.length <= 1}
                        onClick={() => removeRow(row.id)}
                        type="button"
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className={styles.actions}>
          <button className={styles.textButton} onClick={addRow} type="button">
            + 添加一行
          </button>
        </div>

        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>整单折扣（分摊到各行）</span>
            <input
              className={styles.input}
              inputMode="decimal"
              onChange={(event) => setDiscount(event.target.value)}
              type="text"
              value={discount}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>运费（分摊并计税）</span>
            <input
              className={styles.input}
              inputMode="decimal"
              onChange={(event) => setFreight(event.target.value)}
              type="text"
              value={freight}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>汇率（1 CNY = ? 目标币）</span>
            <input
              className={styles.input}
              inputMode="decimal"
              onChange={(event) => setFxRate(event.target.value)}
              placeholder="手动填写，如 0.14"
              type="text"
              value={fxRate}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>目标币种</span>
            <input
              className={styles.input}
              onChange={(event) => setFxCurrency(event.target.value)}
              type="text"
              value={fxCurrency}
            />
          </label>
        </div>

        {summaryError ? (
          <p className={styles.feedback} role="alert">
            多行汇总无法计算：{summaryError}。请检查数量、单价与税率（税率不能为负，金额不要超出可计算范围）。
          </p>
        ) : null}
        <div aria-live="polite" className={styles.summaryGrid}>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>不含税合计 CNY</span>
            <span className={styles.summaryValue}>{formatMoney(summary.totals.net)}</span>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>税额合计 CNY</span>
            <span className={styles.summaryValue}>{formatMoney(summary.totals.tax)}</span>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>含税合计 CNY</span>
            <span className={styles.summaryValue}>{formatMoney(summary.totals.gross)}</span>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>
              含税合计 {fxCurrency.trim() || "USD"}
              {hasConversion ? `（汇率 ${fxRate}）` : ""}
            </span>
            <span className={styles.summaryValue}>
              {hasConversion
                ? formatMoney(convertCurrency(summary.totals.gross, fxRateNumber))
                : "—"}
            </span>
          </div>
        </div>

        <div className={styles.actions}>
          <button className={styles.textButton} onClick={() => void copySummary()} type="button">
            复制结果文本 →
          </button>
          {copied && (
            <span aria-live="polite" className={styles.feedback}>
              已复制，可直接粘贴发给同事对账。
            </span>
          )}
        </div>
      </section>
    </>
  );
}
