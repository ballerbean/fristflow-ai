import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { pageMetadata } from "@/lib/metadata";
import styles from "../tools.module.css";
import TaxCalculator from "./tax-calculator";

export const metadata: Metadata = pageMetadata({
  title: "税额 / 金额计算器",
  description:
    "顾问版税额计算器：含税价、不含税价、税额三向反算，多行项目汇总与折扣/运费分摊、汇率换算，结果可复制成文本对账。",
  path: "/tools/tax-calculator",
});

export default function Page() {
  return (
    <div className="page">
      <div className="container">
        <section className={styles.head}>
          <p
            className={`${styles.kicker} u-label-latin u-enter-item`}
            style={{ "--i": 0 } as CSSProperties}
          >
            TOOLS · TAX CALCULATOR
          </p>
          <h1 className={`${styles.title} u-enter-item`} style={{ "--i": 1 } as CSSProperties}>
            税额 / 金额计算器
          </h1>
          <p className={`${styles.lead} u-enter-item`} style={{ "--i": 2 } as CSSProperties}>
            核 PO / 发票金额时不用再按手机计算器：输入任一端自动反算其余两端，
            多行项目自动汇总，算完一键复制成文本发给同事对账。
          </p>
        </section>

        <TaxCalculator />

        <p className={styles.note}>
          纯前端计算，输入不上传；税率档位与汇率均由使用者自填（汇率手动填写，
          不接实时行情，避免误导）。页面示例数字为虚构。
        </p>
      </div>
    </div>
  );
}
