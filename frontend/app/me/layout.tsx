import type { Metadata } from "next";

// 私有区禁止静态化：每次请求都经 middleware 鉴权并按需渲染。
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "私有区",
  robots: { index: false, follow: false },
};

export default function MeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
