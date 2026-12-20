"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import SearchOverlay from "@/components/SearchOverlay";
import { NAV_ZONES, activeNavZoneId, type NavLink } from "@/lib/navigation";

export default function SiteNav() {
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchSeed, setSearchSeed] = useState("");
  const desktopSearchInputRef = useRef<HTMLInputElement>(null);

  const activeZone = activeNavZoneId(pathname);
  const isZoneActive = (zoneId: string) => activeZone === zoneId;
  const isLinkActive = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`);

  // 路由变化时自动收起移动端抽屉与搜索栏
  useEffect(() => {
    setMobileMenuOpen(false);
    setSearchOpen(false);
  }, [pathname]);

  // 全局 `/` 快捷键聚焦搜索框；Esc 键关闭移动端展开面板
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        setSearchSeed("");
        setSearchOpen(true);
        return;
      }
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
        return;
      }
      if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLTextAreaElement) &&
        !(event.target instanceof HTMLSelectElement) &&
        !(event.target instanceof HTMLElement && event.target.isContentEditable)
      ) {
        event.preventDefault();
        setSearchSeed("");
        setSearchOpen(true);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  const openSearch = (seed = "") => {
    setMobileMenuOpen(false);
    setSearchSeed(seed);
    setSearchOpen(true);
  };

  const toggleMobileMenu = () => {
    setMobileMenuOpen((prev) => !prev);
  };

  return (
    <header className="site-header">
      <nav className="site-nav" aria-label="主导航">
        <div className="container site-nav__inner">
          <Link className="brand" href="/" aria-label="Bean 首页">
            Bean
          </Link>

          {/* 桌面端搜索与主导航 */}
          <form
            className="nav-search"
            action="/search"
            method="GET"
            onSubmit={(event) => {
              event.preventDefault();
              openSearch(desktopSearchInputRef.current?.value ?? "");
            }}
            role="search"
          >
            <label className="nav-search__label sr-only" htmlFor="nav-search-input">
              搜索站内内容
            </label>
            <input
              className="nav-search__input"
              id="nav-search-input"
              name="q"
              placeholder="搜索 (⌘K)"
              ref={desktopSearchInputRef}
              type="search"
            />
            <button className="nav-search__submit" type="submit">
              搜索
            </button>
          </form>

          <div className="nav-links">
            {NAV_ZONES.map((zone) => (
              <Link
                aria-current={isZoneActive(zone.id) ? "page" : undefined}
                className="nav-link"
                href={zone.href}
                key={zone.id}
                title={zone.description}
              >
                {zone.label}
              </Link>
            ))}
          </div>

          {/* 移动端单行操作按钮（保持 64px 高度） */}
          <div className="nav-mobile-actions">
            <button
              aria-label="打开搜索"
              className="nav-mobile-btn"
              onClick={() => openSearch()}
              type="button"
            >
              搜索
            </button>
            <button
              aria-controls="mobile-nav-drawer"
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? "收起菜单" : "打开菜单"}
              className={`nav-mobile-btn${mobileMenuOpen ? " is-active" : ""}`}
              onClick={toggleMobileMenu}
              type="button"
            >
              {mobileMenuOpen ? "关闭" : "菜单"}
            </button>
          </div>
        </div>

        {/* 移动端纸面导航抽屉 */}
        {mobileMenuOpen && (
          <div className="nav-mobile-panel nav-mobile-drawer" id="mobile-nav-drawer">
            <div className="container">
              <ul className="nav-mobile-drawer__list">
                {NAV_ZONES.map((zone) => (
                  <li className="nav-mobile-drawer__item" key={zone.id}>
                    <Link
                      aria-current={isZoneActive(zone.id) ? "page" : undefined}
                      className="nav-mobile-drawer__link"
                      href={zone.href}
                      onClick={() => setMobileMenuOpen(false)}
                    >
                      <span>{zone.label}</span>
                      <span aria-hidden="true" className="nav-mobile-drawer__arrow">
                        →
                      </span>
                    </Link>
                    <div className="nav-mobile-drawer__extra nav-mobile-drawer__zone-links">
                      {zone.links.map((item: NavLink) =>
                        item.hard ? (
                          <a
                            className="nav-mobile-drawer__sublink"
                            href={item.href}
                            key={item.href}
                            onClick={() => setMobileMenuOpen(false)}
                          >
                            {item.label}
                          </a>
                        ) : (
                          <Link
                            aria-current={isLinkActive(item.href) ? "page" : undefined}
                            className="nav-mobile-drawer__sublink"
                            href={item.href}
                            key={item.href}
                            onClick={() => setMobileMenuOpen(false)}
                          >
                            {item.label}
                          </Link>
                        ),
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </nav>
      <SearchOverlay
        initialQuery={searchSeed}
        onClose={() => setSearchOpen(false)}
        open={searchOpen}
      />
    </header>
  );
}
