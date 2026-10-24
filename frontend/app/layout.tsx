import type { Metadata } from "next";
import SiteFooter from "@/components/SiteFooter";
import SiteNav from "@/components/SiteNav";
import "./globals.css";
import "./styles/components.css";
import "./styles/category.css";
import "./styles/prose.css";
import "./styles/artifact.css";
import "./styles/home.css";

export const metadata: Metadata = {
  title: { default: "Bean", template: "%s | Bean" },
  description: "个人门户站：简历 / 工作项目 / 学习笔记 / 生活记录",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <a className="skip-link" href="#main-content">
          跳到主要内容
        </a>
        <SiteNav />
        <main className="site-main" id="main-content">
          {children}
        </main>
        <SiteFooter />
      </body>
    </html>
  );
}
