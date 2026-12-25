"use client";
// 工作台 App Shell（2026-12-25 UI 重做）：桌面左侧边栏，移动顶栏+底部导航。
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Theme } from "@astryxdesign/core/theme";
import { LinkProvider } from "@astryxdesign/core/Link";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import { Switch } from "@astryxdesign/core/Switch";
import { NAV_ZONES, activeNavZoneId } from "@/lib/navigation";
import { Icon } from "./icons";
const NAV_ICON: Record<string, string> = { home: "home", sap: "sap", ai: "ai", docs: "docs" };
const NAV_COUNT: Record<string, string> = { sap: "55", ai: "09:00", docs: "5类" };
export default function WorkbenchShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const d = new URLSearchParams(location.search).get("theme") === "dark" || localStorage.getItem("wb-theme") === "dark";
    setDark(d);
    document.documentElement.dataset.theme = d ? "dark" : "light";
    document.documentElement.style.colorScheme = d ? "dark" : "light";
  }, []);
  const toggle = (v: boolean) => {
    setDark(v);
    localStorage.setItem("wb-theme", v ? "dark" : "light");
    document.documentElement.dataset.theme = v ? "dark" : "light";
    document.documentElement.style.colorScheme = v ? "dark" : "light";
  };
  const active = activeNavZoneId(pathname);
  const items = [
    ...NAV_ZONES.map((z) => ({ id: z.id as string, label: z.label, href: z.href, icon: NAV_ICON[z.id] })),
    { id: "bench", label: "工作台", href: "/workbench", icon: "bench" },
  ];
  const isActive = (id: string) => (id === "home" && pathname === "/") || active === id || (id === "bench" && pathname.startsWith("/workbench"));
  return (
    <Theme theme={neutralTheme} mode={dark ? "dark" : "light"}>
      <LinkProvider component={Link}>
        <div className="wb-shell" data-wb-theme={dark ? "dark" : "light"}>
          <aside className="wb-side">
            <Link href="/" className="wb-brand">
              <span className="wb-brand-mark">B</span>
              <span className="wb-brand-text"><strong>Bean 工作台</strong><small>SAP MM × AI</small></span>
            </Link>
            <div className="wb-side-label">导航</div><nav className="wb-side-nav" aria-label="工作台导航">
              {items.map((i) => (
                <Link key={i.id} href={i.href} className={`wb-side-item${isActive(i.id) ? " is-active" : ""}`}>
                  <Icon name={i.icon} size={19} /><span className="wb-side-text">{i.label}</span>{NAV_COUNT[i.id] && <em className="wb-count">{NAV_COUNT[i.id]}</em>}
                </Link>
              ))}
            </nav>
            <div className="wb-side-status"><span className="wb-dot" /><span>晨报运行中</span><small>09:00</small></div>
            <div className="wb-side-foot">
              <Link href="/search" className="wb-side-item"><Icon name="search" size={19} /><span>搜索</span></Link>
              <Link href="/resume/one-page" className="wb-side-item"><Icon name="resume" size={19} /><span>简历一页纸</span></Link>
              <div className="wb-theme-row"><span>{dark ? "深色模式" : "浅色模式"}</span><Switch label="深色" value={dark} onChange={toggle} /></div>
            </div>
          </aside>
          <header className="wb-topbar">
            <Link href="/" className="wb-brand"><span className="wb-brand-mark">B</span><strong>Bean 工作台</strong></Link>
            <Switch label="深色" value={dark} onChange={toggle} />
          </header>
          <main id="main-content" className="wb-main"><div className="wb-container">{children}</div></main>
          <nav className="wb-bottomnav" aria-label="移动导航">
            {items.map((i) => (
              <Link key={i.id} href={i.href} className={isActive(i.id) ? "is-active" : ""}>
                <Icon name={i.icon} size={20} /><span>{i.label}</span>
              </Link>
            ))}
          </nav>
        </div>
      </LinkProvider>
    </Theme>
  );
}
