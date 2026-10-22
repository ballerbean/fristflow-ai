import { apiGet, type Article, type Paginated } from "@/lib/api";
import EmptyState from "@/components/EmptyState";
import Prose from "@/components/Prose";

export default async function Page() {
  let data: Paginated<Article> | null = null;
  try {
    data = await apiGet<Paginated<Article>>(
      "/articles?category=resume&page=1&page_size=1",
    );
  } catch {
    data = null;
  }
  const article = data?.items[0];

  return (
    <div className="page">
      <div className="container">
        <div className="document-column">
          <header className="page-header">
            <p className="eyebrow">RESUME / PROFILE</p>
            <h1 className="page-title">个人简历</h1>
            <p className="page-description">
              个人经历、能力结构与职业线索的公开整理。
            </p>
          </header>

          {article ? (
            <article className="resume-document">
              <Prose content={article.content_md} />
            </article>
          ) : (
            <EmptyState
              actionHref="/about"
              actionLabel="了解更多"
              description="简历内容整理完成后会在这里公开。"
              title="暂无公开简历"
            />
          )}
        </div>
      </div>
    </div>
  );
}
