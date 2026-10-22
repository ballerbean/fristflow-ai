---
type: requirement
created: 2026-10-19
status: draft
priority: P0-P2
tags: [my-site, admin, 需求文档, 主题适配, 内容管理, 上传体验, 修改已发布]
related: ["[[admin-架构设计]]", "[[admin-功能设计-内容管理]]", "[[admin-使用说明]]", "[[样式规范]]", "[[UI改版设计]]"]
---

# admin 体验增强需求文档：主题适配 · 上传便利 · 修改已发布

> 输入：站长实测反馈（2026-10-19）——「admin 没有自适应当前网站的主题；上传数据不方便；缺少修改功能」。
> 依据：`AGENTS.md` 安全铁律、`docs/admin-架构设计.md`（六态队列与防线复用边界）、`src/styles/global.css`（站点设计系统唯一真相源）。
> 本档是这三大类增强的**唯一需求依据**；实现若与本档冲突，先改本档再改代码。

---

## 1. 现状实证（先对齐事实，再谈需求）

### 1.1 主题：令牌是镜像的，但体验是割裂的

| # | 实证（2026-10-19 代码核查） | 结论 |
|---|---|---|
| E1 | `tools/admin/web/admin.css:12` 起逐条镜像了 `src/styles/global.css` §1 的颜色/间距/字号/圆角令牌 | 亮色下两站视觉基底一致 |
| E2 | admin 的 `index.html` 与全部视图**无任何主题切换入口**（grep `ThemeToggle/data-theme` 零命中）；站点有 `src/components/ThemeToggle.astro`（亮/暗手动固定 + 持久化） | 站长把站点切到深色后，admin 仍只有「跟随系统」一种形态，**感知为另一个产品** |
| E3 | admin 缺站点已有一批令牌：卡片体系（`--card-bg/--card-radius/--card-shadow/--card-shadow-hover/--card-thumb-ratio`）、`--radius-full`、`--text-3xl`、`--space-2xl`、`--color-selection` | admin 的卡片/按钮是自造视觉语言（`.admin-button`、`.login-card`、`.queue-*`、`.vault-*`），与站点卡片体系不同源 |
| E4 | admin `--layout-max: 30rem`（手机宽度列，桌面全宽带浪费）；站点 `--layout-max: 48rem` 且有 wide 变体 | 候选列表 + slug 输入框在 1440px 屏上仍挤在窄列里，14 篇候选的表格体验差 |

### 1.2 上传：能用了，但每一步都要手工补

| # | 实证 | 后果 |
|---|---|---|
| E5 | vault 导入（B2）入队时服务端按 `promote.py` 映射表自动生成 title/date/summary/tags，前端只有「勾选 + 填 slug」 | 摘要截断位置不对、tags 想增删、type 选错（如应进 `/work` 的 case），**入队前无法改**；入队后也没有修改入口（见 E7），只能作废重来 |
| E6 | 封面对话：自动取正文第一张被引用图，无选择UI | 首图是文内示意图时，封面只能将就 |
| E7 | **已发布文章没有任何修改入口**：`API_ROUTES` 只有 editorSave（上传前草稿）/preview/queue/upload/publish/retry/cancel/vault 两共 9 条，无 read-published / update-published | 发布后发现错别字/想改摘要，只能手改 `src/content/**/*.md`——admin 作为「唯一发布入口」的定位被打穿 |

### 1.3 一句话问题陈述

> admin 解决了「怎么把内容安全送进站点」，没解决「送进去之后怎么办」：主题与站点割裂（E2-E4）、入队前改不了元数据（E5-E6）、发布后改不了正文（E7）。

---

## 2. 需求总览

| 域 | 编号 | 需求 | 优先级 |
|---|---|---|---|
| 主题适配 | R1 | admin 支持亮/暗/跟随系统三态手动切换并持久化 | P0 |
| 主题适配 | R2 | admin 令牌与站点全量对齐（卡片体系等），消除镜像漂移 | P0 |
| 主题适配 | R3 | admin 布局响应式放宽（桌面双栏/宽容器），组件视觉对齐站点卡片体系 | P1 |
| 上传便利 | R4 | vault 导入支持入队前内联编辑元数据（title/summary/tags/type/封面） | P0 |
| 上传便利 | R5 | 候选列表支持搜索与目录筛选 | P1 |
| 上传便利 | R6 | 封面对话：从正文引用图中择一（含「无封面」） | P2 |
| 修改已发布 | R7 | 已发布条目列表（按 collection，含草稿/私有状态） | P0 |
| 修改已发布 | R8 | 编辑并保存已发布文章（正文 + 元数据），过防线、原子落盘、可审计 | P0 |
| 修改已发布 | R9 | 修改冲突保护：文件被外部改动过则拒绝覆盖 | P0 |
| 修改已发布 | R10 | 支持把已发布文章转为私有（publish:false，即撤回公开发布） | P1 |

