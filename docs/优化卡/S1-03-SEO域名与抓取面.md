---
id: S1-03
stage: S1
title: "robots/sitemap/rss 域名与死链修复"
status: 完成
estimate: "0.5 人日"
depends: [S1-00]
files:
  - frontend/lib/site-url.ts
  - frontend/app/robots.txt/route.ts
  - frontend/app/sitemap.xml/route.ts
  - frontend/app/rss.xml/route.ts
  - docker-compose.yml
  - .env.example
  - README.md
---

# S1-03 · robots/sitemap/rss 域名与死链修复

## 0. 一句话

抓取面只输出真实可达的公开 URL，域名来自环境变量，不再出现 `example.com`、`/search` 和不存在的 `/resume/<slug>`。

## 1. 问题与证据

- `frontend/app/robots.txt/route.ts:3` 硬编码 `Sitemap: https://example.com/sitemap.xml`。
- `frontend/app/sitemap.xml/route.ts:7` 与 `frontend/app/rss.xml/route.ts:14` 用 `NEXT_PUBLIC_SITE_URL ?? "https://example.com"`；`.env.example:32` 留空，`docker-compose.yml:74` 默认 `https://example.com`，所以未配置时会稳定输出占位域名。
- `frontend/app/sitemap.xml/route.ts:10-24` 把 `/search` 放进静态路由；搜索结果页不应进 sitemap。
- `frontend/app/sitemap.xml/route.ts:34-38` 与 `frontend/app/rss.xml/route.ts:17-27` 只取第一页 50 条（后端 `page_size` 上限 50，见 `backend/content/api.py:95-104`），文章多时会漏。
- 同两处把 `resume` 分类文章拼成 `/{category}/{slug}`，但前台没有 `/resume/[slug]` 路由（只有 `/resume` 页面），这些 URL 会 404；`portfolio` 也没有前台详情路由。
- 静态路由的 `lastmod` 用 `new Date().toISOString()`（`sitemap.xml/route.ts:25-27`），每次请求都变成“刚刚更新”，对搜索引擎是噪声。
- `README.md:3-16` 仍写“生活”板块与 `/life` 路由，和实际站点不一致。

## 2. 目标 / 非目标

**目标**
- 新增一个共用的站点 URL 规范化函数：优先 `NEXT_PUBLIC_SITE_URL`，本地回退 `http://localhost:3000`，去掉结尾斜杠。
- `robots.txt` 的 `Sitemap:` 使用同一个函数，不再硬编码。
- `sitemap.xml`：
  - 移除 `/search`；
  - 文章按分页取全量，不只 50 条；
  - 只输出有详情路由的分类（`notes`、`work`、`project`、`ai`、`english`）；
  - 静态路由不写假的 `lastmod`，文章保留 `updated_at`；
  - 分类与 slug 做 URL 编码。
- `rss.xml`：
  - 使用同一域名；
  - 只输出有详情路由的分类；
  - `pubDate` 用 RFC 822 格式（`toUTCString()`），不是 ISO 字符串；
  - 空 feed 仍返回合法 RSS。
- 配置层不再出现 `example.com` 兜底；`.env.example` 写清本地默认与生产必填。
- `README.md` 的板块/路由表改成当前实际结构（6 个分类，无 `/life`）。

**非目标**
- 不做完整 SEO（OG、JSON-LD、canonical）——那是 S1-04。
- 不加 tag 详情页到 sitemap；S4 再评估。
- 不改 Django 的 `SITE_URL`（后台小房子按钮），那是另一个变量。
- 不引入 sitemap 库或 RSS 库。

## 3. 执行步骤

1. **抽共用 URL 函数**
   - 新建 `frontend/lib/site-url.ts`，只做一件事：读取 `NEXT_PUBLIC_SITE_URL`，去空白与结尾 `/`；为空时回退 `http://localhost:3000`。
   - 三个 route 都改用它，禁止再各自写 `?? "https://example.com"`。

2. **修 robots**
   - `Sitemap:` 行用 `${siteUrl()}/sitemap.xml`。
   - 保留 `Disallow: /me`、`Disallow: /ledger`；不要 Disallow `/search`（S1-04 会给搜索页 `noindex`，让爬虫看到 noindex 比直接屏蔽更干净）。
   - 保持 `Content-Type: text/plain; charset=utf-8`。

3. **修 sitemap**
   - 静态路由删除 `/search`；保留 `/`、`/resume`、`/work`、`/project`、`/notes`、`/ai`、`/english`、`/project/features`、`/prompt-atlas`、`/prompt-atlas/library`、`/tags`、`/about`。
   - 静态路由不写 `lastmod`；如果一定需要，用构建日期常量，不要每次请求取当前时间。
   - Prompt Atlas 详情仍按现有 96 条输出；这些是静态可达页面。
   - 文章：用 allowlist `notes/work/project/ai/english`；以 `page=1&page_size=50` 开始循环，直到取满 `total` 或返回空页；对 `category` 与 `slug` 做 `encodeURIComponent`。
   - 去重：同一 slug 只输出一次（防止分页边界重复）。
   - DB 不可达时仍输出静态路由；不要因为一次失败输出半截 XML。

