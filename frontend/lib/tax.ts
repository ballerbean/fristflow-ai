/**
 * 税额 / 金额计算（工具箱 T3）：纯函数，无外部数据。
 * 约定：税率一律用百分比数（13 表示 13%）；金额四舍五入到 2 位小数；
 * 含税价 = 不含税价 + 税额，三者任一可反算其余两者。
 * 不预置任何真实项目税码与税率对应关系，档位由使用者自填。
 */

export interface TaxBreakdown {
  /** 不含税金额。 */
  net: number;
  /** 税额。 */
  tax: number;
  /** 含税金额（恒等于 net + tax，逐分对齐）。 */
  gross: number;
  /** 税率（百分比数，13 = 13%）。 */
  rate: number;
}

export type TaxInputMode = "net" | "gross" | "tax";

/** 金额四舍五入到分；负数按绝对值进位（红字单据与正数对称）。 */
export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError(`金额不是有限数：${value}`);
  const sign = value < 0 ? -1 : 1;
  const rounded = (sign * Math.round((Math.abs(value) + 1e-9) * 100)) / 100;
  return rounded === 0 ? 0 : rounded; // 归一 -0，避免 formatMoney 出 "-0.00"
}

function assertRate(rate: number): void {
  if (!Number.isFinite(rate) || rate < 0) {
    throw new RangeError(`税率必须是非负数：${rate}`);
  }
}

/** 组装三件套：税额先取整，含税价由不含税价 + 税额推出，保证逐分对齐。 */
function breakdown(net: number, rate: number): TaxBreakdown {
  const roundedNet = roundMoney(net);
  const tax = roundMoney((roundedNet * rate) / 100);
  return { net: roundedNet, tax, gross: roundMoney(roundedNet + tax), rate };
}

/** 已知不含税价 → 税额与含税价。 */
export function fromNet(net: number, rate: number): TaxBreakdown {
  assertRate(rate);
  return breakdown(net, rate);
}

/** 已知含税价 → 不含税价与税额（税额 = 含税价 − 不含税价，逐分对齐）。 */
export function fromGross(gross: number, rate: number): TaxBreakdown {
  assertRate(rate);
  const roundedGross = roundMoney(gross);
  const net = roundMoney(roundedGross / (1 + rate / 100));
  return { net, tax: roundMoney(roundedGross - net), gross: roundedGross, rate };
}

/** 已知税额 → 不含税价与含税价。税率为 0 时税额恒为 0，无法反算，抛错。 */
export function fromTax(tax: number, rate: number): TaxBreakdown {
  assertRate(rate);
  if (rate === 0) throw new RangeError("税率为 0 时无法由税额反算金额");
  const roundedTax = roundMoney(tax);
  const net = roundMoney((roundedTax * 100) / rate);
  return { net, tax: roundedTax, gross: roundMoney(net + roundedTax), rate };
}

/** 三向反算统一入口：mode 指明 amount 是哪一端。 */
export function calcTax(mode: TaxInputMode, amount: number, rate: number): TaxBreakdown {
  if (mode === "net") return fromNet(amount, rate);
  if (mode === "gross") return fromGross(amount, rate);
  if (mode === "tax") return fromTax(amount, rate);
  throw new RangeError(`未知计算模式：${String(mode)}`);
}

export interface TaxLineInput {
  /** 行说明（可选，复制文本时带出）。 */
  description?: string;
  quantity: number;
  unitPrice: number;
  /** 税率（百分比数）。 */
  rate: number;
  /** 单价是否已含税；默认不含税。 */
  priceIncludesTax?: boolean;
}

export interface TaxLineResult extends TaxLineInput {
  /** 分摊折扣/运费前的不含税行金额。 */
  baseNet: number;
  /** 本行分摊到的折扣（正数表示减项）。 */
  discountShare: number;
  /** 本行分摊到的运费（计入计税基数）。 */
  freightShare: number;
  /** 分摊后的不含税金额（计税基数）。 */
  net: number;
  tax: number;
  gross: number;
}

export interface TaxSummary {
  lines: TaxLineResult[];
  totals: {
    baseNet: number;
    discount: number;
    freight: number;
    net: number;
    tax: number;
    gross: number;
  };
}

/**
 * 按权重分摊总额（折扣、运费）：逐行四舍五入，尾差补到权重最大的一行，
 * 保证分摊之和与总额逐分相等。权重全为 0 时等分；无行时返回空数组。
 */
export function allocateAmount(total: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return [];
  if (weights.some((w) => !Number.isFinite(w))) {
    throw new RangeError("分摊权重必须是有限数");
  }
  const roundedTotal = roundMoney(total);
  const weightSum = weights.reduce((sum, w) => sum + Math.abs(w), 0);
  const shares = weights.map((w) =>
    roundMoney(
      weightSum === 0 ? roundedTotal / weights.length : (roundedTotal * Math.abs(w)) / weightSum,
    ),
  );
  const diff = roundMoney(roundedTotal - shares.reduce((sum, s) => sum + s, 0));
  if (diff !== 0) {
    let target = 0;
    weights.forEach((w, i) => {
      if (Math.abs(w) > Math.abs(weights[target])) target = i;
    });
    shares[target] = roundMoney(shares[target] + diff);
  }
  return shares;
}

