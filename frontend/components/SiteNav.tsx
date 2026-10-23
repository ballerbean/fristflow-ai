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
