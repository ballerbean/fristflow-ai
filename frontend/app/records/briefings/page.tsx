import type { Metadata } from "next";
import { isPublishable, loadBriefingIndex } from "@/lib/briefing-index";
import styles from "../../tools/tools.module.css";

/**
 * 草稿预览页：不进导航/sitemap、noindex；双标记放行前只作内部核对。
 * 访问控制与 /me 一致：middleware 对 /records/briefings* 先验 Django
 * session，未登录 302 跳后台登录页，标题不对外可见。本页禁止静态化，
 * 避免构建期预渲染的 HTML 绕过鉴权被直接取走。
 * 标题数据不进前端 bundle：服务端请求时才读私有数据文件
 * data/briefing_index.private.json（已 gitignore，链接字段解析时剥离）；
 * 文件不存在/为空时显示空提示，不崩页面、不崩构建。
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "晨报索引（草稿）",
  description: "飞书晨报索引同步草稿预览，未公开。",
  robots: { index: false, follow: false },
};

export default function Page() {
  const index = loadBriefingIndex();
  const publishable = index.entries.filter(isPublishable).length;
  return (
    <div className="page"><div className="container">
      <section className={styles.head}>
        <p className={`${styles.kicker} u-label-latin`}>BRIEFING INDEX · DRAFT</p>
        <h1 className={styles.title}>晨报索引（草稿）</h1>
        <p className={styles.lead}>
          {index.available && index.entries.length > 0 ? (
            <>
              飞书一期试点同步的索引元数据（日期/标题），来源：{index.source}，
              共 {index.entries.length} 条，可公开 {publishable} 条。
              全部默认草稿未公开，脱敏与公开双标记逐篇人工打开后才放行；
              本页不含飞书原文链接。
            </>
          ) : (
            <>
              暂无可显示的晨报索引：私有数据文件尚未同步到服务端，或内容为空。
              本页仅登录后可见；请确认已登录，并在服务端运行同步脚本生成私有索引后再刷新。
            </>
          )}
        </p>
      </section>
      <ul className={styles.toolList}>
        {index.entries.map((e) => (
          <li className={styles.toolItem} key={`${e.date}|${e.title}`}>
            <div className={`${styles.toolLink} ${styles.toolLinkStatic}`}>
              <span className={styles.toolName}>{e.title}</span>
              <span className={styles.toolMeta}>{e.date}</span>
              <span className={styles.toolDesc}>
                状态：{isPublishable(e) ? "可公开" : "草稿 · 未公开"}（公开标记 {e.is_public ? "开" : "关"} / 脱敏标记 {e.desensitized ? "开" : "关"}）
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div></div>
  );
}
