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
