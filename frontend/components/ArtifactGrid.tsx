import type { Article } from "@/lib/api";
import ArtifactCard from "./ArtifactCard";

export default function ArtifactGrid({ articles }: { articles: Article[] }) {
  return (
    <div className="artifact-grid">
      {articles.map((article) => (
        <ArtifactCard article={article} key={article.id} />
      ))}
    </div>
  );
}
