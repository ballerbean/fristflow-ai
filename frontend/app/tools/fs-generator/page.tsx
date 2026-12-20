import type { Metadata } from "next";
import { pageMetadata } from "@/lib/metadata";
import FsGenerator from "./fs-generator";
import styles from "../tools.module.css";
export const metadata: Metadata = pageMetadata({
  title: "接口 FS 模板生成器",
  description: "五段式接口功能说明书生成器：填字段映射与异常处理，导出 Markdown。纯前端，输入不上传。",
  path: "/tools/fs-generator",
});
export default function Page() {
  return (
    <div className="page"><div className="container">
      <section className={styles.head}>
        <p className={`${styles.kicker} u-label-latin`}>FS GENERATOR</p>
        <h1 className={styles.title}>接口 FS 模板生成器</h1>
        <p className={styles.lead}>纯前端运行，输入不上传、不保存到服务器。默认是虚构示例；真实项目字段请勿填入公开页面——要写真实 FS，请在本地文档里用导出的模板。</p>
      </section>
      <FsGenerator />
    </div></div>
  );
}
