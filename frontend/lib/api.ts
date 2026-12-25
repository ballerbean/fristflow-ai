// 后端 API 基址：Docker Compose 内由环境变量注入；本地开发默认 localhost:8000
const API_BASE = process.env.DJANGO_API_BASE_URL ?? "http://localhost:8000";

/**
 * 接口错误：保留 HTTP 状态码，页面据此区分「内容不存在（404）」
 * 与「后端不可用（5xx 等）」，避免后端宕机被伪装成 404。
 */
export class ApiError extends Error {
  readonly status: number;

  constructor(path: string, status: number) {
    super(`API ${path} -> ${status}`);
    this.name = "ApiError";
    this.status = status;
  }
}

/** 所有公开接口统一封装，强制 no-store 保证与 PostgreSQL 真相源强一致。 */
export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}/api/v1/public${path}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new ApiError(path, res.status);
  }
  return res.json() as Promise<T>;
}

export type ArticleKind = "article" | "artifact" | "feature" | "log" | "lesson";

/** 作品扩展元数据：仅 kind=artifact 的公开文章会返回。 */
export interface ArtifactMeta {
  gallery?: string[];
  /** 站内入口路径（如 /prompt-atlas），只接受 / 开头的站内绝对路径。 */
  entry_url?: string;
  tool_url?: string;
  demo_url?: string;
  /** 站内演示路径（如 /demos/slug/），只接受 / 开头的站内绝对路径。 */
  demo_path?: string;
  /** 演示封面截图（站内路径），有则用它替代 iframe 预览。 */
  cover?: string;
}

/** 功能状态：在线 / 建设中 / 归档。 */
export type FeatureStatus = "online" | "building" | "archived";

/** 功能扩展元数据：仅 kind=feature 的公开文章会返回。 */
export interface FeatureMeta {
  /** 功能入口：站内用 / 开头相对路径，外链用 http(s)。 */
  entry_url?: string;
  status?: FeatureStatus;
  /** 技术栈短标签。 */
  tech?: string[];
  description?: string;
}

/** 课程笔记扩展元数据：仅 kind=lesson 的公开文章会返回（除正文外的最小定位信息）。 */
export interface LessonMeta {
  book?: string;
  /** 站内课次序号（1 起），用于排序与上一课/下一课。 */
  unit_no?: number;
  lesson_no?: number;
  lesson_end?: number;
  title_en?: string;
  grammar_focus?: string;
}

/** 公开接口按 kind 返回的扩展字段并集，未返回的键缺省。 */
export type ArticleMeta = ArtifactMeta & FeatureMeta & LessonMeta;

/** 详情页相关文章条目：后端精简返回，绝不含正文。 */
export type ArticleTeaser = Pick<
  Article,
  "category" | "slug" | "title" | "summary" | "published_at" | "reading_minutes"
>;

export interface Article {
  id: string;
  title: string;
  slug: string;
  category: "notes" | "work" | "resume" | "project" | "ai" | "english";
  /** P1 文档归档类目；旧后端缺省，调用方按 "other" 处理。 */
  archive_category?: ArchiveCategory;
  source?: string;
  summary: string;
  content_md: string;
  cover_image: string | null;
  status: "draft" | "published" | "archived";
  reviewed: boolean;
  sensitive_scan_passed: boolean;
  deleted: boolean;
  published_at: string | null;
  updated_at: string;
  reading_minutes: number;
  is_featured: boolean;
  tags: { name: string; slug: string }[];
  kind?: ArticleKind;
  meta?: ArticleMeta;
  /** 详情端点内嵌的相关文章；列表端点与旧后端缺省，调用方按 [] 处理。 */
  related?: ArticleTeaser[];
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export type ArchiveCategory = "sap" | "ai" | "english" | "reading" | "life" | "other";

export interface ArticleQuery {
  archiveCategory?: ArchiveCategory;
  category?: Article["category"];
  kind?: ArticleKind;
  page?: number;
  pageSize?: number;
}

/** 公开文章列表取数；未传的参数交给后端默认值。 */
export async function fetchArticles(query: ArticleQuery = {}): Promise<Paginated<Article>> {
  const params = new URLSearchParams();
  if (query.category) params.set("category", query.category);
  if (query.archiveCategory) params.set("archive_category", query.archiveCategory);
  if (query.kind) params.set("kind", query.kind);
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.pageSize !== undefined) params.set("page_size", String(query.pageSize));
  const search = params.toString();
  return apiGet<Paginated<Article>>(`/articles${search ? `?${search}` : ""}`);
}

export interface Tag {
  name: string;
  slug: string;
}

export interface HomeHeroButton {
  label: string;
  href: string;
}

export interface HomeHero {
  eyebrow: string;
  title: string;
  description: string;
  buttons: HomeHeroButton[];
}

/** 首页章节里的近期条目（后端每章最多返回 3 条）。 */
export interface HomeChapterItem {
  title: string;
  slug: string;
  published_at: string | null;
  reading_minutes: number;
}

/** 首页章节：空板块不上首页，故 chapters 只包含有已发布内容的分类。 */
export interface HomeChapter {
  category: Article["category"];
  count: number;
  recent: HomeChapterItem[];
}

export interface HomeData {
  hero?: HomeHero;
  featured: Article[];
  counts: Record<Article["category"], number>;
  latest: Article[];
  /** 后端未升级时缺省，调用方按 [] 处理。 */
  chapters?: HomeChapter[];
}

/**
 * 私有区（/api/v1/me/*）只读接口，只允许在服务端调用：
 * 调用方需转发 Django session cookie，响应不缓存、不落客户端。
 */
export async function apiMeGet<T>(path: string, cookie?: string): Promise<T> {
  const res = await fetch(`${API_BASE}/api/v1/me${path}`, {
    cache: "no-store",
    headers: cookie
      ? { Accept: "application/json", Cookie: cookie }
      : { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new ApiError(path, res.status);
  }
  return res.json() as Promise<T>;
}

/** 金额单位均为「分」，由页面负责换算展示。 */
export interface FinanceSummary {
  month: string;
  income: number;
  expense: number;
  net: number;
}

export interface FinanceCategory {
  id: number;
  name: string;
  parent_name: string | null;
  total: number;
}

export interface FinanceTrendPoint {
  month: string;
  income: number;
  expense: number;
}