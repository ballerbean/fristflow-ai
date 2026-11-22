# Fristflow 个人门户站

面向公众的个人门户：简历 / 工作项目 / 学习记录 / 项目 / AI 探索 / 英语学习六个内容栏目，
配提示词档案馆、项目功能墙、AI 作品集、英语学习看板等专题，以及后台内容管理系统。
内容在私有 Obsidian 主库（`C:\Obsidian_知识库`）撰写，经后台上传导入后按状态机放行公开。

## 站点结构

| 路由 | 板块 | 说明 | 默认公开 |
|---|---|---|---|
| `/` | 首页（定位 + 章节） | 数据库聚合 | 公开 |
| `/resume` | 个人简历 | 分类 `resume`，结构化或 Markdown 回退 | 公开 |
| `/work` | 工作项目 | 分类 `work` | **默认私有，逐篇放行** |
| `/project` | 项目 | 分类 `project` | 公开候选 |
| `/project/features` | 项目功能墙 | `kind=feature` | 公开候选 |
| `/notes` | 学习记录 | 分类 `notes` | 公开候选 |
| `/ai` | AI 探索 | 分类 `ai` 的文章与作品 | 公开候选 |
| `/english` | 英语学习 | 教材进度 + `kind=lesson` 课次笔记 + 分类 `english` 的方法文章 | 公开候选 |
| `/prompt-atlas` | 提示词档案馆 | 静态专题数据 | 公开 |
| `/tags` `/about` `/search` | 标签 / 关于 / 站内搜索 | — | 公开 |
| `/me` | 私有区 | 记账与财务概览 | 仅登录管理员 |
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