---

## 3. 功能需求详述

### R1 主题三态切换（P0）

- admin 右上角增设主题切换按钮，行为与站点 `ThemeToggle.astro` **逐条一致**：无 `data-theme` → 跟随系统；手动固定亮/暗；选择持久化（同一存储键与存储策略）。
- 切换即时生效（`documentElement.dataset.theme`），不刷新页面、不丢表单状态。
- 验收：站点切深色 → admin 也切深色，两站同页面对比无色差；刷新 admin 保持选择；清除存储后回跟系统。

### R2 令牌全量对齐（P0）

- `tools/admin/web/admin.css` 的 `:root` 与站点 `:root` **逐令牌对齐**，补入：`--card-bg`、`--card-radius`、`--card-pad`、`--card-gap-inner`、`--card-title-size`、`--card-shadow`、`--card-shadow-hover`、`--card-thumb-ratio`、`--radius-full`、`--text-3xl`、`--space-2xl`、`--color-selection`、`--color-danger-bg`（站点有而 admin 缺的，以站点值为准）。
- **防漂移机制**：新增单测（node:test，读两个 CSS 文件的 `:root` 块）断言「admin 令牌集合 ⊇ 站点令牌集合，且同名同值」——今后站点改令牌，测试会逼 admin 跟着改，而不是靠注释自觉。
- 深色两处（`[data-theme='dark']` 与 `prefers-color-scheme`）与站点同步覆盖，同样进单测。

### R3 布局与组件视觉对齐（P1）

- admin 容器从固定 `--layout-max: 30rem` 改为响应式：≤30rem 视口全宽；桌面放宽至 48rem；候选列表/队列列表页可用 64rem 宽容器（列表类信息密度高）。
- 按钮、输入框、卡片、错误区改用 R2 的卡片体系令牌重绘：hover 用 `--card-shadow-hover`，focus 用 `--color-focus` 2px outline（现有 focus-visible 保留），圆角用 `--radius-*`。
- 验收：admin 与站点并排截图，按钮/卡片/表单的圆角、阴影、间距、字号目视一致；360px 无横向滚动（现有 E2E 口径不变）。

### R4 入队前内联编辑（P0）

- 「从知识库导入」页：勾选候选后，该行**展开为表单**（复用 `EditorView` 的字段体系与校验）：title（预填 H1 映射值）、summary（预填摘要节首段）、tags（预填，可增删）、type（预填 note，可改 case/life/resume）、slug（现有）、封面图（R6 落地后）。
- 表单与入队是**同一次提交**：请求体从 `{source, slug, type}` 扩为 `{source, slug, type, overrides?}`；服务端 normalize 时优先用 overrides，缺省回退自动映射。**overrides 不改变任何防线判定**（policy/scanner/convert 仍按源文件跑）。
- 不改已入队项：入队后的元数据修改走 R8 的修改通道（队列内编辑不在本需求范围，避免第二套编辑逻辑）。

### R5 候选搜索与筛选（P1）

- 候选列表顶部加搜索框（匹配 title/source 子串，纯前端过滤，不新增服务端参数）与目录筛选（`10_Skill` / `2_Wiki/概念/个人成长` 两选 + 全部）。
- 验收：14 篇候选下输入「约束」只剩 1 篇；切目录筛选列表正确收窄；无匹配时显示空态文案。

### R6 封面对话（P2）

- 入队前表单中，封面字段从「自动首图」改为下拉/单选：正文引用的图片缩略图列表 + 「无封面」选项；默认仍选中当前自动规则那张（行为兼容）。
- 图片字节仍走 `exif.strip_gps` 剥离（铁律 6 不变）；只是「选哪张」从服务端规则变为用户选择。

### R7 已发布条目列表（P0）

- 新增「内容管理」视图：列出 `src/content/<collection>/*.md`（四集合），每条显示 title/date/type/集合/slug/公开状态（`publish`/`draft` 解析结果）/封面缩略图。
- 支持按集合 Tab 切换与标题搜索（纯前端）。
- **只读列表**：列表数据来自服务端新路由 `GET /api/content`（读 front matter，**不读正文**，与 vault 候选同纪律）；前端不缓存第二份。

### R8 编辑并保存已发布文章（P0）

