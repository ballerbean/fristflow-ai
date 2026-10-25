"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links: { href: string; label: string; hard?: boolean }[] = [
  // 记账不再占顶部导航：改由「项目 → 功能」的记账卡进入（C 方案），
  // 真账本已开启读取保护，未解锁点击只会撞校验码门。
  { href: "/work", label: "工作" },
  { href: "/project", label: "项目" },
  { href: "/notes", label: "笔记" },
  { href: "/ai", label: "AI" },
  { href: "/english", label: "英语" },
  { href: "/resume", label: "简历" },
];

export default function SiteNav() {
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className="site-header">
      <nav className="site-nav" aria-label="主导航">
        <div className="container site-nav__inner">
          <Link className="brand" href="/" aria-label="Bean 首页">
            Bean
          </Link>
          <form className="nav-search" action="/search" method="GET" role="search">
            <label className="nav-search__label sr-only" htmlFor="nav-search-input">
              搜索站内内容
            </label>
            <input
              className="nav-search__input"
              id="nav-search-input"
              name="q"
              placeholder="搜索文章"
              type="search"
            />
            <button className="nav-search__submit" type="submit">
              搜索
            </button>
          </form>
          <div className="nav-links">
            {links.map((link) =>
              link.hard ? (
                // 记账是反代到独立容器的整页应用，必须整页跳转而非客户端路由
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
        </div>
      </nav>
    </header>
  );
}
