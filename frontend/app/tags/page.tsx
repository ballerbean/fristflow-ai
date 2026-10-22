import { apiGet, type Tag } from "@/lib/api";
import EmptyState from "@/components/EmptyState";
import TagPill from "@/components/TagPill";

export default async function TagsPage() {
  let tags: Tag[] = [];
  try {
    tags = await apiGet<Tag[]>("/tags");
  } catch {
    tags = [];
  }

  return (
    <div className="page">
      <div className="container">
        <header className="page-header">
          <p className="eyebrow">INDEX / TOPICS</p>
          <h1 className="page-title">标签</h1>
          <p className="page-description">按主题浏览已经公开的文章与记录。</p>
        </header>

        {tags.length > 0 ? (
          <div className="tag-cloud">
            {tags.map((tag) => (
              <TagPill key={tag.slug} name={tag.name} slug={tag.slug} />
            ))}
          </div>
        ) : (
          <EmptyState
            actionHref="/"
            actionLabel="返回首页"
            description="公开文章产生标签后会在这里汇总。"
            title="暂无标签"
          />
        )}
      </div>
    </div>
  );
}
