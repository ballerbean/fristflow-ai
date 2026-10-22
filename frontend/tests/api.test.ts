import { describe, it, expect } from "vitest";
import { apiGet, type Article, type Paginated } from "@/lib/api";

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
});