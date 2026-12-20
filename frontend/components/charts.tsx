/**
 * 报表图表组件（R1）：纯 SVG，无第三方库，服务端可直接渲染。
 * 配色只用设计令牌：墨 #171717 / 朱橙 #EB5939（图形）/ 发丝线 / 纸面灰，
 * 零阴影、无渐变。所有图表带 role="img" 与 aria-label，
 * 关键数字同时以文本标签呈现，不只靠图形承载信息。
 */

export interface LineSeries {
  label: string;
  values: readonly number[];
  /** 线条颜色，传 CSS 变量，如 var(--color-accent) */
  color: string;
}

interface ReportLineChartProps {
  labels: readonly string[];
  series: readonly LineSeries[];
  ariaLabel: string;
}

/** 折线图：多序列，点上标数值，底部标日期。 */
export function ReportLineChart({ labels, series, ariaLabel }: ReportLineChartProps) {
  const width = 720;
  const height = 260;
  const pad = { top: 28, right: 24, bottom: 36, left: 40 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const max = Math.max(1, ...series.flatMap((item) => [...item.values]));
  const x = (index: number): number =>
    labels.length <= 1
      ? pad.left + plotW / 2
      : pad.left + (index / (labels.length - 1)) * plotW;
  const y = (value: number): number => pad.top + plotH * (1 - value / max);

  return (
    <figure style={{ margin: 0 }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        role="img"
        aria-label={ariaLabel}
        style={{ display: "block", height: "auto" }}
      >
        {[0, 0.5, 1].map((ratio) => (
          <line
            key={ratio}
            x1={pad.left}
            x2={width - pad.right}
            y1={pad.top + plotH * ratio}
            y2={pad.top + plotH * ratio}
            style={{ stroke: "var(--color-hairline)" }}
            strokeWidth={1}
          />
        ))}
        {/* 轴最大值与末点标签重复，不再单独标，避免左右各一个相同数字。 */}
        {series.map((item) => (
          <g key={item.label}>
            <polyline
              points={item.values
                .map((value, index) => `${x(index)},${y(value)}`)
                .join(" ")}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              style={{ stroke: item.color }}
            />
            {item.values.map((value, index) => (
              <g key={index}>
                <circle
                  cx={x(index)}
                  cy={y(value)}
                  r={3.5}
                  style={{ fill: item.color }}
                />
                <text
                  x={x(index)}
                  y={y(value) - 10}
                  textAnchor="middle"
                  fontSize={12.5}
                  fontWeight={600}
                  style={{ fill: "var(--color-primary)" }}
                >
                  {value}
                </text>
              </g>
            ))}
          </g>
        ))}
        {labels.map((label, index) => (
          <text
            key={`${label}-${index}`}
            x={x(index)}
            y={height - 10}
            textAnchor="middle"
            fontSize={12}
            style={{ fill: "var(--color-secondary)" }}
          >
            {label}
          </text>
        ))}
      </svg>
      <figcaption
        style={{
          display: "flex",
          gap: 24,
          flexWrap: "wrap",
          marginTop: 8,
          fontSize: "var(--text-meta)",
          color: "var(--color-secondary-strong)",
        }}
      >
        {series.map((item) => (
          <span key={item.label} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <span
              aria-hidden="true"
              style={{ width: 18, height: 2, background: item.color, display: "inline-block" }}
            />
            {item.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

export interface BarItem {
  label: string;
  value: number;
  /** 柱体颜色，默认朱橙；传 CSS 变量 */
  color?: string;
}

interface ReportBarChartProps {
  items: readonly BarItem[];
  ariaLabel: string;
  /** 数值后缀，如「篇」「条」 */
  unit?: string;
}

/** 横向柱状图：标签在左、数值在柱尾，适合模块分布与内容构成。 */
export function ReportBarChart({ items, ariaLabel, unit = "" }: ReportBarChartProps) {
  const width = 720;
  const rowH = 40;
  const height = items.length * rowH;
  const labelW = 138;
  const valueW = 64;
  const plotW = width - labelW - valueW;
  const max = Math.max(1, ...items.map((item) => item.value));

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      role="img"
      aria-label={ariaLabel}
      style={{ display: "block", height: "auto" }}
    >
      {items.map((item, index) => {
        const barW = Math.max((item.value / max) * plotW, item.value > 0 ? 2 : 0);
        const cy = index * rowH + rowH / 2;
        return (
          <g key={item.label}>
            <text
              x={labelW - 12}
              y={cy + 4}
              textAnchor="end"
              fontSize={13.5}
              style={{ fill: "var(--color-primary)" }}
            >
              {item.label}
            </text>
            <rect
              x={labelW}
              y={cy - 9}
              width={plotW}
              height={18}
              style={{ fill: "var(--color-surface-muted)" }}
            />
            <rect
              x={labelW}
              y={cy - 9}
              width={barW}
              height={18}
              style={{ fill: item.color ?? "var(--color-accent)" }}
            />
            <text
              x={labelW + plotW + 10}
              y={cy + 4}
              fontSize={13.5}
              fontWeight={600}
              style={{ fill: "var(--color-primary)" }}
            >
              {item.value}
              {unit}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export interface HeatmapCell {
  date: string;
  count: number;
}

interface HeatmapProps {
  days: readonly HeatmapCell[];
  ariaLabel: string;
}

/**
 * 学习热力图：列为周、行为星期（周一起），GitHub 贡献图式。
 * count 0 为纸面灰，越高朱橙越实；每格带 title 显示日期与单元数。
 */
export function Heatmap({ days, ariaLabel }: HeatmapProps) {
  const cell = 12;
  const gap = 3;
  const step = cell + gap;
  const first = days[0];
  // 首日是周几（周一=0），决定第一列的起始行
  const firstRow = first
    ? (new Date(`${first.date}T00:00:00Z`).getUTCDay() + 6) % 7
    : 0;
  const columns = Math.ceil((days.length + firstRow) / 7);
  const width = columns * step;
  const height = 7 * step;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      role="img"
      aria-label={ariaLabel}
      style={{ display: "block", height: "auto", maxWidth: width }}
    >
      {days.map((day, index) => {
        const position = index + firstRow;
        const col = Math.floor(position / 7);
        const row = position % 7;
        const opacity =
          day.count <= 0 ? 1 : day.count === 1 ? 0.35 : day.count === 2 ? 0.65 : 1;
        return (
          <rect
            key={day.date}
            x={col * step}
            y={row * step}
            width={cell}
            height={cell}
            rx={2}
            opacity={opacity}
            style={{
              fill:
                day.count <= 0
                  ? "var(--color-surface-muted)"
                  : "var(--color-accent)",
            }}
          >
            <title>{`${day.date} · ${day.count > 0 ? `${day.count} 个学习单元` : "无记录"}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

interface ProgressBarProps {
  value: number;
  max: number;
  ariaLabel: string;
}

/** 进度条：纸面灰轨道 + 朱橙填充，百分比由调用方以文本呈现。 */
export function ProgressBar({ value, max, ariaLabel }: ProgressBarProps) {
  const width = 720;
  const height = 14;
  const ratio = max > 0 ? Math.min(Math.max(value / max, 0), 1) : 0;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      style={{ display: "block", height: "auto" }}
    >
      <rect
        x={0}
        y={0}
        width={width}
        height={height}
        style={{ fill: "var(--color-surface-muted)" }}
      />
      <rect
        x={0}
        y={0}
        width={width * ratio}
        height={height}
        style={{ fill: "var(--color-accent)" }}
      />
    </svg>
  );
}