- 点条目 → 编辑器：标题/日期/摘要/标签/类型/slug/封面（元数据表单，同 R4 字段集）+ **正文多行编辑**（纯文本 textarea，Markdown 原样；不做富文本）。
- 保存 = 写操作，服务端管线（对齐 `publish.ts` 的既有落盘纪律）：
  1. **环回 + 令牌 + CSRF**（既有中间件链，新路由登记进 `protocol.ts`）；
  2. **`scanner.scan_text` 全文扫描，命中即拒**（E_SCAN，单篇拒绝而非连坐——修改是单篇操作）；
  3. **`convert.convert_text` 重转**（正文里的 wikilink/图片语法按既有 route_map 规则处理；未放行目标报错拒绝保存，与发布同向）；
  4. **放行判定重跑**：该篇的 source（front matter 或清单映射）过 `policy.decide`——私有目录来源且未显式放行的文章，**admin 里也改不了**（修改不是绕过通道）；
  5. **原子落盘**：临时文件 + rename 替换 `src/content/<collection>/<slug>.md`；失败清理临时文件，不留半截；
  6. **冲突保护**（R9）；
  7. **审计**：新增 `content.update` 操作类型（operation/outcome/route/count，脱敏字段集不变）。
- slug 变更 = 移动文件（旧路径删、新路径写）且**二次确认**（前端确认框；slug 变则 URL 变，旧链接失效）。
- 图片：正文引用的站内图片若需增删，按需落 `public/img/<slug>/`（EXIF 剥离不变）；不在本需求做图片上传管理器。

### R9 修改冲突保护（P0）

- 打开编辑器时服务端返回该篇当前内容的 hash（或 mtime）；保存时若磁盘内容与打开时不一致（被人手改过/另一会话改过），**拒绝覆盖**并提示「文件已被外部修改，请重新打开」——与 promote.py 的 E_CONFLICT 同取向。

### R10 转私有（P1）

- 编辑器提供「转为私有」：把 front matter `publish` 置 false 并保存（走 R8 全管线）。效果等同从公开站点撤下（未来构建不再包含），**历史部署产物与 CDN 缓存不回收**——UI 必须明示此局限（与 `admin-使用说明.md` §4 撤稿局限同一文案口径）。

---

## 4. 非功能需求与安全红线

| # | 约束 |
|---|---|
| N1 | R7/R8/R10 **不得成为绕过 deny-by-default 的通道**：修改与转私有都要重跑 policy 判定；私有内容在 admin 里既不能看正文（列表无正文字段）也不能改 |
| N2 | R8 的落盘必须原子（临时文件 + rename）；扫描命中/转换失败/冲突时**零字节写入** |
| N3 | 审计覆盖新操作（`content.read` 可不记；`content.update` 必记，字段集沿用 `AuditEvent` 白名单，新增 operation 需扩 `AUDIT_OPERATIONS` 并补单测） |
| N4 | 零新 npm 依赖（主题切换、令牌对齐、内联编辑均为存量能力重组）；TS strict 不用 any；注释与 commit 中文 |
| N5 | `npm run test:admin` / `npm run check` / `npm run build` 既有门禁不回归；新增单测覆盖：令牌对齐断言（R2）、CSRF/鉴权对 `content.update` 的强制（R8）、冲突拒绝（R9）、scanner 命中拒写（R8） |
| N6 | E2E（360px / 键盘可达 / focus 可见 / prefers-reduced-motion）口径不变，新视图新表单同样满足 |

## 5. 明确不做（非目标）

- ❌ 富文本/在线 Markdown 预览编辑器（正文用 textarea；预览复用现有 `/api/preview` 思路另论）
- ❌ 图片上传管理器（增删正文图片靠 vault 侧维护 + 既有上传通路）
- ❌ git 集成（提交/撤回继续用 `rollback.ts` 与手工 git）
- ❌ 多用户与权限分级（本地单用户令牌模型不变）
- ❌ 公网部署 admin（架构设计 §2.1「仅环回」不可协商）

## 6. 验收命令（实现完成后逐条实跑）

```bash
cd C:/Fristflow_ai
npm run test:admin      # 551+ 项不回归（含 R2 令牌对齐、R8/R9 新用例）
npm run check           # lint + format + typecheck
npm run build && ls dist | grep -i admin || echo DIST_OK
# 冒烟：dev 起服务 → 登录 → 「内容管理」列出已发布篇 → 改一处摘要保存 →
#       src/content 对应文件已更新且 git diff 仅预期行 → 外部手改该文件后再保存 → 被冲突拒绝
```

## 7. 建议任务拆解（供看板派工）

| ID | 标题 | 依赖 | 预估 |
|---|---|---|---|
| T1 | 主题三态切换 + 令牌对齐单测（R1/R2） | — | 1.5h |
| T2 | 布局响应式 + 组件视觉对齐（R3） | T1 | 2h |
| T3 | 已发布列表 + `GET /api/content`（R7） | — | 1.5h |
| T4 | `POST /api/content/update` 全管线 + 审计 + 冲突（R8/R9） | T3 | 3h |
| T5 | 编辑器视图（正文 textarea + 元数据表单 + slug 变更确认 + 转私有）（R8/R10） | T4 | 2.5h |
| T6 | vault 导入内联编辑（R4） | T5 复用表单 | 2h |
| T7 | 候选搜索筛选（R5） | — | 45m |
| T8 | 封面对话（R6） | T6 | 1.5h |
