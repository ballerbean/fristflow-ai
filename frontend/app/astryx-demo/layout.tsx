import type { Metadata } from "next";
// Astryx 试用（trial-astryx 分支）：样式只在本路由段引入，不进全局 globals.css，
// 避免 reset 与主题 token 影响现有页面。导入顺序按 Astryx 官方 Next.js 接入说明：
// fonts → reset(@layer reset) → astryx.css(@layer astryx-base) → theme.css(@layer astryx-theme)。
import "@astryxdesign/theme-neutral/fonts.css";
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import "@astryxdesign/theme-neutral/theme.css";

export const metadata: Metadata = {
  title: "Astryx 试用",
  robots: { index: false, follow: false },
};

export default function AstryxDemoLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
