import { apiGet, type Article, type Paginated } from "@/lib/api";

/** 词汇量快照：日期 + 已掌握词数。 */
export interface EnglishVocabPoint {
  date: string;
  known_words: number;
}

/** 单条口语练习记录；后端不返回备注与音频。 */
export interface EnglishSpeakingEntry {
  date: string;
  /** 后端为非空整数，0 表示未记录时长。 */
  duration_min: number;
  material: string;
  /** 未评分时后端返回 null。 */
  score: number | null;
}

/** GET /api/v1/public/english/stats 的响应。 */
export interface EnglishStats {
  /** 打卡日期，格式 YYYY-MM-DD，已按日期去重。 */
  checkins: string[];
  vocab_series: EnglishVocabPoint[];
  speaking_recent: EnglishSpeakingEntry[];
}

/** 公开学习看板统计；无鉴权、无敏感字段。 */
export function fetchEnglishStats(): Promise<EnglishStats> {
  return apiGet<EnglishStats>("/english/stats");
}

/** 英语板块文章流，仅取已发布的 article 类型。 */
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

/** 公开教材进度；后端 no-store，失败时抛错由页面降级处理。 */
export function fetchEnglishCourses(): Promise<EnglishCourses> {
  return apiGet<EnglishCourses>("/english/courses");
}
