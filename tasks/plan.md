# 实现计划：拓展功能三模块（2026-10-24）

> 规格来源：docs/拓展功能设计方案.md（用户已批准按默认选项执行）。
> 开放问题全部按方案默认值处理：Q1 算法打分 / Q2 进 SiteNav / Q3 静态 SVG / Q4 自然日 streak / Q5 双链二期。

## 实现顺序（模块间无依赖，按风险从低到高串行做，每步质量门可独立验证）

1. **后端 B（最小）**：`/public/pages/now` + SiteSettingAdmin 写 AuditLog + pytest。
2. **后端 A**：`/public/articles/{slug}` 响应内嵌 `related`（共享标签主分 + 同分类 +1，并列取新者，仅 published，≤3 条）+ pytest（含草稿不泄露）。
3. **前端 A**：详情页桌面 TOC（复用 extractHeadings，≥1024px sticky 右栏）+ 相关文章区块（复用 ArticleRow，空则不渲染）。
4. **前端 B**：/now 页（Prose 渲染 + 独立 metadata + 404 降级）+ SiteNav「现在」入口。
5. **前端 C**：/english 学习看板四小节（streak 纯函数 + 词汇 SVG 折线 + 口语列表 + 教材进度条），失败整块降级。
6. **质量门**：pytest / ruff / eslint / tsc / vitest / next build / DESIGN.md lint。
7. **容器验收**：rebuild backend+frontend，浏览器截图验证 /now、/english 看板、详情页 TOC 与相关文章。

## 任务拆分

- [ ] Task 1: /public/pages/now + SiteSetting 审计（后端）
  - Acceptance: 端点返回 {content, updated_at}；键缺失 404；每次 Admin 保存产生 AuditLog
  - Verify: pytest content/tests/
  - Files: backend/content/api.py, backend/content/admin.py, 新测试文件
- [ ] Task 2: related 内嵌详情响应（后端）
  - Acceptance: 共享标签优先排序；草稿/归档/软删除不出现；≤3 条
  - Verify: pytest
  - Files: backend/content/api.py（或 services.py）, 新测试
- [ ] Task 3: 详情页 TOC + 相关文章（前端）
  - Acceptance: ≥1024px 出现 sticky TOC，窄屏无；related 空不渲染；样式走既有令牌
  - Verify: npm run typecheck / build；浏览器截图
  - Files: 详情共享组件、styles、6 个路由如需传参
- [ ] Task 4: /now 页 + 导航（前端）
  - Acceptance: 有独立 metadata；未配置 404 且导航不显示入口
  - Verify: npm run build；浏览器截图
  - Files: app/now/page.tsx, SiteNav.tsx
- [ ] Task 5: 英语看板（前端）
  - Acceptance: streak 纯函数有 vitest；接口失败整块不渲染；SVG ≥2 点才画
  - Verify: npm run test / build
  - Files: app/english/page.tsx, lib/english-stats.ts, 新测试
- [ ] Task 6: 质量门 + 容器验收
  - Acceptance: 全部门禁绿；三功能浏览器截图正常
  - Verify: 全量命令 + docker compose up -d --build
  - Files: —

## 风险与对策
- 详情页栅格改动可能影响既有布局 → TOC 用包裹层 grid，仅 ≥1024px 生效，跑 build + 截图确认。
- related 查询 DISTINCT/N+1 → 单条 queryset annotate 完成，详见实现。
- SiteSetting updated_at 字段若不存在 → 以模型实际字段为准，必要时用 auto_now 字段（若已有则直接用）。
