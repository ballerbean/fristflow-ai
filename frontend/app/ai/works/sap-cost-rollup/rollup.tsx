"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import type { LeafCostResult } from "@/lib/sap-rollup";
import { formatMoney, formatQty } from "@/lib/sap-format";
import {
  MULTIPLIERS,
  flattenTree,
  isMissingName,
  leafCosts,
  formatScrap,
  roleLabel,
  sampleLabel,
  sampleMeta,
  type BomNode,
  type Multiplier,
  type RollupData,
  type RollupSample,
} from "@/lib/sap-rollup";
import styles from "./rollup.module.css";

const DATA_URL = "/sap/rollup.json";

/** 每层缩进像素：18 个节点最多 7 层，13px × 7 ≈ 91px 仍在可读范围。 */
const INDENT_PX = 14;

function TypeTag({ type }: { type: string }) {
  return <span className={styles.typeTag}>{type}</span>;
}

function TreeTable({ sample, multiplier }: { sample: RollupSample; multiplier: Multiplier }) {
  const rows = useMemo(() => flattenTree(sample.tree), [sample]);
  return (
    <div className={styles.tableScroll}>
      <table className={styles.tree}>
        <caption>多级 BOM 展开 · 累计用量已按 {multiplier} 件成品折算</caption>
        <thead>
          <tr>
            <th scope="col">物料号</th>
            <th scope="col">描述</th>
            <th scope="col">类型</th>
            <th className={styles.num} scope="col">
              单件用量
            </th>
            <th scope="col">单位</th>
            <th className={styles.num} scope="col">
              废品率
            </th>
            <th className={styles.num} scope="col">
              累计用量
            </th>
            <th className={styles.num} scope="col">
              提前期
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const node: BomNode = row.node;
            const cumulative = node.qty * multiplier;
            return (
              <tr key={row.key}>
                <td>
                  <span
                    aria-hidden="true"
                    className={styles.indent}
                    style={{ "--indent": `${row.depth * INDENT_PX}px` } as CSSProperties}
                  />
                  <span aria-hidden="true" className={styles.branch}>
                    {row.depth === 0 ? "" : "└ "}
                  </span>
                  <span className={styles.treeId}>{node.id}</span>
                </td>
                <td className={styles.treeName}>
                  {row.missingMaster ? (
                    <span className={styles.missing} title="BOM 引用了该物料号，但主数据里查不到">
                      {node.name}
                    </span>
                  ) : (
                    node.name
                  )}
                  <span className={row.isLeaf ? `${styles.role} ${styles.roleBuy}` : styles.role}>
                    {roleLabel(row.isLeaf)}
                  </span>
                </td>
                <td>
                  <TypeTag type={node.type} />
                </td>
                <td className={styles.num}>{node.per === undefined ? "—" : formatQty(node.per * multiplier)}</td>
                <td>{node.per === undefined ? "—" : (node.u ?? node.uom)}</td>
                <td className={styles.num}>{formatScrap(node.scrap)}</td>
                <td className={styles.num}>{formatQty(cumulative)}</td>
                <td className={styles.leadCell}>{node.lead}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function LeafTable({ cost }: { cost: LeafCostResult }) {
  const { rows, total } = cost;
  const maxAmount = rows.reduce((best, row) => Math.max(best, Math.abs(row.amount)), 0);
  const byproduct = rows.filter((row) => row.amount < 0);

  return (
    <div className={styles.tableScroll}>
      <table className={styles.leaves}>
        <caption>叶料汇总 · 按物料号合并（同一原料挂在多个父件下时用量相加）</caption>
        <thead>
          <tr>
            <th scope="col">物料号</th>
            <th scope="col">描述</th>
            <th scope="col">类型</th>
            <th className={styles.num} scope="col">
              累计用量
            </th>
            <th scope="col">单位</th>
            <th className={styles.num} scope="col">
              假设单价
            </th>
            <th className={styles.num} scope="col">
              金额
            </th>
            <th className={styles.shareCell} scope="col">
              占比
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr className={row.amount < 0 ? styles.byproduct : undefined} key={row.id}>
              <td>
                <span className={styles.treeId}>{row.id}</span>
              </td>
              <td>
                {isMissingName(row.name) ? (
                  <span className={styles.missing}>{row.name}</span>
                ) : (
                  row.name
                )}
                {row.occurrences > 1 && (
                  <span className={styles.role}>{row.occurrences} 处共用</span>
                )}
              </td>
              <td>
                <TypeTag type={row.type} />
              </td>
              <td className={styles.num}>{formatQty(row.qty)}</td>
              <td>{row.uom}</td>
              <td className={styles.num}>{formatMoney(row.unit_price)}</td>
              <td className={styles.num}>{formatMoney(row.amount)}</td>
              <td className={styles.shareCell}>
                <span className={styles.shareTrack}>
                  <span
                    className={styles.shareFill}
                    style={{ width: `${maxAmount === 0 ? 0 : (Math.abs(row.amount) / maxAmount) * 100}%` }}
                  />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={6}>假设成本合计</td>
            <td className={styles.num}>{formatMoney(total)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
      {byproduct.length > 0 && (
        <p className={styles.noteRow}>
          <b>负用量</b> · {byproduct.map((row) => row.id).join("、")} 为联产品 / 废料回收行，
          用量与金额为负，直接从合计中扣减：这是该数据集用「负数量组件」表达回收的口径，
          不是数据错误，但真实成本核算里应改用 by-product 收货处理。
        </p>
      )}
    </div>
  );
}

function Skeleton() {
  return (
    <div aria-hidden="true" className={styles.skeleton}>
      {[92, 78, 64, 84, 56, 70].map((width, index) => (
        <div className={styles.skeletonRow} key={index} style={{ width: `${width}%` }} />
      ))}
    </div>
  );
}

export default function RollupExplorer() {
  const [data, setData] = useState<RollupData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rootId, setRootId] = useState<string | null>(null);
  const [multiplier, setMultiplier] = useState<Multiplier>(1);

  useEffect(() => {
    let alive = true;
    fetch(DATA_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json: unknown) => {
        if (!alive) return;
        const parsed = json as RollupData;
        setData(parsed);
        setRootId(parsed.samples[0]?.root ?? null);
      })
      .catch(() => {
        if (alive) setError(`没能读到滚加数据（${DATA_URL}）——数据文件可能还没导入。`);
      });
    return () => {
      alive = false;
    };
  }, []);

  const sample = data?.samples.find((item) => item.root === rootId) ?? data?.samples[0] ?? null;
  // 叶料级单价来自数据集 JSON（已按净重折算），保证合计与 assumed_total 一致。
  const priceById = useMemo(
    () => Object.fromEntries((sample?.leaves ?? []).map((leaf) => [leaf.id, leaf.unit_price])),
    [sample],
  );
  // 与 LeafTable 同一套换算，供摘要与说明文字复用（hooks 必须在提前返回之前）。
  const cost = useMemo(
    () =>
      data && sample ? leafCosts(sample.tree, data.assumed_price, multiplier, priceById) : null,
    [data, sample, multiplier, priceById],
  );

  if (error) {
    return (
      <div className={styles.page}>
        <div className="container">
          <p role="alert" style={{ color: "var(--color-state-danger)" }}>
            {error}
          </p>
          <p className={styles.links}>
            <Link href="/ai/works">← 返回作品</Link>
          </p>
        </div>
      </div>
    );
  }

  if (!data || !sample) {
    return (
      <div className={styles.page}>
        <div className="container">
          <Skeleton />
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div className="container">
        <header className={styles.masthead}>
          <p className={`u-label-latin ${styles.kicker}`}>SAP Multi-Level BOM · Cost Rollup</p>
          <h1 className={`u-chapter ${styles.title}`}>
            BOM 展开与成本滚加<span className={styles.dot}>。</span>
          </h1>
          <p className={styles.lede}>
            四个真实结构的成品：把多级 BOM 逐层展开，父件用量乘以本层单件用量与废品率，
            一路滚加到叶料，再按假设单价汇总成一件成品的材料成本。
            切换样本，整页的树、用量与金额一起重算。
          </p>
          <p className={styles.assumed}>
            <b>单价为演示假设（按物料类型与净重折算），非真实成本。</b>
            同一物料类型共用一个单价，因此金额只用于说明滚加机制与相对占比，
            不可用于报价、定价或成本差异分析。
            <span className={styles.assumedPrices}>
              {Object.entries(data.assumed_price).map(([type, price]) => (
                <span key={type}>
                  {type} {formatMoney(price)} / 单位
                </span>
              ))}
            </span>
          </p>
        </header>

        <div className={styles.controls}>
          <div className={styles.controlGroup}>
            <span className={`u-label-cjk ${styles.controlLabel}`}>成品样本</span>
            <div aria-label="成品样本" className={styles.tabs} role="tablist">
              {data.samples.map((item) => {
                const selected = item.root === sample.root;
                return (
                  <button
                    aria-selected={selected}
                    className={selected ? `${styles.tab} ${styles.tabOn}` : styles.tab}
                    key={item.root}
                    onClick={() => setRootId(item.root)}
                    role="tab"
                    type="button"
                  >
                    <span className={styles.tabId}>{sampleLabel(item)}</span>
                    <span className={styles.tabMeta}>{sampleMeta(item)}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className={styles.controlGroup}>
            <span className={`u-label-cjk ${styles.controlLabel}`}>成品数量</span>
            <div className={styles.segment}>
              {MULTIPLIERS.map((value) => (
                <button
                  aria-pressed={multiplier === value}
                  key={value}
                  onClick={() => setMultiplier(value)}
                  type="button"
                >
                  {value} 件
                </button>
              ))}
            </div>
          </div>
        </div>

        <p className={styles.rootName}>
          <span className={styles.rootId}>{sample.root}</span> · {sample.name}
        </p>

        <div className={styles.summary}>
          <div className={styles.summaryItem}>
            <p className={styles.summaryValue}>{sample.max_depth} 层</p>
            <p className={`u-label-cjk ${styles.summaryLabel}`}>最大层深</p>
          </div>
          <div className={styles.summaryItem}>
            <p className={styles.summaryValue}>{sample.nodes}</p>
            <p className={`u-label-cjk ${styles.summaryLabel}`}>展开节点</p>
          </div>
          <div className={styles.summaryItem}>
            <p className={styles.summaryValue}>{formatQty(cost?.totalQty ?? sample.total_qty * multiplier)}</p>
            <p className={`u-label-cjk ${styles.summaryLabel}`}>叶料累计用量</p>
          </div>
          <div className={styles.summaryItem}>
            <p className={styles.summaryValue}>{formatMoney(cost?.total ?? sample.assumed_total * multiplier)}</p>
            <p className={`u-label-cjk ${styles.summaryLabel}`}>假设成本合计</p>
          </div>
        </div>

        <section className={styles.section}>
          <div className={styles.secHead}>
            <h2 className={`u-section ${styles.secTitle}`}>多级 BOM 展开</h2>
          </div>
          <p className={styles.secSub}>
            默认全部展开（{sample.nodes} 个节点）。「单件用量」是父件每生产 1 单位需要本组件的数量，
            「累计用量」是它折算到 {multiplier} 件{multiplier === 1 ? "成品" : ` × ${multiplier} 件成品`}的净需求：
            父件累计 × 单件用量 ×（1 + 废品率）逐层相乘，所以越深的行数字越小、但都是真实消耗。
            自制件继续往下展开，采购件就是成本落点。
          </p>
          <TreeTable multiplier={multiplier} sample={sample} />
        </section>

        <section className={styles.section}>
          <div className={styles.secHead}>
            <h2 className={`u-section ${styles.secTitle}`}>叶料汇总与假设成本</h2>
          </div>
          <p className={styles.secSub}>
            树里 {sample.leaf_count} 个叶子引用合并为 {cost?.rows.length ?? sample.leaf_count} 种物料号，各自乘以假设单价后相加，
            就是 {multiplier} 件成品的材料成本：{formatMoney(cost?.total ?? 0)}。
            倍率为 1 时与数据文件的 assumed_total（{formatMoney(sample.assumed_total)}）逐分一致。
          </p>
          <LeafTable cost={cost ?? { rows: [], total: 0, totalQty: 0 }} />
        </section>

        <p className={styles.footnote}>
          用量口径：rollup.json 的 qty 已是「对 1 单位成品的累计净需求」，本页按倍率线性缩放，
          不重新计算 BOM 逻辑；层深按 JSON 的 max_depth（根记为第 1 层）。
          这些结构来自体检报告里「BOM 引用缺主数据」的那批物料号——
          树上标红的行就是它们，展开到这里没有断链，但报表里会显示空描述。
        </p>

        <p className={styles.links}>
          <a href={DATA_URL}>原始数据 rollup.json</a>
          <Link href="/ai/works/sap-data-health">主数据体检报告 →</Link>
          <a href="/demos/sap-km/index.html">返回 SAP 知识库演示</a>
          <Link href="/ai/works">← 全部作品</Link>
        </p>
      </div>
    </div>
  );
}
