/**
 * 设计令牌工作台的参数与 `:root` 生成逻辑。
 *
 * 这里的十六进制色值只属于「被演示的画布」——画布本身就是要展示改色后的效果，
 * 页面外壳（控制台、标题、按钮）一律走 globals.css 的站点令牌。
 */
export const TOKEN_STORAGE_KEY = "token-console-v1";

export type Temperature = "warm" | "neutral" | "cool";

export interface TokenSettings {
  unit: number;
  ratio: number;
  measure: number;
  radius: number;
  pad: number;
  elev: number;
  acc: string;
  accName: string;
  temp: Temperature;
}

export interface AccentSwatch {
  value: string;
  name: string;
}

export const DEFAULT_TOKEN_SETTINGS: TokenSettings = {
  unit: 8,
  ratio: 1.25,
  measure: 68,
  radius: 10,
  pad: 1,
  elev: 1,
  acc: "#B23A1E",
  accName: "深橙",
  temp: "warm",
};

export const ACCENT_SWATCHES: readonly AccentSwatch[] = [
  { value: "#B23A1E", name: "深橙" },
  { value: "#2A5CAA", name: "钴蓝" },
  { value: "#A65B33", name: "赭石" },
  { value: "#3D4451", name: "石墨" },
  { value: "#6B4E9B", name: "AI 默认紫 · 慎用" },
] as const;

/** 画布中性色温档位（演示数据）。 */
export const TEMPERATURE_RAMPS: Record<
  Temperature,
  { label: string; bg: string; ink: string; mut: string; fai: string; line: string }
> = {
  warm: {
    label: "暖",
    bg: "#FFFFFF",
    ink: "#171717",
    mut: "#6E6F71",
    fai: "#8A8B8D",
    line: "#D5D5D2",
  },
  neutral: {
    label: "中性",
    bg: "#F4F3EF",
    ink: "#171717",
    mut: "#5C5C5A",
    fai: "#7B7B79",
    line: "#E1E1DF",
  },
  cool: {
    label: "冷",
    bg: "#F3F5F7",
    ink: "#15181C",
    mut: "#5A6270",
    fai: "#767F8E",
    line: "#DDE2E8",
  },
};

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** 解析 localStorage 原文；坏数据与越界值回落到默认，保证画布永远可渲染。 */
export function parseTokenSettings(raw: string | null | undefined): TokenSettings {
  const settings = { ...DEFAULT_TOKEN_SETTINGS };
  if (!raw) return settings;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return settings;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return settings;
  const value = parsed as Record<string, unknown>;

  const unit = finiteNumber(value.unit);
  if (unit !== null) settings.unit = clamp(unit, 4, 14);
  const ratio = finiteNumber(value.ratio);
  if (ratio !== null) settings.ratio = clamp(ratio, 1.05, 1.6);
  const measure = finiteNumber(value.measure);
  if (measure !== null) settings.measure = clamp(measure, 40, 95);
  const radius = finiteNumber(value.radius);
  if (radius !== null) settings.radius = clamp(radius, 0, 22);
  const pad = finiteNumber(value.pad);
  if (pad !== null) settings.pad = clamp(pad, 0.75, 1.4);
  const elev = finiteNumber(value.elev);
  if (elev !== null) settings.elev = clamp(elev, 0, 2.5);

  if (typeof value.acc === "string" && HEX_COLOR.test(value.acc)) settings.acc = value.acc;
  if (typeof value.accName === "string" && value.accName.trim()) {
    settings.accName = value.accName.trim();
  }
  if (value.temp === "warm" || value.temp === "neutral" || value.temp === "cool") {
    settings.temp = value.temp;
  }
  return settings;
}

/** 1.25 → "1.25"；1.050 → "1.05"；1.4 → "1.4"。 */
export function formatRatio(ratio: number): string {
  return ratio.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}

/** 控制台上方的一行摘要。 */
export function tokenSummary(settings: TokenSettings): string {
  return `unit ${settings.unit} · ratio ${formatRatio(settings.ratio)} · r ${settings.radius}`;
}

/** 生成的 `:root` 代码块：与滑块当前值严格同源。 */
export function buildTokenCss(settings: TokenSettings): string {
  const unit = settings.unit;
  const ratio = formatRatio(settings.ratio);
  const ramp = TEMPERATURE_RAMPS[settings.temp];
  const base = 16;
  const round = (value: number) => Math.round(value * 100) / 100;

  return `:root{
  /* 空间 · 全部取自 unit 的整数倍 */
  --space-1: ${unit}px;      --space-2: ${unit * 2}px;      --space-3: ${unit * 3}px;
  --space-4: ${unit * 4}px;  --space-6: ${unit * 6}px;      --space-8: ${unit * 8}px;
  --pad-mult: ${settings.pad};            /* 密度 */
  /* 排版 · ratio = ${ratio} */
  --text-xs: ${round(base / settings.ratio / settings.ratio)}px;    --text-sm: ${round(base / settings.ratio)}px;    --text-base: ${base}px;
  --text-lg: ${round(base * settings.ratio)}px;      --text-xl: ${round(base * settings.ratio * settings.ratio)}px;  --text-2xl: ${round(base * settings.ratio ** 3)}px;
  --leading-body: 1.65;  --leading-tight: 1.2;  --measure: ${settings.measure}ch;
  /* 色彩 · 中性承担面积，主色只标可点与当前项 */
  --surface: ${ramp.bg};  --card: #FFFFFF;  --ink: ${ramp.ink};
  --muted: ${ramp.mut};    /* 正文次要色 · 对比达标 */
  --faint: ${ramp.fai};    /* 仅用于标签与占位，不用于正文 */
  --border: ${ramp.line};  --accent: ${settings.acc};
  /* 表面 */
  --radius: ${settings.radius}px;  --radius-sm: ${Math.round(settings.radius * 0.7)}px;  --radius-pill: 999px;
  --elev: ${settings.elev};                /* 0 = 只用描边分层 */
}`;
}
