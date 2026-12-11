import Link from "next/link";
import styles from "./private.module.css";

export default function MePage() {
  return (
    <div className={`page ${styles.scope}`}>
      <div className="container">
        <div className="document-column">
          <header className="page-header">
            <p className="eyebrow">PRIVATE / BEAN</p>
            <h1 className="page-title">私有区</h1>
            <p className="page-description">
              仅对已登录管理员可见。这里的内容不会出现在公开导航与站点地图中。
            </p>
          </header>

          <div className="section-entries">
            <a className="section-entry" href="/ledger">
              <div className="section-entry__content">
                <span className="section-entry__title">记账</span>
                <span className="section-entry__description">
                  完整记账应用：流水、账户、预算、理财与统计。写入需校验码解锁。
                </span>
              </div>
              <div className="section-entry__aside">
                <span className="section-entry__count">进入 →</span>
              </div>
            </a>
            <Link className="section-entry" href="/me/finance">
              <div className="section-entry__content">
                <span className="section-entry__title">财务概览</span>
                <span className="section-entry__description">
                  收支摘要、分类占比与趋势。数据只读，不落库、不缓存。
                </span>
              </div>
              <div className="section-entry__aside">
                <span className="section-entry__count">进入 →</span>
              </div>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