/**
 * 多行汇总：数量 × 单价 × 税率，模拟 PO / 发票行核对。
 * 整单折扣与运费按各行不含税金额占比分摊（运费计入计税基数），
 * 逐行算税后汇总，合计与逐行之和逐分一致。
 */
export function summarizeLines(
  lines: readonly TaxLineInput[],
  options: { discount?: number; freight?: number } = {},
): TaxSummary {
  const discount = roundMoney(options.discount ?? 0);
  const freight = roundMoney(options.freight ?? 0);
  const baseNets = lines.map((line, i) => {
    assertRate(line.rate);
    if (!Number.isFinite(line.quantity) || !Number.isFinite(line.unitPrice)) {
      throw new RangeError(`第 ${i + 1} 行数量与单价必须是有限数`);
    }
    const amount = line.quantity * line.unitPrice;
    return line.priceIncludesTax ? fromGross(amount, line.rate).net : roundMoney(amount);
  });
  const discountShares = allocateAmount(discount, baseNets);
  const freightShares = allocateAmount(freight, baseNets);

  const results: TaxLineResult[] = lines.map((line, i) => {
    const net = roundMoney(baseNets[i] - discountShares[i] + freightShares[i]);
    const tax = roundMoney((net * line.rate) / 100);
    return {
      ...line,
      baseNet: baseNets[i],
      discountShare: discountShares[i],
      freightShare: freightShares[i],
      net,
      tax,
      gross: roundMoney(net + tax),
    };
  });

  const sum = (pick: (line: TaxLineResult) => number): number =>
    roundMoney(results.reduce((total, line) => total + pick(line), 0));
  return {
    lines: results,
    totals: {
      baseNet: sum((l) => l.baseNet),
      discount,
      freight,
      net: sum((l) => l.net),
      tax: sum((l) => l.tax),
      gross: sum((l) => l.gross),
    },
  };
}

/** 汇率换算：amount × rate，四舍五入到分。rate 为「1 单位原币 = rate 单位目标币」。 */
export function convertCurrency(amount: number, rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new RangeError(`汇率必须是正数：${rate}`);
  }
  return roundMoney(amount * rate);
}

/** 三件套整体换算：含税价由换算后的不含税价 + 税额推出，逐分对齐。 */
export function convertBreakdown(breakdownValue: TaxBreakdown, rate: number): TaxBreakdown {
  const net = convertCurrency(breakdownValue.net, rate);
  const tax = convertCurrency(breakdownValue.tax, rate);
  return { net, tax, gross: roundMoney(net + tax), rate: breakdownValue.rate };
}

/** 金额格式化：千分位 + 2 位小数，供页面与复制文本共用。 */
export function formatMoney(value: number): string {
  return roundMoney(value).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * 把汇总结果拼成可直接发给同事对账的纯文本。
 * currencyLabel 为币种标注（如 CNY），conversion 可选带出换算后含税合计。
 */
export function formatTaxSummary(
  summary: TaxSummary,
  options: {
    currencyLabel?: string;
    conversion?: { rate: number; currencyLabel: string };
  } = {},
): string {
  const currency = options.currencyLabel ?? "CNY";
  const rows = summary.lines.map((line, i) => {
    const name = line.description?.replace(/\s+/g, " ").trim() || `第 ${i + 1} 行`;
    return `${name}：${line.quantity} × ${formatMoney(line.unitPrice)}${line.priceIncludesTax ? "（含税单价）" : ""}，税率 ${line.rate}%，不含税 ${formatMoney(line.net)}，税额 ${formatMoney(line.tax)}，含税 ${formatMoney(line.gross)}`;
  });
  const { totals } = summary;
  const tail = [
    ...(totals.discount !== 0
      ? [`整单折扣：${totals.discount > 0 ? "-" : ""}${formatMoney(totals.discount)}（已分摊到各行）`]
      : []),
    ...(totals.freight !== 0 ? [`运费：${formatMoney(totals.freight)}（已分摊到各行并计税）`] : []),
    `合计（${currency}）：不含税 ${formatMoney(totals.net)}，税额 ${formatMoney(totals.tax)}，含税 ${formatMoney(totals.gross)}`,
  ];
  if (options.conversion) {
    const converted = convertCurrency(totals.gross, options.conversion.rate);
    tail.push(
      `按汇率 ${options.conversion.rate} 换算含税合计：${formatMoney(converted)} ${options.conversion.currencyLabel}`,
    );
  }
  return [...rows, ...tail].join("\n");
}
