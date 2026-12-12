import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import BackToTop from "@/components/BackToTop";
import {
  ArticleDetailSkeleton,
  ArticleListSkeleton,
  WorksSkeleton,
} from "@/components/Skeleton";
import NotesLoading from "@/app/notes/loading";
import NoteDetailLoading from "@/app/notes/[slug]/loading";
import WorksLoading from "@/app/ai/works/loading";

describe("三升级包：骨架屏与回顶部", () => {
  it("骨架屏带 aria-busy 与读屏状态文案，无闪烁块类名", () => {
    for (const html of [
      renderToStaticMarkup(<ArticleListSkeleton />),
      renderToStaticMarkup(<ArticleDetailSkeleton />),
      renderToStaticMarkup(<WorksSkeleton />),
    ]) {
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain('role="status"');
      expect(html).toContain("sk-line");
      expect(html).not.toContain("shimmer");
    }
  });

  it("loading.tsx 分别渲染列表/详情/作品骨架", () => {
    expect(renderToStaticMarkup(<NotesLoading />)).toContain("文章列表加载中");
    expect(renderToStaticMarkup(<NoteDetailLoading />)).toContain("文章加载中");
    expect(renderToStaticMarkup(<WorksLoading />)).toContain("作品列表加载中");
  });

  it("回顶部按钮挂载后 Portal 到 body，SSR 不渲染（无 JS 不出现死按钮）", () => {
    expect(renderToStaticMarkup(<BackToTop />)).toBe("");
  });
});
