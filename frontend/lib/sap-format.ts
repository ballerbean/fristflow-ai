/**
 * SAP 两个分析页共用的数字格式化：一律无衬线 + tabular-nums 呈现，
 * 千分位用英文分隔符（数据是 SAP 物料号与用量，不做中文万/亿折算）。
 */

export function formatInt(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

/** 用量：最多 4 位小数，末尾零不补（BOM 用量从 0.0001 到 8.436 跨四个数量级）。 */
export function formatQty(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

/** 金额：固定两位小数。 */
export function formatMoney(value: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatPercent(share: number, digits = 1): string {
  return `${(share * 100).toFixed(digits)}%`;
}
