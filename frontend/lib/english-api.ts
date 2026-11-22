import { apiGet, type Article, type Paginated } from "@/lib/api";

/** 与 lib/api.ts 同源的后端基址；本文件有几处需要带上登录态直连。 */
const API_BASE = process.env.DJANGO_API_BASE_URL ?? "http://localhost:8000";

/** 课程笔记索引条目：后端 /english/lessons 返回的精简字段，绝不含正文。 */
export interface LessonIndexItem {
  slug: string;
  /** 文章标题，形如 Lesson 091&92 Poor Ian! 可怜的伊恩！ */
  title: string;
  summary: string;
  book: string;
  /** 站内课次序号（1 起），索引与上一课/下一课按它排序。 */
  unit_no: number;
  lesson_no: number;
  lesson_end: number;
  title_en: string;
  grammar_focus: string;
  /** 教材进度状态：来自后台自记的课次状态，未记为 not_started。 */
  status: "not_started" | "learning" | "done";
  /** 该课是否已录入课文原文（正文本身不经索引接口出站）。 */
  has_script: boolean;
  published_at: string | null;
}

/** GET /api/v1/public/english/lessons 的响应。 */
export interface LessonIndex {
  items: LessonIndexItem[];
  total: number;
}

/** 课程笔记索引；book 省略时返回全部教材的课次。 */
export function fetchEnglishLessons(book?: string): Promise<LessonIndex> {
  const query = book ? `?book=${encodeURIComponent(book)}` : "";
  return apiGet<LessonIndex>(`/english/lessons${query}`);
}

/**
 * 课文原文与译文：先试私有接口（带登录态），没登录或该课未对公众开放则退回公开接口。
 * 两条路都 404 时返回 null，由页面决定不渲染该区块。
 */
export async function fetchLessonScript(
  slug: string,
  sessionId?: string,
): Promise<LessonScript | null> {
  const encoded = encodeURIComponent(slug);
  const privateUrl = `${API_BASE}/api/v1/me/english/lessons/${encoded}/script`;
  const publicUrl = `${API_BASE}/api/v1/public/english/lessons/${encoded}/script`;

  if (sessionId) {
    const res = await fetch(privateUrl, {
      cache: "no-store",
      headers: { Accept: "application/json", Cookie: `sessionid=${sessionId}` },
    }).catch(() => null);
    if (res?.ok) return (await res.json()) as LessonScript;
  }
  const res = await fetch(publicUrl, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  }).catch(() => null);
  return res?.ok ? ((await res.json()) as LessonScript) : null;
}

/** 课文原文与中文译文：教材课文属版权内容，默认只对登录管理员返回。 */
export interface LessonScript {
  slug: string;
  title: string;
  text_en: string;
  text_zh: string;
  /** 作者是否已把该课课文对公众开放。 */
  is_public: boolean;
  updated_at: string;
}

const LESSON_NUMBER_PAD = 3;

/** 课次号展示：Lesson 091&92（单课时只给一个号）。 */
export function formatLessonNumber(
  item: Pick<LessonIndexItem, "lesson_no" | "lesson_end">,
): string {
  const start = String(item.lesson_no).padStart(LESSON_NUMBER_PAD, "0");
  if (!item.lesson_end || item.lesson_end === item.lesson_no) return start;
  // 小节字（12.5px）里 & 夹在数字中几乎看不清，前后留一档空格保证可读。
  return `${start} & ${String(item.lesson_end).padStart(2, "0")}`;
}

/** 英语板块文章流，仅取已发布的 article 类型（课程笔记走 lessons 接口）。 */
export function fetchEnglishArticles(
  page: number,
  pageSize: number,
): Promise<Paginated<Article>> {
  return apiGet<Paginated<Article>>(
    `/articles?category=english&kind=article&page=${page}&page_size=${pageSize}`,
  );
}

/** 最近完成的一条课时；无关联已发布笔记时 article_slug 为 null。 */
export interface CourseRecentItem {
  lesson_no: number;
  /** 我自己写的主题，后台可留空。 */
  title: string;
  finished_at: string | null;
  article_slug: string | null;
}

/** 单本教材进度：total 是教材固定课数，不随录入进度变化。 */
export interface CourseBookProgress {
  book: string;
  label: string;
  total: number;
  done: number;
  learning: number;
  /** 最多 3 条，按完成日期倒序。 */
  recent: CourseRecentItem[];
}

/** GET /api/v1/public/english/courses 的响应。 */
export interface EnglishCourses {
  books: CourseBookProgress[];
}

/** 公开教材进度；后端 max-age=60，失败时抛错由页面降级处理。 */
export function fetchEnglishCourses(): Promise<EnglishCourses> {
  return apiGet<EnglishCourses>("/english/courses");
}
