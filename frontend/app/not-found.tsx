import Link from "next/link";

export default function NotFound() {
  return (
    <div className="container not-found">
      <p className="not-found__code">ERROR / 404</p>
      <h1 className="not-found__title">页面不在这里。</h1>
      <p className="not-found__description">
        页面可能已被移动、撤下，或链接地址有误。
      </p>
      <Link className="button button--primary not-found__action" href="/">
        返回首页 <span aria-hidden="true">→</span>
      </Link>
    </div>
  );
}
