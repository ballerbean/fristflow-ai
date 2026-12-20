import styles from "./ReviewBadge.module.css";

/**
 * 内容分级徽标：已审阅 = 来源已核实（原文/数据可核查）；
 * 工作稿 = 个人整理、尚未逐条审阅，不装成品。
 */
export type ReviewStatus = "已审阅" | "工作稿";

export default function ReviewBadge({ status }: { status: ReviewStatus }) {
  return (
    <span
      className={`${styles.badge} ${status === "已审阅" ? styles.reviewed : styles.draft}`}
      title={
        status === "已审阅"
          ? "来源已核实，可回原文/数据核查"
          : "个人整理，尚未逐条审阅"
      }
    >
      {status}
    </span>
  );
}
