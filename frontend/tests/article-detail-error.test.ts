import { describe, it, expect, vi } from "vitest";
import { ApiError } from "@/lib/api";

// notFound() 在 Next 里靠抛特殊错误中断渲染；这里用哨兵错误模拟，
// 以便断言页面到底走了 notFound 还是把错误上抛给 error boundary。
const NOT_FOUND = new Error("NEXT_NOT_FOUND_SENTINEL");
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw NOT_FOUND;
  },
}));

import AiPage from "@/app/ai/[slug]/page";
import NotesPage from "@/app/notes/[slug]/page";
import WorkPage from "@/app/work/[slug]/page";
import ProjectPage from "@/app/project/[slug]/page";
import EnglishPage from "@/app/english/[slug]/page";

const pages = [
  ["ai", AiPage],
  ["notes", NotesPage],
  ["work", WorkPage],
  ["project", ProjectPage],
  ["english", EnglishPage],
] as const;

function callPage(Page: (typeof pages)[number][1]) {
  return Page({ params: Promise.resolve({ slug: "some-slug" }) });
}

describe("文章详情页错误分流", () => {
  it.each(pages)("%s: 后端 404 时走 notFound", async (_name, Page) => {
    global.fetch = async () => new Response("{}", { status: 404 });
    await expect(callPage(Page)).rejects.toBe(NOT_FOUND);
  });

  it.each(pages)("%s: 后端 5xx 时上抛 ApiError，不伪装成 404", async (_name, Page) => {
    global.fetch = async () => new Response("{}", { status: 503 });
    const error = await callPage(Page).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(503);
  });

  it.each(pages)("%s: 网络错误时原样上抛，不伪装成 404", async (_name, Page) => {
    const networkError = new TypeError("fetch failed");
    global.fetch = async () => {
      throw networkError;
    };
    await expect(callPage(Page)).rejects.toBe(networkError);
  });
});
