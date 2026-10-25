/**
 * 路由入场容器。
 *
 * App Router 的 template 在每次导航时重新挂载（区别于 layout 的跨路由复用），
 * 因此挂上 .u-enter 就天然得到「进入有动效、离开干脆」：进入 1.1s 淡入上浮，
 * 离开无动画 = 最快。不加载遮罩、不拦截路由、不改 layout.tsx。
 */
export default function RouteTemplate({ children }: { children: React.ReactNode }) {
  return <div className="u-enter">{children}</div>;
}
