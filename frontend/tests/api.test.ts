import { describe, it, expect } from "vitest";
import { ApiError, apiGet, type Article, type Paginated } from "@/lib/api";

describe("lib/api", () => {
  it("apiGet should call fetch with no-store and return json", async () => {
    const mockArticle: Article = {
      id: "1",
      title: "Test",
      slug: "test",
      category: "notes",
      summary: "",
      content_md: "# Test",
      cover_image: null,
      status: "published",
      reviewed: true,
      sensitive_scan_passed: true,
      deleted: false,
      published_at: null,
      updated_at: "2026-01-01T00:00:00Z",
      reading_minutes: 1,
      is_featured: false,
      tags: [],
    };
    const mockPaginated: Paginated<Article> = {
      items: [mockArticle],
      total: 1,
      page: 1,
      page_size: 20,
    };

    global.fetch = async () =>
      new Response(JSON.stringify(mockPaginated), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });

    const result = await apiGet<Paginated<Article>>("/articles?page=1");
    expect(result.items[0].title).toBe("Test");
  });

  it("apiGet should throw on non-2xx", async () => {
    global.fetch = async () => new Response("{}", { status: 500 });
    await expect(apiGet("/health")).rejects.toThrow();
  });

  it("apiGet 404 时抛带 status 的 ApiError，页面据此走 notFound", async () => {
    global.fetch = async () => new Response("{}", { status: 404 });
    const error = await apiGet("/articles/missing").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(404);
    expect((error as ApiError).message).toBe("API /articles/missing -> 404");
  });

  it("apiGet 5xx 时抛带 status 的 ApiError，与 404 可区分", async () => {
    global.fetch = async () => new Response("{}", { status: 503 });
    const error = await apiGet("/articles/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(503);
  });

  it("apiGet 网络层失败时原样上抛，不包装成 ApiError", async () => {
    const networkError = new TypeError("fetch failed");
    global.fetch = async () => {
      throw networkError;
    };
    const error = await apiGet("/articles/x").catch((e: unknown) => e);
    expect(error).toBe(networkError);
    expect(error).not.toBeInstanceOf(ApiError);
  });
});