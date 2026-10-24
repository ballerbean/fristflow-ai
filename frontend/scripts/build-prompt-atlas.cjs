/* eslint-disable @typescript-eslint/no-require-imports -- Node CJS 生成脚本 */
// 把 Obsidian 提示词看板的 prompts.js 转成站点 TS 数据文件。
// 清洗规则：删除 sourcePath（vault 内部路径）；保留 source（人读来源名）；
// 校验无本机路径/用户名字样残留。
const fs = require("fs");

global.window = {};
const src = fs.readFileSync(
  "C:/Obsidian_知识库/3_Output/提示词看板/prompts.js",
  "utf-8",
);
eval(src);
const { categories, sources, prompts } = global.window.PROMPT_ATLAS;

// ---- 清洗 ----
const cats = categories.map((c) => ({
  id: c.id,
  code: c.code,
  name: c.name,
  en: c.en,
  desc: c.desc,
  tags: c.tags,
})); // accent 一律丢弃（统一墨灰编号决策）

const byId = {};
for (const s of sources) byId[s.path] = s.name;

const items = prompts.map((p) => ({
  id: p.id,
  cat: p.cat,
  title: p.title,
  tags: p.tags,
  summary: p.summary,
  prompt: p.prompt,
  tip: p.tip,
  source: p.source,
  level: p.level,
}));

// ---- 硬红线：这些绝不允许出现在产物里 ----
const json = JSON.stringify({ cats, items });
const hard = [];
for (const pat of [/Bean/i, /[A-Za-z]:[\\/]/, /sourcePath/, /\.agents/, /accent/]) {
  const m = json.match(pat);
  if (m) hard.push(`${pat} -> ${m[0]}`);
}
if (hard.length) {
  console.error("HARD LEAK:", hard.join(" | "));
  process.exit(1);
}

// ---- 软提示：正文含 vault 目录名的条目（保留原文，仅报告，由用户定夺） ----
const soft = [];
for (const p of items) {
  const text = `${p.prompt}\n${p.tip}`;
  const hits = [
    ...new Set(text.match(/[0-9]_(Inbox|Raw|Wiki|Output|System|Archives|资源)/g) || []),
  ];
  if (hits.length) soft.push(`${p.id} (${p.title}) -> ${hits.join(", ")}`);
}
console.log(`软提示 ${soft.length} 条正文含 vault 目录名：`);
for (const s of soft) console.log("  " + s);

// ---- 输出 TS ----
const out = `// 提示词档案馆数据 —— 由 Obsidian 知识库 3_Output/提示词看板/prompts.js 生成
// 生成时已剥离：sourcePath（vault/本机路径）、分类 accent 色（站点规范统一墨灰编号）。
// 请勿手改本文件；更新数据请重新生成。

export interface AtlasCategory {
  id: string;
  code: string;
  name: string;
  en: string;
  desc: string;
  tags: string[];
}

export interface AtlasPrompt {
  id: string;
  cat: string;
  title: string;
  tags: string[];
  summary: string;
  prompt: string;
  tip: string;
  source: string;
  level: string;
}

export const ATLAS_CATEGORIES: AtlasCategory[] = ${JSON.stringify(cats, null, 2)};

export const ATLAS_PROMPTS: AtlasPrompt[] = ${JSON.stringify(items, null, 2)};

export const ATLAS_LEVELS = ["入门", "进阶", "高级"] as const;

export function atlasCategory(id: string): AtlasCategory | undefined {
  return ATLAS_CATEGORIES.find((c) => c.id === id);
}

export function atlasPrompt(id: string): AtlasPrompt | undefined {
  return ATLAS_PROMPTS.find((p) => p.id === id);
}

export function atlasCountByCat(id: string): number {
  return ATLAS_PROMPTS.filter((p) => p.cat === id).length;
}
`;

fs.mkdirSync("C:/Fristflow_ai/frontend/lib/prompt-atlas", { recursive: true });
fs.writeFileSync("C:/Fristflow_ai/frontend/lib/prompt-atlas/data.ts", out, "utf-8");
console.log(
  `OK categories=${cats.length} prompts=${items.length} bytes=${out.length}`,
);
