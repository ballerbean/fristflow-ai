import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { pageMetadata } from "@/lib/metadata";
import { TCODES } from "@/lib/tcodes";
import styles from "../tools.module.css";
import TcodeSearch from "./tcode-search";

export const metadata: Metadata = pageMetadata({
  title: "T-Code 速查",
  description:
    "SAP 后勤高频事务码速查：MM / WM / QM / SD 共近百条，搜事务码、中英文名或用途即得，带易混提示与本地收藏。",
  path: "/tools/tcode",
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
            TOOLS · T-CODE
          </p>
          <h1 className={`${styles.title} u-enter-item`} style={{ "--i": 1 } as CSSProperties}>
            T-Code 速查
          </h1>
          <p className={`${styles.lead} u-enter-item`} style={{ "--i": 2 } as CSSProperties}>
            MM / WM / QM / SD 高频事务码 {TCODES.length} 条。现场被问「这个在哪看」时，
            搜中文、英文或事务码片段都能命中；每条带一句话用途和「和谁容易混」。
          </p>
        </section>

        <TcodeSearch />

        <p className={styles.note}>
          内容为通用 SAP 知识，不对应任何具体项目的配置；收藏只保存在本机浏览器，
          清除浏览器数据后会消失。
        </p>
      </div>
    </div>
  );
}