4. **修 RSS**
   - 文章 allowlist 同 sitemap。
   - `link` 与 `guid` 用编码后的 URL。
   - `pubDate` 用 `new Date(...).toUTCString()`；缺失 `published_at` 时用 `updated_at`。
   - `channel.link` 用站点根 URL；`description` 保持简短中文。
   - 转义 `title`/`description` 的 XML 特殊字符（现有 `escapeXml` 保留）。

5. **修配置与文档**
   - `docker-compose.yml` 前端环境：`NEXT_PUBLIC_SITE_URL: ${NEXT_PUBLIC_SITE_URL:-http://localhost:3000}`，去掉 `https://example.com`。
   - `.env.example`：`NEXT_PUBLIC_SITE_URL=http://localhost:3000`，注释写明“生产改为实际 https 域名，不带结尾斜杠”。
   - `README.md`：把顶部“四板块/生活”改成当前六分类；路由表删除 `/life`，补 `/project`、`/ai`、`/english`、`/prompt-atlas`、`/me` 的公开/私有标记。
   - 若生产环境仍缺变量，在部署检查清单（S6）里列为阻塞；本卡不引入运行时崩溃。

## 4. 验收清单

- [ ] `frontend/app` 下不再出现 `example.com`（`grep -R "example.com" frontend/app` 为 0）
- [ ] `robots.txt` 的 `Sitemap:` 与当前站点域名一致
- [ ] `sitemap.xml` 不含 `/search`
- [ ] `sitemap.xml` 不含 `/resume/<slug>` 或 `/portfolio/<slug>` 这类无路由 URL
- [ ] `sitemap.xml` 文章数等于公开文章总数（超过 50 条时也不漏）
- [ ] 静态路由没有“每次请求都变”的 `lastmod`
- [ ] `rss.xml` 是合法 XML，`pubDate` 为 RFC 822
- [ ] `/sitemap.xml`、`/rss.xml`、`/robots.txt` 在 DB 不可达时仍返回合法内容
- [ ] `docker-compose.yml` 与 `.env.example` 不再用 `example.com` 兜底
- [ ] `README.md` 不再出现 `/life` 或“生活”板块
- [ ] `cd frontend && npm run lint && npm run typecheck && npm run build` 通过

## 5. 验证命令

```bash
curl.exe -s http://localhost:3000/robots.txt
curl.exe -s http://localhost:3000/sitemap.xml
curl.exe -s http://localhost:3000/rss.xml
```

检查 sitemap 的每个 `<loc>` 是否 200：先保存到 `data/optimization/S1-03/sitemap.xml`，再逐个 HEAD；至少抽查首页、简历、一个分类页、一篇文章、Prompt Atlas 详情。

```bash
grep -R "example.com" frontend/app
grep -R "NEXT_PUBLIC_SITE_URL" frontend/app frontend/lib docker-compose.yml .env.example
```

RSS 可用任意 XML 校验器；至少确认浏览器打开不报 XML 解析错误。

## 6. 风险与回滚

- **生产域名未填**：本地回退 localhost 可以接受；生产必须设置 `NEXT_PUBLIC_SITE_URL`，否则 sitemap 会输出 localhost。上线检查清单必须包含这一项。
- **文章很多时循环变慢**：个人站规模可控；若超过数百篇，S4 改为后端提供 sitemap 数据端点或分页 sitemap。
- **分类新增**：allowlist 必须与 `frontend/app/*/[slug]` 路由同步；在代码注释里写清“新增详情路由时同步这里”。
- **缓存**：三个 route 都是 `force-dynamic`，改动后无需重启构建；若加缓存，撤稿后要能失效。
- **回滚**：单文件回退三个 route + 新函数 + 配置；不涉及数据库。

## 7. 完成记录

- 状态：完成
- 日期：2026-10-31
- 提交：未提交（本轮未要求 commit）
- 实际改动文件：`frontend/lib/site-url.ts`、`frontend/app/robots.txt/route.ts`、`frontend/app/sitemap.xml/route.ts`、`frontend/app/rss.xml/route.ts`、`docker-compose.yml`、`.env.example`、`README.md`
- 验证结果：
  - robots：`Sitemap: http://localhost:3000/sitemap.xml`；仍 `Disallow: /me`、`/ledger`
  - sitemap URL 数 / 全部 200：147 / 147；不含 `/search`、不含 `/resume/<slug>`
  - rss XML 校验：39 个 `<item>`，39 个链接全部 HEAD 200
  - `example.com` 残留：sitemap、rss、robots 均为 0
- 截图/证据路径：S1-10 验收记录中的 sitemap/RSS HEAD 检查结果
- 遗留问题：`NEXT_PUBLIC_SITE_URL` 未设置时回退 localhost 并打印构建警告；生产必须注入真实域名
