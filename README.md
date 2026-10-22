# Fristflow 个人门户站

面向公众的个人门户：简历 / 工作项目 / 学习记录 / 生活记录四大板块，配后台内容管理系统。
内容在私有 Obsidian 主库（`C:\Obsidian_知识库`）撰写，经后台上传导入后按状态机放行公开。

## 站点结构

| 路由 | 板块 | 说明 | 默认公开 |
|---|---|---|---|
| `/` | 首页（定位 + 精选 + 近况） | 数据库聚合 | 公开 |
| `/resume` | 个人简历 | 分类 `resume` | 公开 |
| `/work` | 工作与项目经历 | 分类 `work` | **默认私有，逐篇放行** |
| `/notes` | 学习记录 | 分类 `notes` | 公开候选 |
| `/life` | 日常生活 | 分类 `life` | 公开候选 |
| `/tags` `/about` `/search` | 标签 / 关于 / 站内搜索 | — | 公开 |
| `:8000/admin` | 后台内容管理（Django Admin） | 登录可见 | 不对公众开放 |

## 技术栈

Next.js 15（App Router）+ TypeScript ｜ Django 5.2 + Django Ninja ｜ PostgreSQL 16 ｜ Docker Compose ｜ GitHub Actions ｜ pytest + Vitest

## 快速开始

```bash
cp .env.example .env        # 填入 POSTGRES_PASSWORD / DJANGO_SECRET_KEY
docker compose up -d --build
docker compose run --rm backend python manage.py migrate
docker compose run --rm backend python manage.py createsuperuser
# 前台 http://localhost:3000  后台与 API http://localhost:8000/admin
```

## 文档

| 文档 | 内容 |
|---|---|
| [docs/需求文档.md](docs/需求文档.md) | 做什么：FR/NFR 编号、用户故事、验收标准、里程碑、风险 |
| [docs/设计文档.md](docs/设计文档.md) | 怎么做：架构、数据模型、API、发布状态机、威胁模型 |
| [docs/页面设计文档.md](docs/页面设计文档.md) | 公开前台的视觉与页面结构 |
| [AGENTS.md](AGENTS.md) | AI 协作上下文：目录、命令、代码规范、安全铁律 |

## 隐私边界（先读这个）

- 工作类内容默认私有，采用**白名单逐篇放行**，不用黑名单。
- 发布走服务端状态机：导入即草稿 → 敏感扫描 → 人工复核 → 发布，命中敏感规则即阻止发布。
- 公开接口只返回 `status=published` 且通过扫描与复核的记录；图片按文章发布状态提供。
- **一旦公开即不可撤回**（缓存、收录、转发），防线重点在发布前，不在事后删除。

## 当前进度

v3 全栈主链路可用（前台四板块 + 后台增删改发布 + Markdown 导入 + 敏感扫描 + 审计）。
生产部署待补齐：服务器/域名/生产库与真实密钥、备份恢复演练、`NEXT_PUBLIC_SITE_URL` 注入。
