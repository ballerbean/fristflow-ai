import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import EmptyState from "@/components/EmptyState";
import BarChart from "@/components/charts/BarChart";
import LineChart from "@/components/charts/LineChart";
import {
  ApiError,
  apiMeGet,
  type FinanceCategory,
  type FinanceSummary,
  type FinanceTrendPoint,
} from "@/lib/api";
import styles from "../private.module.css";

// 私有区页面：随 /me 布局强制动态渲染，不进入静态产物与索引。
export const metadata: Metadata = {
  title: "财务概览",
};

/** 单个端点结果：区分账本不可用（503）与其他失败，避免把所有错误都当成空数据。 */
type Loaded<T> = { kind: "ok"; data: T } | { kind: "unavailable" } | { kind: "error" };

async function load<T>(path: string, cookie?: string): Promise<Loaded<T>> {
  try {
    return { kind: "ok", data: await apiMeGet<T>(path, cookie) };
  } catch (error) {
    return error instanceof ApiError && error.status === 503
      ? { kind: "unavailable" }
      : { kind: "error" };
  }
}

/** 站点的「本月」按北京时间计算，避免容器 UTC 在月初落到上一个月。 */
function currentMonth(): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
}

function monthLabel(month: string): string {
  const [year, value] = month.split("-");
  return `${year} 年 ${Number(value)} 月`;
}

function shortMonth(month: string): string {
  return `${Number(month.slice(5, 7))} 月`;
}

const cny = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** 账本金额单位为分，展示统一换算成元。 */
function formatCents(cents: number): string {
  return cny.format(cents / 100);
}

function formatSignedCents(cents: number): string {
  return cents > 0 ? `+${formatCents(cents)}` : formatCents(cents);
}

function FinanceSkeleton() {
  return (
    <div role="status" aria-live="polite">
      <span className="visually-hidden">财务数据加载中</span>
      <div className="finance-skeleton" aria-hidden="true">
        <div className="finance-skeleton__summary">
          <div className="finance-skeleton__block finance-skeleton__card" />
          <div className="finance-skeleton__block finance-skeleton__card" />
          <div className="finance-skeleton__block finance-skeleton__card" />
        </div>
        <div className="finance-skeleton__block finance-skeleton__chart" />
        <div className="finance-skeleton__block finance-skeleton__chart" />
      </div>
    </div>
  );
}

function CategorySection({ state }: { state: Loaded<FinanceCategory[]> }) {
  if (state.kind === "unavailable") {
    return (
      <EmptyState
        title="账本暂不可用"
        description="分类数据暂时无法读取，请稍后再试。"
      />
    );
  }
  if (state.kind === "error") {
    return <EmptyState title="分类数据读取失败" description="请刷新页面重试。" />;
  }
  if (state.data.length === 0) {
    return <EmptyState title="本月暂无支出记录" description="本月还没有已记账的支出。" />;
  }

  return (
    <BarChart
      data={state.data.map((item) => ({ label: item.name, value: item.total }))}
      formatValue={formatCents}
      ariaLabel="本月支出分类条形图"
    />
  );
}

function TrendSection({ state }: { state: Loaded<FinanceTrendPoint[]> }) {
  if (state.kind === "unavailable") {
    return (
      <EmptyState
        title="账本暂不可用"
        description="趋势数据暂时无法读取，请稍后再试。"
      />
    );
  }
  if (state.kind === "error") {
    return <EmptyState title="趋势数据读取失败" description="请刷新页面重试。" />;
  }
  if (state.data.length === 0) {
    return <EmptyState title="暂无趋势数据" description="记账满一个月后这里会显示走势。" />;
  }

  return (
    <LineChart
      labels={state.data.map((point) => shortMonth(point.month))}
      series={[
        {
          label: "收入",
          values: state.data.map((point) => point.income),
          color: "var(--color-accent)",
        },
        {
          label: "支出",
          values: state.data.map((point) => point.expense),
          color: "var(--color-secondary)",
        },
      ]}
      formatValue={formatCents}
      ariaLabel="近 6 个月收入与支出趋势折线图"
    />
  );
}

async function FinanceContent() {
  const sessionId = (await cookies()).get("sessionid")?.value;
  const cookie = sessionId ? `sessionid=${sessionId}` : undefined;
  const month = currentMonth();

  // 三个端点并行请求；私有数据一律 no-store，不写入任何缓存层。
  const [summary, ranking, trend] = await Promise.all([
    load<FinanceSummary>(`/finance/summary?month=${month}`, cookie),
    load<FinanceCategory[]>(`/finance/category-ranking?month=${month}`, cookie),
    load<FinanceTrendPoint[]>("/finance/trend?months=6", cookie),
  ]);

  if (summary.kind !== "ok") {
    return (
      <EmptyState
        title={summary.kind === "unavailable" ? "账本暂不可用" : "财务数据读取失败"}
        description={
          summary.kind === "unavailable"
            ? "账本服务暂时无法访问，请稍后再试。"
            : "无法读取本月摘要，请刷新页面重试。"
        }
      />
    );
  }

  return (
    <>
      <section className="finance-block" aria-labelledby="finance-summary-title">
        <div className="finance-block__head">
          <h2 className="finance-block__title" id="finance-summary-title">
            {monthLabel(summary.data.month)}
          </h2>
          <span className="finance-block__meta">单位：元</span>
        </div>
        <dl className="finance-summary">
          <div className="finance-summary__card">
            <dt className="finance-summary__label">收入</dt>
            <dd className="finance-summary__value">{formatCents(summary.data.income)}</dd>
          </div>
          <div className="finance-summary__card">
            <dt className="finance-summary__label">支出</dt>
            <dd className="finance-summary__value">{formatCents(summary.data.expense)}</dd>
          </div>
          <div className="finance-summary__card">
            <dt className="finance-summary__label">结余</dt>
            <dd className="finance-summary__value">{formatSignedCents(summary.data.net)}</dd>
          </div>
        </dl>
      </section>

      <section className="finance-block" aria-labelledby="finance-category-title">
        <div className="finance-block__head">
          <h2 className="finance-block__title" id="finance-category-title">
            支出分类
          </h2>
          <span className="finance-block__meta">按金额排序</span>
        </div>
        <CategorySection state={ranking} />
      </section>

      <section className="finance-block" aria-labelledby="finance-trend-title">
        <div className="finance-block__head">
          <h2 className="finance-block__title" id="finance-trend-title">
            近 6 个月趋势
          </h2>
        </div>
        <TrendSection state={trend} />
      </section>
    </>
  );
}

export default function FinancePage() {
  return (
    <div className={`page ${styles.scope}`}>
      <div className="container">
        <div className="document-column">
          <header className="page-header">
            <p className="eyebrow">PRIVATE / LEDGER</p>
            <h1 className="page-title">财务概览</h1>
            <p className="page-description">
              只读展示本月收支、支出分类与近半年趋势。数据不缓存、不落库，也不写入浏览器存储。
            </p>
          </header>

          <Suspense fallback={<FinanceSkeleton />}>
            <FinanceContent />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
