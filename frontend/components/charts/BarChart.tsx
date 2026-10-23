/** 通用横向条形图：纯 SVG，无第三方依赖。数据数组 + 标签格式化 + 配色 token。 */

export interface BarDatum {
  label: string;
  value: number;
}

interface BarChartProps {
  data: BarDatum[];
  /** 数值 → 展示文本，例如分转元；默认原样输出。 */
  formatValue?: (value: number) => string;
  /** 条形填充色，传 CSS 变量（如 "var(--color-accent)"）。 */
  color?: string;
  /** 图表无障碍名称。 */
  ariaLabel: string;
}

const ROW_HEIGHT = 46;
const BAR_HEIGHT = 8;
const MAX_LABEL_LENGTH = 12;

function truncateLabel(label: string): string {
  return label.length > MAX_LABEL_LENGTH ? `${label.slice(0, MAX_LABEL_LENGTH)}…` : label;
}

export default function BarChart({
  data,
  formatValue = (value: number) => String(value),
  color = "var(--color-accent)",
  ariaLabel,
}: BarChartProps) {
  if (data.length === 0) return null;

  const max = Math.max(...data.map((item) => item.value), 0);

  return (
    <svg
      className="chart"
      width="100%"
      height={data.length * ROW_HEIGHT}
      role="img"
      aria-label={ariaLabel}
    >
      {data.map((item, index) => {
        const rowY = index * ROW_HEIGHT;
        const ratio = max > 0 ? Math.max(0, item.value) / max : 0;
        return (
          <g key={`${item.label}-${index}`}>
            <text className="chart__label" x="0" y={rowY + 13}>
              {truncateLabel(item.label)}
            </text>
            <text className="chart__value" x="100%" y={rowY + 13} textAnchor="end">
              {formatValue(item.value)}
            </text>
            <rect
              x="0"
              y={rowY + 22}
              width="100%"
              height={BAR_HEIGHT}
              rx={BAR_HEIGHT / 2}
              fill="var(--color-surface)"
            />
            <rect
              x="0"
              y={rowY + 22}
              width={`${ratio * 100}%`}
              height={BAR_HEIGHT}
              rx={BAR_HEIGHT / 2}
              fill={color}
            />
          </g>
        );
      })}
    </svg>
  );
}
