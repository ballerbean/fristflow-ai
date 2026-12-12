import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { pageMetadata } from "@/lib/metadata";
import { WORKS } from "@/lib/works";
import WorksList from "./works-list";
import styles from "./works.module.css";

export const metadata: Metadata = pageMetadata({
  title: "作品",
  description: "可以直接在站内打开的作品：英语口语方法论、设计令牌工作台、SAP 主数据体检、多级 BOM 展开、SAP MM 知识图谱与 Claude FDE 学习路径。",
  path: "/ai/works",
});

export default function Page() {
  return (
    <div className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <p className={`u-label-latin ${styles.label}`}>WORKS · INTERACTIVE</p>
          <h1 className={`u-section ${styles.title}`}>
            <span className="u-line-mask">
              <span className="u-line-mask__inner" style={{ "--i": 0 } as CSSProperties}>
                作品
              </span>
            </span>
          </h1>
          <p className={styles.lede}>
            六件可以直接在站内使用的作品：把英语口语拆成可执行路线的笔记、把设计令牌拆成可拖参数的实时工作台，
            基于 SAP 演示数据集的两次真实分析——主数据体检与多级 BOM 展开，
            把采购到付款全链路做成可探索的 SAP MM 3D 知识图谱，
            以及 Anthropic 驻场交付工程师学习路径的完整精读。
          </p>
        </header>

        <span aria-hidden="true" className={`hairline-draw ${styles.listRule}`} />
        <WorksList works={WORKS} />
      </div>
    </div>
  );
}
