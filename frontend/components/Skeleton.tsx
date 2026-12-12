/* 骨架屏（#1）：发丝线 + 灰线条占位，形状对齐真实内容，无闪烁块。
   aria-busy + visually-hidden 状态文案供读屏播报；reduced-motion 下静止（uipack.css）。 */

function Lines({ count, className }: { count: number; className?: string }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <span aria-hidden="true" className={className ?? "sk-line"} key={i} />
      ))}
    </>
  );
}

/** 文章列表骨架：页头 + 条目行（标题线 + 摘要线 + 发丝线分隔）。 */
export function ArticleListSkeleton() {
  return (
    <div aria-busy="true" className="skeleton" role="status">
      <span className="visually-hidden">文章列表加载中</span>
      <div className="container skeleton__inner--wide">
        <span aria-hidden="true" className="sk-line sk-line--label" />
        <span aria-hidden="true" className="sk-line sk-line--title" />
        <span aria-hidden="true" className="sk-rule" />
        {Array.from({ length: 5 }, (_, i) => (
          <div aria-hidden="true" className="sk-list-item" key={i}>
            <span className="sk-line sk-line--item-title" />
            <span className="sk-line sk-line--item-desc" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** 文章详情骨架：面包屑/标题/元信息线 + 正文段落线。 */
export function ArticleDetailSkeleton() {
  return (
    <div aria-busy="true" className="skeleton" role="status">
      <span className="visually-hidden">文章加载中</span>
      <div className="container skeleton__inner">
        <span aria-hidden="true" className="sk-line sk-line--label" />
        <span aria-hidden="true" className="sk-line sk-line--title" />
        <span aria-hidden="true" className="sk-line sk-line--title-short" />
        <span aria-hidden="true" className="sk-line sk-line--meta" />
        <span aria-hidden="true" className="sk-rule" />
        <div aria-hidden="true" className="sk-paragraph">
          <Lines count={4} />
        </div>
        <div aria-hidden="true" className="sk-paragraph">
          <Lines count={3} />
        </div>
      </div>
    </div>
  );
}

/** 作品页骨架：页头 + 封面/标题/描述行，与 works 列表行同构。 */
export function WorksSkeleton() {
  return (
    <div aria-busy="true" className="skeleton" role="status">
      <span className="visually-hidden">作品列表加载中</span>
      <div className="container skeleton__inner--wide">
        <span aria-hidden="true" className="sk-line sk-line--label" />
        <span aria-hidden="true" className="sk-line sk-line--title" />
        <span aria-hidden="true" className="sk-rule" />
        {Array.from({ length: 4 }, (_, i) => (
          <div aria-hidden="true" className="sk-row" key={i}>
            <span className="sk-row__cover" />
            <span className="sk-row__body">
              <span className="sk-line sk-line--label" />
              <span className="sk-line" style={{ width: "52%", height: 16 }} />
              <span className="sk-line" style={{ width: "84%" }} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
