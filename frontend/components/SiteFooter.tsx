import Link from "next/link";

export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <p className="footer-copy">© {new Date().getFullYear()} Bean</p>
        <nav className="footer-links" aria-label="页脚导航">
          <a href="/ledger">记账</a>
          <Link href="/rss.xml">RSS</Link>
          <Link href="/about">关于</Link>
          <a href="https://github.com/ballerbean" rel="noopener noreferrer" target="_blank">
            GitHub
          </a>
          <a
            href="https://www.feishu.cn/invitation/page/add_contact/?token=f8eva951-e091-437f-acfc-3a73764ecf79&amp;unique_id=-lLDLt1iNbIKXCU1uKrPyg=="
            rel="noopener noreferrer"
            target="_blank"
          >
            飞书
          </a>
        </nav>
      </div>
    </footer>
  );
}
