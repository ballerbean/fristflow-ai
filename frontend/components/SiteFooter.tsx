import Link from "next/link";

export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <p className="footer-copy">© {new Date().getFullYear()} Bean</p>
        <nav className="footer-links" aria-label="页脚导航">
          <Link href="/rss.xml">RSS</Link>
          <Link href="/about">关于</Link>
        </nav>
      </div>
    </footer>
  );
}
