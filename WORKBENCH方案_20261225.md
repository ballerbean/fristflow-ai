# fristflow-ai 架构改造方案：个人门户 → 个人工作台
2026-12-25 草案，待 Bean 拍板

## 现状
- Next 15 + React 19 前端，Django 后端（content/english/resume 三 app）
- 现有路由：/about /ai（works/x-picks/sap-knowledge/interface-integration）/english /evidence /me/finance /notes /project /prompt-atlas /records/briefings /resume /search /tags
- 问题：按「栏目」散列，文档、SAP、AI 项目、简历各占一角；访客看不出主线，自己归档也无统一入口

## 目标形态：个人工作台
主页 = 简历介绍优化版（身份、主线、精选入口），其下三大类 + 一个归档层：

1. **SAP**（本职）：SAP小镇图谱、接口方法论（脱敏 FS 五段式等）、MM 知识笔记、晨报 SAP 深读归档
2. **AI 项目**：晨报系统、管理室、技能包、prompt-atlas、x-picks、Astryx 试验等作品
3. **文档归档**：大量文档统一归档——按类（SAP/AI/英语/阅读/生活）+ 标签 + 全文搜索，列表/卡片双视图
4. **主页简历**：一页纸简历 + 经历时间线 + 三大类精选卡片

## 可行性
- **不推倒重来**：现有路由基本可映射——/ai/sap-knowledge→SAP，/ai/works+prompt-atlas+x-picks→AI 项目，/notes+records+evidence→文档归档，/resume+about→主页简历。改的是导航信息架构与主页，不是重写。
- **后端**：content app 已有文章/标签/搜索；文档归档需要统一 Document 模型（标题/类/标签/正文或文件/可见性），现有 notes/records 可迁移合并，工作量中等。
- **可见性分层**（关键）：工作台既展示又归档，必须分公开/登录可见/仅自己。现有已有登录门控先例（晨报草稿）。真实项目文档只进「仅自己」层，公开层只放脱敏版——沿用现有红线。
- **设计**：继续 DESIGN.md 为准；Astryx 只用于工作台内部工具页（文档表格/筛选），正好是上次结论的落点。
- **风险**：96 个未提交改动先处理再动架构；main 未合 security-and-sap；部署仍未定，工作台形态更适合先本地/内网用，公开部署前做安全清单（DB 密码轮换等既有项）。

## 分期
- P0（1-2天）：导航改三大类+归档，主页简历优化，旧路由重定向，内容不迁移只改入口
- P1：文档归档统一模型+迁移 notes/records，搜索/标签/可见性
- P2：工作台内部页（Astryx 表格筛选、批量归档），晨报自动归档接入
- 每期独立可停，不绑部署

## 待拍板
1. 文档归档的类目划分（SAP/AI/英语/阅读/生活 是否够）
2. 可见性默认：新文档默认仅自己，手动公开（推荐）还是默认公开
3. P0 先做还是等未提交改动清理完
