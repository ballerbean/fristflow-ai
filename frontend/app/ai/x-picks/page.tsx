import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { X_PICK_GROUPS, X_PICKS, type XPick } from "@/lib/x-picks";
import { pageMetadata } from "@/lib/metadata";
import styles from "./x-picks.module.css";

export const metadata: Metadata = pageMetadata({
  title: "X 精选",
  description:
    "从 X 抓取并核实原文的优质内容整理：供应链与企业软件、FDE 与企业落地、Agent 工程、独立开发，每条附中文要点提炼与原帖链接。",
  path: "/ai/x-picks",
});

function PickRow({ pick, index }: { pick: XPick; index: number }) {
  return (
    <article className={styles.pick} id={pick.id}>
      <p className={styles.pickNo} aria-hidden="true">
        {String(index + 1).padStart(2, "0")}
      </p>
      <div className={styles.pickBody}>
        <h3 className={styles.pickTitle}>{pick.title}</h3>
        <p className={styles.pickMeta}>
          {pick.author} · @{pick.handle} · {pick.date}
          <span className={styles.pickTags}>{pick.tags.join(" / ")}</span>
        </p>
        <p className={styles.summary}>{pick.summary}</p>
        <p className={styles.why}>
          <span className={styles.whyLabel}>为什么值得看</span>
          {pick.why}
        </p>
        <p className={styles.source}>
          <a href={pick.url} target="_blank" rel="noreferrer">
            原帖 ↗
          </a>
        </p>
      </div>
    </article>
  );
}

export default function Page() {
  return (
    <div className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <p className={`u-label-latin ${styles.label}`}>X PICKS · CURATED</p>
          <h1 className={`u-section ${styles.title}`}>
            <span className="u-line-mask">
              <span
                className="u-line-mask__inner"
                style={{ "--i": 0 } as CSSProperties}
              >
                X 精选
              </span>
            </span>
          </h1>
          <p className={styles.lede}>
            从 X 上抓取、逐条核实原文后整理的内容：只留有方法论与真实案例的，
            不收营销水帖。每条是中文要点提炼，观点归原作者，判断请回原帖核对。
            围绕四个长期主题——供应链与企业软件、FDE 与企业落地、Agent 工程、独立开发。
          </p>
          <dl className={styles.facts}>
            <div>
              <dt>本期精选</dt>
              <dd>{X_PICKS.length} 条 · {X_PICK_GROUPS.length} 个主题</dd>
            </div>
            <div>
              <dt>整理方式</dt>
              <dd>核实原文后转述提炼，附原帖链接署名</dd>
            </div>
          </dl>
        </header>

        {X_PICK_GROUPS.map((group) => {
          const picks = X_PICKS.filter((pick) => pick.group === group.name);
          if (picks.length === 0) return null;
          return (
            <section key={group.name} className={styles.group}>
              <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
              <p className={`u-label-latin ${styles.groupLabel}`}>{group.latin}</p>
              <h2 className={styles.groupTitle}>{group.name}</h2>
              <p className={styles.groupLede}>{group.lede}</p>
              <div>
                {picks.map((pick) => (
                  <PickRow
                    key={pick.id}
                    pick={pick}
                    index={X_PICKS.indexOf(pick)}
                  />
                ))}
              </div>
            </section>
          );
        })}

        <section className={styles.group}>
          <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
          <p className={`u-label-latin ${styles.groupLabel}`}>NOTE</p>
          <h2 className={styles.groupTitle}>说明</h2>
          <p className={styles.summary}>
            本页为个人学习整理：要点均为转述提炼，不整段复制原文；作者自述数字
            （收入、案例规模等）已在文中标注，假设示例与真实案例也已区分。
            后续会按同一标准继续追加——有真知灼见才收，宁缺毋滥。
          </p>
        </section>
      </div>
    </div>
  );
}
