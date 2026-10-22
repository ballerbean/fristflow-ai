// 后端 API 基址：Docker Compose 内由环境变量注入；本地开发默认 localhost:8000
const API_BASE = process.env.DJANGO_API_BASE_URL ?? "http://localhost:8000";

/** 所有公开接口统一封装，强制 no-store 保证与 PostgreSQL 真相源强一致。 */
export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}/api/v1/public${path}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`API ${path} -> ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export interface Article {
  id: string;
  title: string;
  slug: string;
  category: "notes" | "work" | "life" | "resume" | "project";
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
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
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

export interface HomeData {
  hero?: HomeHero;
  featured: Article[];
  counts: { notes: number; work: number; life: number; resume: number; project: number };
  latest: Article[];
}