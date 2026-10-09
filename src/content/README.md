# 站点内容集合（content collections）

本目录是站点内容模型与校验层（三层防线的 ③ 校验层，需求文档 9.3 节）。
schema 定义在 `src/content.config.ts`，字段缺失或非法时**构建直接失败**。

> ⚠️ 本目录中的示例文章一律为**合成数据**。禁止把真实工作内容写进本目录——
> 私有内容必须在同步阶段就被拦下，一旦进 git 历史即不可撤回（需求文档 9.1 节）。

## 集合与目录

| 集合 | 目录 | 站点板块 | 默认公开 |
|---|---|---|---|
| `notes` | `src/content/notes/` | 学习记录 `/notes` | ✅ |
| `work` | `src/content/work/` | 工作 / 项目 `/work` | ❌ 默认私有 |
| `life` | `src/content/life/` | 日常生活 `/life` | ✅ |
| `resume` | `src/content/resume/` | 简历 `/resume` | ✅ |

## frontmatter 字段

```yaml
---
title: "一句话标题"
date: 2026-10-09            # 发布日期，用于排序与 RSS
type: note                  # note | case | life | resume
summary: "一句话摘要，用于列表页与 SEO"
tags: ["标签1", "标签2"]      # 选填，默认 []
publish: true               # 选填，默认 true
draft: false                # 选填，默认 false
---
```

| 字段 | 必填 | 类型 | 默认值 | 说明 |
|---|---|---|---|---|
| `title` | ✅ | string | — | 标题 |
| `date` | ✅ | date（coerce） | — | 发布日期，字符串/日期均可解析 |
| `type` | ✅ | enum | — | `note` / `case` / `life` / `resume`，决定所属板块 |
| `summary` | ✅ | string | — | 列表页与 SEO 摘要 |
| `tags` | ⬜ | string[] | `[]` | 标签数组 |
| `publish` | ⬜ | boolean | `true` | 是否进入公开产物 |
| `draft` | ⬜ | boolean | `false` | 草稿标记 |

`type` 的取值由 `src/lib/content-types.ts` 的 `CONTENT_TYPES` 常量唯一定义，
schema 与页面层共用同一常量，避免两处漂移。

## 与 Obsidian 主库的字段映射

站点模型与主库 frontmatter **不同源**，同步脚本负责字段映射，**不要求主库改格式**。

| 主库（元数据规范） | 站点（本站模型） | 映射说明 |
|---|---|---|
| `type` | `type` | 取值需转换：主库类型 → `note` / `case` / `life` / `resume` |
| `created` | `date` | 主库创建时间 → 站点发布日期 |
| `status` | `publish` | 由发布清单 + 人工放行共同决定，非直接照搬 |
| `source` | — | 站点不保留；溯源信息不进入公开产物 |
| （正文标题） | `title` | 取主库标题或文件名 |
| — | `summary` | 同步脚本生成或人工填写 |
| （主库 tags） | `tags` | 按需映射 |

> `publish` 的最终取值由发布清单（`publish-manifest.yml`）的显式放行与人工终审决定，
> 不是对主库 `status` 的机械转换（设计文档 5.2 节 deny-by-default）。

## 页面层用法（T04 负责）

```ts
import { getCollection } from 'astro:content';
import { COLLECTIONS, type SiteEntry } from '../lib/content-types';

const notes = await getCollection(COLLECTIONS.notes);
const published = notes.filter((entry) => entry.data.publish && !entry.data.draft);
```

## 验收：失败路径

删除任意示例文章的 `type` 字段后执行 `npm run build`，构建必须以非零退出并报字段错误：

```bash
npm run build   # 期望：非零退出，提示 type 字段相关错误
```
