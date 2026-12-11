"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const links: { href: string; label: string; hard?: boolean }[] = [
  // 四大核心域：工作 / 项目 / 记录 / 简历（AI 作品与 Prompt Atlas 归入项目，英语归入记录）
  { href: "/work", label: "工作" },
  { href: "/project", label: "项目" },
  { href: "/notes", label: "记录" },
  { href: "/resume", label: "简历" },
];

const drawerExtraLinks: { href: string; label: string }[] = [
  { href: "/prompt-atlas", label: "Prompt Atlas" },
  { href: "/ai/works", label: "AI 作品" },
  { href: "/english", label: "英语课次" },
  { href: "/tags", label: "标签索引" },
  { href: "/about", label: "关于" },
];

export default function SiteNav() {
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const desktopSearchInputRef = useRef<HTMLInputElement>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement>(null);

  const isActive = (href: string) => {
    if (href === "/project") {
      return (
        pathname === "/project" ||
        pathname.startsWith("/project/") ||
        pathname.startsWith("/prompt-atlas") ||
        pathname.startsWith("/ai/works")
      );
    }
    if (href === "/notes") {
      return (
        pathname === "/notes" ||
        pathname.startsWith("/notes/") ||
        pathname.startsWith("/english") ||
        (pathname.startsWith("/ai") && !pathname.startsWith("/ai/works"))
      );
    }
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  // 路由变化时自动收起移动端抽屉与搜索栏
  useEffect(() => {
    setMobileMenuOpen(false);
    setMobileSearchOpen(false);
  }, [pathname]);

  // 全局 `/` 快捷键聚焦搜索框；Esc 键关闭移动端展开面板
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
        setMobileSearchOpen(false);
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
        if (window.innerWidth >= 768 && desktopSearchInputRef.current) {
          event.preventDefault();
          desktopSearchInputRef.current.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  const toggleMobileSearch = () => {
    setMobileMenuOpen(false);
    setMobileSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        requestAnimationFrame(() => mobileSearchInputRef.current?.focus());
      }
      return next;
    });
  };

  const toggleMobileMenu = () => {
    setMobileSearchOpen(false);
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
          <form className="nav-search" action="/search" method="GET" role="search">
            <label className="nav-search__label sr-only" htmlFor="nav-search-input">
              搜索站内内容
            </label>
            <input
              className="nav-search__input"
              id="nav-search-input"
              name="q"
              placeholder="搜索 ( / )"
              ref={desktopSearchInputRef}
              type="search"
            />
            <button className="nav-search__submit" type="submit">
              搜索
            </button>
          </form>

          <div className="nav-links">
            {links.map((link) =>
              link.hard ? (
                <a className="nav-link" href={link.href} key={link.href}>
                  {link.label}
                </a>
              ) : (
                <Link
                  aria-current={isActive(link.href) ? "page" : undefined}
                  className="nav-link"
                  href={link.href}
                  key={link.href}
                >
                  {link.label}
                </Link>
              ),
            )}
          </div>

          {/* 移动端单行操作按钮（保持 64px 高度） */}
          <div className="nav-mobile-actions">
            <button
              aria-controls="mobile-search-panel"
              aria-expanded={mobileSearchOpen}
              aria-label={mobileSearchOpen ? "收起搜索" : "打开搜索"}
              className={`nav-mobile-btn${mobileSearchOpen ? " is-active" : ""}`}
              onClick={toggleMobileSearch}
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

        {/* 移动端搜索展开条 */}
        {mobileSearchOpen && (
          <div className="nav-mobile-panel" id="mobile-search-panel">
            <div className="container">
              <form
                className="nav-mobile-search"
                action="/search"
                method="GET"
                onSubmit={() => setMobileSearchOpen(false)}
                role="search"
              >
                <label className="sr-only" htmlFor="mobile-search-input">
                  搜索站内内容
                </label>
                <input
                  className="nav-mobile-search__input"
                  id="mobile-search-input"
                  name="q"
                  placeholder="输入关键词搜索文章…"
                  ref={mobileSearchInputRef}
                  type="search"
                />
                <button className="nav-mobile-search__submit" type="submit">
                  搜索 <span aria-hidden="true">→</span>
                </button>
              </form>
            </div>
          </div>
        )}

        {/* 移动端纸面导航抽屉 */}
        {mobileMenuOpen && (
          <div className="nav-mobile-panel nav-mobile-drawer" id="mobile-nav-drawer">
            <div className="container">
              <ul className="nav-mobile-drawer__list">
                {links.map((link) => (
                  <li className="nav-mobile-drawer__item" key={link.href}>
                    <Link
                      aria-current={isActive(link.href) ? "page" : undefined}
                      className="nav-mobile-drawer__link"
                      href={link.href}
                      onClick={() => setMobileMenuOpen(false)}
                    >
                      <span>{link.label}</span>
                      <span aria-hidden="true" className="nav-mobile-drawer__arrow">
                        →
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              <div className="nav-mobile-drawer__extra">
                {drawerExtraLinks.map((item) => (
                  <Link
                    aria-current={isActive(item.href) ? "page" : undefined}
                    className="nav-mobile-drawer__sublink"
                    href={item.href}
                    key={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        )}
      </nav>
    </header>
  );
}
