-- my-site D1 初始化迁移（M0）
--
-- 设计依据：docs/后端重构-D1架构-v2.md §4「D1 Schema 草案」——该节是权威，
-- 本文件是它的可执行形态（字段、类型、默认值、主键逐条对齐，未作增删）。
--
-- 应用方式（详见 docs/后端重构-迁移与运维.md）：
--   本地演练：npx wrangler d1 migrations apply DB --local
--   生产应用：npx wrangler d1 migrations apply DB --remote
-- 文件名遵循 wrangler D1 迁移约定 <序号>_<名称>.sql，因此本文件既能被
-- `d1 migrations apply` 跟踪（wrangler 记 d1_migrations 表），也能用
-- `d1 execute --file migrations/0001_init.sql` 直接执行。
--
-- 与 §4 草案的三处实现性微调（理由见 docs/后端重构-迁移与运维.md「实现性微调」）：
--   1. CREATE TABLE 一律加 IF NOT EXISTS —— 重跑迁移/重复执行脚本不再报错，
--      对「本地演练过再上生产」这条必经路径是必要的。
--   2. 不建任何二级索引 —— §4 未定义索引，M0 只有个位数文章，加索引是投机。
--      等 M1 出现真实查询模式（按 collection + date 倒序）再补 0002 迁移。
--   3. 不建外键约束 —— §4 草案未声明；SQLite 外键默认关闭，声明了也不生效，
--      写而不生效比不写更容易让人误判依赖关系。

-- ------------------------------------------------------------
-- 已发布文章（M1 起的「已发布内容唯一真相源」）
-- ------------------------------------------------------------
-- id = slug（路由末段），**全局唯一**而非 (collection, slug) 复合键——这是 §4 的
-- 定稿。代价是跨集合 slug 撞车会被主键静默覆盖，因此 scripts/migrate/import_content.py
-- 在生成 SQL 前显式报错拦下撞车，不靠数据库兜底。
--
-- cover_key：R2 对象键。M0 存量迁移写入的是站点根相对路径（如 /img/<slug>/cover.png），
-- 因为 M0 图片仍在 public/；M1 图片迁 R2 后同一列改存 R2 key，列名不变。
--
-- source：vault 相对路径，policy 判定依据。NULL = 未知来源 = deny-by-default 的处理
-- 对象（远程新建的文章与 M0 存量迁移的历史文件都没有来源路径）。
CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,
  collection TEXT NOT NULL,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  type TEXT NOT NULL,
  summary TEXT NOT NULL,
  body TEXT NOT NULL,
  publish INTEGER NOT NULL DEFAULT 1,
  draft INTEGER NOT NULL DEFAULT 0,
  cover_key TEXT,
  source TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- ------------------------------------------------------------
-- 标签（多对多）：tags 页面与「相关文章」的数据源
-- ------------------------------------------------------------
-- 与 md frontmatter 的 tags 数组一一对应；迁移用「先删后插」同步，
-- 因为 INSERT OR REPLACE 删不掉已从 md 里去掉的标签，会留下死标签。
CREATE TABLE IF NOT EXISTS article_tags (
  article_id TEXT NOT NULL,
  tag TEXT NOT NULL,
  PRIMARY KEY (article_id, tag)
);

-- ------------------------------------------------------------
-- 修订历史（回滚与「改了什么」审计）
-- ------------------------------------------------------------
-- reason ∈ 'import' | 'remote-edit' | 'publish' | 'rollback'（§4 注释）。
-- 保留策略「每篇最近 20 版 + 发布点永久」由 M1 的写入路径执行，本迁移只建表。
CREATE TABLE IF NOT EXISTS revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id TEXT NOT NULL,
  body TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  reason TEXT NOT NULL
);

-- ------------------------------------------------------------
-- 审计（字段集同 V1 白名单：operation/outcome/route/errorCode/count）
-- ------------------------------------------------------------
-- operation 在 V1 基础上扩展 content.update / content.delete / vault.import；
-- 写入方是 M1 的 Workers，本迁移只建表。
CREATE TABLE IF NOT EXISTS audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  operation TEXT NOT NULL,
  outcome TEXT NOT NULL,
  route TEXT,
  error_code TEXT,
  count INTEGER
);

-- ------------------------------------------------------------
-- 六态队列（队列即行，替代 V1 的内存 Map + queue.json）
-- ------------------------------------------------------------
-- stage ∈ pending/validating/scanning/converting/ready/published/failed，
-- 取值域与 tools/admin/shared/types.ts 的 ALL_STAGES 一致（TS 为源）。
-- payload 是 JSON：正文/元数据/图片 key 清单，staging 语义由 D1 承担。
-- error 是脱敏后的 ApiError JSON，绝不承载敏感原文（§4.5 脱敏铁律）。
CREATE TABLE IF NOT EXISTS queue_items (
  id TEXT PRIMARY KEY,
  stage TEXT NOT NULL,
  percent INTEGER NOT NULL,
  payload TEXT NOT NULL,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
