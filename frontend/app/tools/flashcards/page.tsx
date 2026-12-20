import type { Metadata } from "next";
import { pageMetadata } from "@/lib/metadata";
import Flashcards from "./flashcards";
import styles from "../tools.module.css";
export const metadata: Metadata = pageMetadata({
  title: "闪卡间隔复习",
  description: "SAP 后勤图谱概念闪卡：间隔重复排期与四态掌握度，进度只存本机浏览器。",
  path: "/tools/flashcards",
});
export default function Page() {
  return (
    <div className="page"><div className="container">
      <section className={styles.head}>
        <p className={`${styles.kicker} u-label-latin`}>FLASHCARDS</p>
        <h1 className={styles.title}>闪卡间隔复习</h1>
        <p className={styles.lead}>卡组由图谱节点派生。先在心里答，再翻面自评：忘了明天重来，顺畅则拉长间隔。掌握状态（未学/学习中/已掌握/能讲授）与排期只存本机，不上传、不公开盲区。</p>
      </section>
      <Flashcards />
    </div></div>
  );
}
