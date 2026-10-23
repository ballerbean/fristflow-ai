/** 通用折线图：纯 SVG，无第三方依赖。月份标签 + 多序列 + 配色 token。 */

export interface LineSeries {
  /** 序列名，用于图例。 */
  label: string;
  /** 与 labels 等长的数值数组。 */
  values: number[];
  /** 线条与数据点颜色，传 CSS 变量。 */
  color: string;
}

interface LineChartProps {
  labels: string[];
  series: LineSeries[];
  /** 数值 → 展示文本，例如分转元；默认原样输出。 */
  formatValue?: (value: number) => string;
  /** 图表无障碍名称。 */
  ariaLabel: string;
  height?: number;
}

const TOP = 24;
const BOTTOM = 30;
const DEFAULT_HEIGHT = 220;

export default function LineChart({
  labels,
  series,
  formatValue = (value: number) => String(value),
  ariaLabel,
  height = DEFAULT_HEIGHT,
}: LineChartProps) {
  const plotHeight = Math.max(height - TOP - BOTTOM, 0);
  const pointCount = labels.length;
  const max = Math.max(0, ...series.flatMap((item) => item.values));
  const scale = max > 0 ? max : 1;

  const x = (index: number): number =>
    pointCount <= 1 ? 50 : 10 + (index / (pointCount - 1)) * 80;
  const y = (value: number): number => TOP + plotHeight * (1 - value / scale);

  return (
    <div className="chart-block">
      <svg className="chart" width="100%" height={height} role="img" aria-label={ariaLabel}>
        {[0, 0.5, 1].map((line) => (
          <line
            key={line}
            className="chart__grid"
            x1="0"
            x2="100%"
            y1={TOP + plotHeight * line}
            y2={TOP + plotHeight * line}
          />
        ))}

        <text className="chart__axis" x="0" y={TOP - 8}>
          {formatValue(max)}
        </text>

        {series.map((item) =>
          item.values.slice(0, Math.max(pointCount - 1, 0)).map((value, index) => (
            <line
              key={`${item.label}-line-${index}`}
              x1={`${x(index)}%`}
              y1={y(value)}
              x2={`${x(index + 1)}%`}
              y2={y(item.values[index + 1] ?? 0)}
              stroke={item.color}
              strokeWidth={2}
              strokeLinecap="round"
            />
          )),
        )}

        {series.map((item) =>
          item.values.slice(0, pointCount).map((value, index) => (
            <circle
              key={`${item.label}-dot-${index}`}
              cx={`${x(index)}%`}
              cy={y(value)}
              r={3}
              fill={item.color}
            />
          )),
        )}

        {labels.map((label, index) => (
          <text
            key={`${label}-${index}`}
            className="chart__axis"
            x={`${x(index)}%`}
            y={height - 8}
            textAnchor="middle"
          >
            {label}
          </text>
        ))}
      </svg>

      <ul className="chart__legend">
        {series.map((item) => (
          <li className="chart__legend-item" key={item.label}>
            <span className="chart__swatch" style={{ background: item.color }} aria-hidden="true" />
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
