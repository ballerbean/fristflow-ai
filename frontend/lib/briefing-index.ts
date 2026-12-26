import { readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

/**
 * 晨报索引（飞书一期试点同步产物）：只在服务端运行时读取私有数据文件
 * `data/briefing_index.private.json`（data/ 已 gitignore，不进仓库）。
 *
 * 安全边界：
 * - 标题数据绝不静态 import 进前端 bundle，也不得被客户端组件引用；
 *   本模块只能由服务端组件（如 /records/briefings，已有 middleware 鉴权）调用。
 * - link_hash / quarantined 解析时剥离；云文档/HTML 链接只允许登录区
 *   页面（/records/briefings，middleware 鉴权）服务端渲染，绝不进公开页。
 * - 文件不存在、不可读或内容损坏时返回空索引（available=false），
 *   页面据此显示空/需登录提示，不抛错、不崩构建。
 * - 条目默认草稿、双标记关闭；双标记都打开才算可公开。
 */
export interface BriefingIndexEntry {
  date: string; title: string; status: string;
  is_public: boolean; desensitized: boolean;
  /** 飞书云文档/HTML 链接：仅服务端、仅登录区页面渲染，绝不进公开页。 */
  link: string; html_link: string;
  /** 主题标签（如 SAP WM）与条目数：报表呈现用，缺失为空/0。 */
  tags: readonly string[]; count: number;
}

export interface BriefingIndex {
  source: string;
  entries: readonly BriefingIndexEntry[];
  /** 私有数据文件存在且解析成功时为 true；缺失/损坏时 false。 */
  available: boolean;
  /** 飞书多维表格链接：仅登录区渲染，存私有文件不进仓库。 */
  base_url: string;
}

export function isPublishable(e: BriefingIndexEntry): boolean {
  return e.status === "published" && e.is_public && e.desensitized;
}

const EMPTY: BriefingIndex = { source: "", entries: [], available: false, base_url: "" };

/** 把私有文件的原始 JSON 收敛成安全条目：只保留白名单字段，类型不对的丢弃。 */
export function parseBriefingIndex(raw: unknown): BriefingIndex {
  if (!raw || typeof raw !== "object") return EMPTY;
  const obj = raw as Record<string, unknown>;
  const rows = Array.isArray(obj.entries) ? obj.entries : [];
  const entries: BriefingIndexEntry[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (typeof r.date !== "string" || typeof r.title !== "string" || !r.title) continue;
    entries.push({
      date: r.date,
      title: r.title,
      status: typeof r.status === "string" ? r.status : "draft",
      is_public: r.is_public === true,
      desensitized: r.desensitized === true,
      link: typeof r.link === "string" && r.link.startsWith("https://") ? r.link : "",
      html_link: typeof r.html_link === "string" && r.html_link.startsWith("https://") ? r.html_link : "",
      tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === "string") : [],
      count: typeof r.count === "number" && Number.isFinite(r.count) ? r.count : 0,
    });
  }
  return {
    source: typeof obj.source === "string" ? obj.source : "",
    entries,
    available: true,
    base_url: typeof obj.base_url === "string" && obj.base_url.startsWith("https://") ? obj.base_url : "",
  };
}

/**
 * 私有数据文件候选路径（按序尝试）：
 * 1. 环境变量 BRIEFING_INDEX_PRIVATE_PATH（部署时挂载私有文件用）；
 * 2. 仓库根 data/（cwd 为仓库根时）；
 * 3. ../data/（cwd 为 frontend/ 时，next dev/start 的常见情形）。
 */
function candidatePaths(explicitPath?: string): string[] {
  if (explicitPath) return [explicitPath];
  const fromEnv = process.env.BRIEFING_INDEX_PRIVATE_PATH;
  if (fromEnv) return [isAbsolute(fromEnv) ? fromEnv : resolve(process.cwd(), fromEnv)];
  return [
    join(process.cwd(), "data", "briefing_index.private.json"),
    join(process.cwd(), "..", "data", "briefing_index.private.json"),
  ];
}

/** 服务端读取私有晨报索引；任何失败都回退空索引，绝不抛错。 */
export function loadBriefingIndex(explicitPath?: string): BriefingIndex {
  for (const path of candidatePaths(explicitPath)) {
    try {
      return parseBriefingIndex(JSON.parse(readFileSync(path, "utf-8")));
    } catch {
      // 文件不存在/不可读/JSON 损坏：试下一个候选，最终回退空索引。
    }
  }
  return EMPTY;
}
