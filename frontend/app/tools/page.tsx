import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import { pageMetadata } from "@/lib/metadata";
import { TOOLS } from "@/lib/tools-registry";
import styles from "./tools.module.css";

export const metadata: Metadata = pageMetadata({
  title: "工具箱",
  description:
    "SAP 后勤顾问的日常小工具：T-Code 速查、税额计算器、闪卡复习、FS 生成器、面试题库、表速查与术语词典，纯前端运行，不上传任何数据。",
  path: "/tools",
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
            TOOLS
          </p>
          <h1 className={`${styles.title} u-enter-item`} style={{ "--i": 1 } as CSSProperties}>
            工具箱
          </h1>
          <p className={`${styles.lead} u-enter-item`} style={{ "--i": 2 } as CSSProperties}>
            顾问日常场景里顺手要用的小工具，自己做、自己天天用。全部纯前端运行，
            输入不上传、不保存到服务器；示例均为通用知识与虚构数字。
          </p>
        </section>

        <ul aria-label="工具列表" className={styles.toolList}>
          {TOOLS.map((tool) => (
            <li className={styles.toolItem} key={tool.href}>
              <Link className={styles.toolLink} href={tool.href}>
                <span className={styles.toolName}>{tool.name} →</span>
                <span className={styles.toolMeta}>{tool.meta}</span>
                <span className={styles.toolDesc}>{tool.description}</span>
              </Link>
            </li>
          ))}
        </ul>

        <p className={styles.note}>
          工具进度只存本机浏览器；示例均为通用知识与虚构数据。
        </p>
      </div>
    </div>
  );
}
