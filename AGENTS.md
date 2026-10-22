# Fristflow 个人门户站

> 一句话定位：面向公众的个人门户——简历 / 工作项目 / 学习记录 / 生活记录四大板块，配后台内容管理系统；内容从 Obsidian 知识库以 Markdown 上传导入。

## 项目性质

- 全栈动态站：Next.js 公开前台 + Django/Django Ninja 后端 + PostgreSQL 真相源 + Django Admin 后台。
- 内容在 Obsidian 主库（`C:\Obsidian_知识库`）撰写，经后台「上传导入 → 敏感扫描 → 人工复核 → 发布」链路对外放行。
- **最高风险仍是私有工作内容意外公开且不可撤回**（缓存、收录、转发后无法彻底收回）。

## 技术栈

| 层 | 选型 |
|---|---|
| 前端 | Next.js 15（App Router）+ TypeScript（strict） |
| 后端 | Django 5.2 + Django Ninja（REST）+ Django Admin |
| 数据库 | PostgreSQL 16（内容唯一真相源） |
| 部署 | Docker Compose（db + backend + frontend） |
| CI | GitHub Actions |
| 测试 | pytest（后端）+ Vitest（前端） |

Node 版本：CI 固定 22 LTS。Python：3.13（`C:/Python/Python313/python.exe`）。

## 目录结构

```
Fristflow_ai/
├── backend/       Django 后端（config / content app / 测试 / Dockerfile）
├── frontend/      Next.js 公开前台（app / components / lib / tests）
├── docs/          需求、设计、页面设计文档（v2 历史文档在 docs/_历史版本/）
├── migrations/    数据库迁移（由 Django 在 backend/content/migrations 管理）
├── data/          本地数据（不纳入 git）
└── docker-compose.yml
```

## 常用命令

```bash
docker compose up -d --build                  # 起全站（:3000 前台 / :8000 后端与后台）
docker compose run --rm backend python manage.py migrate
docker compose run --rm backend python manage.py createsuperuser
python -m pytest                               # 后端测试（backend/，需本机 PG 5434）
python -m ruff check .                         # 后端 lint（backend/）
npm run lint / typecheck / test / build        # 前端质量门（frontend/）
```

## 代码规范

- 注释与提交信息用中文；提交格式 `<类型>: <描述>`，类型取 骨架/工程基线/功能/修复/文档/测试/安全。
- TypeScript strict，不用 `any`；公共函数写清返回类型。
- Python 用 `pathlib`，不用 `os.path`；优先标准库；遵循 `backend/pyproject.toml` 的 ruff 规则。
- 依赖只增不减需说明理由；两个 `package-lock.json`（根无、frontend 有）与 `requirements*.txt` 必须锁版本入库，CI 用 `npm ci` / 固定版本 pip。

## 安全铁律（不可协商）

1. **发布走服务端状态机，前端与后台 UI 状态不算放行**：只有 `status=published` 且 `reviewed=true` 且敏感扫描通过的记录才可能对公众可见；公开接口一律经 `Article.published` 管理器过滤。
2. **deny-by-default**：导入即草稿；命中敏感规则（`backend/content/sensitive_rules.py`）阻止发布；工作/项目类内容逐篇人工放行。
3. 私有原稿留在 Obsidian 主库，**不进站点仓库**；仓库里只允许合成夹具。测试一律用合成数据，禁止把真实工作内容写进 fixture。
4. 图片按文章发布状态提供（`serve_published_media`）；未发布文章的图片不得经 `/media` 流出。上传必须做类型与大小校验，路径拼接一律 resolve 后校验在 `MEDIA_ROOT` 内。
5. 密钥只进 `.env` / 生产密钥库：`POSTGRES_PASSWORD`、`DJANGO_SECRET_KEY` 等不得写进源码、文档、日志；生产环境 `DJANGO_SECRET_KEY` 缺失即启动失败，`SESSION_COOKIE_SECURE` 与 HTTPS 前置代理头按环境启用。
6. 后台鉴权不得成为绕过第 1、2 条的通道：Django Admin 与 Ninja 管理路由一律要求登录，`axes` 限流保留；管理接口不返回未发布内容字段给匿名请求。
7. 部署前自查：`/api/v1/public/*` 逐个确认无草稿/归档/软删除泄露；`sitemap`、`rss`、`robots` 只含公开内容。

## 已知风险与待补防线

- v2 的「同步阶段拦截 + git 内 Markdown 真相源」在 v3 被「后台发布状态机」取代：私有原稿一旦误导入数据库即已离开主库，虽仍公开不了，但仓库外的副本已存在。建议保留导入审计（`AuditLog` 已在位）并定期核对。
- 尚未落地：生产服务器/域名/生产库、真实密钥、备份与恢复演练、`NEXT_PUBLIC_SITE_URL` 注入、前端 `sitemap`/`rss` 仍用 `example.com` 占位。

## 本阶段范围

前台四大板块与后台内容管理主链路已可用；搜索走后端 `/api/v1/public/search`（`icontains`），后续按需换 PG 全文检索。部署与运维待生产环境就绪后补齐。
