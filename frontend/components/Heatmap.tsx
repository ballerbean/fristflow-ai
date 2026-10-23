import styles from "@/app/english/page.module.css";

export interface HeatmapProps {
  /** 打卡日期，格式 YYYY-MM-DD；同一日期出现多次按次数加深。 */
  dates: string[];
  /** 展示的月份数，默认 6（约 26 周）。 */
  months?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 本地日期 → 连续的天序号，避免夏令时与跨时区换算误差。 */
function toDayNumber(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

function formatDay(dayNumber: number): string {
  const date = new Date(dayNumber * DAY_MS);
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}-${day}`;
}

function levelOf(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count === 3) return 3;
  return 4;
}

/**
 * 打卡热力图：近 N 个月按周分列、按星期分行，纯 CSS grid 渲染。
 * 仅使用 CSS 变量取色，不依赖任何第三方库。
 */
export default function Heatmap({ dates, months = 6 }: HeatmapProps) {
  const counts = new Map<string, number>();
  for (const value of dates) {
    const key = value.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const safeMonths = months > 0 ? months : 6;
  const weeks = Math.max(1, Math.round(safeMonths * 4.35));
  const today = toDayNumber(new Date());
  const todayWeekday = new Date(today * DAY_MS).getUTCDay();
  // 从「含今天的那一周的周日」往回数满整周，保证最后一列包含今天。
  const start = today - ((weeks - 1) * 7 + todayWeekday);
  const todayKey = formatDay(today);

  const cells = Array.from({ length: weeks * 7 }, (_, index) => {
    const day = start + index;
    const key = formatDay(day);
    return { key, count: counts.get(key) ?? 0, future: day > today };
  });
  const activeDays = cells.filter((cell) => !cell.future && cell.count > 0).length;

  return (
    <div className={styles.heatmap}>
      <div className={styles.heatmapViewport}>
        <div
          className={styles.heatmapGrid}
          role="img"
          aria-label={`近 ${safeMonths} 个月打卡热力图，共 ${activeDays} 天有记录`}
        >
          {cells.map((cell) => (
            <span
              key={cell.key}
              className={styles.heatmapCell}
              data-level={cell.future ? 0 : levelOf(cell.count)}
              data-future={cell.future || undefined}
              data-today={cell.key === todayKey || undefined}
              title={
                cell.future
                  ? undefined
                  : `${cell.key} · ${cell.count > 0 ? `${cell.count} 次` : "无记录"}`
              }
              aria-hidden="true"
            />
          ))}
        </div>
      </div>

      <div className={styles.heatmapLegend} aria-hidden="true">
        <span>少</span>
        {[0, 1, 2, 3, 4].map((level) => (
          <span key={level} className={styles.heatmapCell} data-level={level} />
        ))}
        <span>多</span>
      </div>
    </div>
  );
}
