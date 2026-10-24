"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/work", label: "工作" },
  { href: "/project", label: "项目" },
  { href: "/notes", label: "笔记" },
  { href: "/ai", label: "AI" },
  { href: "/english", label: "英语" },
  { href: "/life", label: "生活" },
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
              placeholder="搜索标题与正文"
              type="search"
            />
            <button className="nav-search__submit" type="submit">
              搜索
            </button>
          </form>
          <div className="nav-links">
            {links.map((link) => (
              <Link
                aria-current={isActive(link.href) ? "page" : undefined}
                className="nav-link"
                href={link.href}
                key={link.href}
              >
                {link.label}
              </Link>
            ))}
          </div>
        </div>
      </nav>
    </header>
  );
}
