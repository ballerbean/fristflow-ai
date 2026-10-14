---
type: design
created: 2026-10-14
status: draft
priority: P1
tags: [my-site, UI改版, 设计文档, Claude-Code派工]
related: ["[[样式规范]]", "[[设计文档]]"]
---

# UI 改版设计（供 Claude Code 执行）

> 目标：在**不新增依赖、不改语义结构、不改隐私防线**的前提下，把现有骨架的视觉品质从「能看」提升到「编辑感/杂志感」水准。
> 派工方式：本文档每个任务独立成块，Claude Code 一次领一个任务，完成后跑验收命令再领下一个。
> 本文档不改 `docs/样式规范.md` 的既有结论，只做**增量视觉改版**；若改动后与规范冲突，以规范为准并同步修订规范。

## 0. 执行总则（Claude Code 必读）

- 项目根目录：`C:\Fristflow_ai`，Astro + TypeScript strict，纯 CSS + CSS 变量，**不引 Tailwind/组件库/外部字体 CDN**。
- 所有颜色/间距/字号/圆角**只能引用 `src/styles/global.css :root` 的令牌**，组件内禁止裸色值。
- 改色值 = 改令牌 + 重算 WCAG AA 对比度 + 更新 `docs/样式规范.md` §2.1 表格。
- 只动 `<style>` 块与全局 CSS，**不改 HTML 语义结构、组件 Props、隐私过滤逻辑**。
- 每个任务独立提交：`<类型>: <描述>`，类型用 功能/修复/文档。
- 提交前必跑：`npm run check`；涉及布局的任务额外跑 `npm run build`。
- Node v22（本机 v26 也可），Python 无关。

## 1. 现状盘点（已核实）

### 1.1 已有的令牌体系（够用，不需要大改）

`src/styles/global.css :root` 已定义：颜色 9 项（含亮暗两套）、间距 7 档（4px 基准）、字号 6 档、行高 2 档、圆角 3 档、卡片体系令牌、masonry 断点、标签云字号、系统字体栈（含中文回退）、`color-scheme`。

**结论：令牌体系已完备，本次改版核心是「用好现有令牌 + 补少量视觉层次令牌」，不是重做令牌。**

### 1.2 组件/页面清单

| 类型 | 文件 | 当前视觉问题 |
|---|---|---|
| 全局 | `src/styles/global.css` | 基础排版干净，但缺「编辑感」细节：无首字下沉、引用块无作者署名样式、分隔线无装饰变化 |
| 卡片 | `src/components/ContentCard.astro` | 占位缩略图是「纯色+斜纹」，无信息量、显得生硬；卡片 hover 反馈弱（仅阴影/位移，无标题变色） |
| 导航 | `src/components/SiteNav.astro` | 纯文字列表，当前页指示只有 `aria-current`，**视觉上无下划线/色块**，用户看不出在哪 |
| Tab | `src/components/TabSection.astro` | tab 按钮样式平坦，选中态与未选中区分弱 |
| 页脚 | `src/components/SiteFooter.astro` | 功能完整但视觉平淡，无层次 |
| 首页 | `src/pages/index.astro` | masthead 是「一句话+链接列表」，**无视觉锚点**，与卡片流之间过渡生硬 |
| 详情页 | `src/pages/notes/[...slug].astro` 等 | 正文排版基础可用，但缺「编辑感」细节（首字下沉/引文样式/分隔符） |
| 列表页 | `src/pages/notes/index.astro` 等 | minimal 卡片单列，密度合理，但标题层级感不足 |
| 搜索页 | `src/pages/search.astro` | 依赖 Pagefind 默认 UI，样式未定制，与全站风格脱节 |

### 1.3 参考基准

- 风格方向：**Swiss Modernism / 极简编辑风**（大标题、强网格、单一强调色、充足留白、克制的 hover 过渡 200ms 左右）。
- 本站既有约束（纯 CSS 变量、系统字体、无外部 CDN）与该风格天然兼容——Swiss 风本就靠网格与排版而非花哨字体。

## 2. 开源参考项目清单

> 结论先行：**不整体套用任何主题**（`docs/设计文档.md` 4.2 已明确不直接套 astro-paper）。
> 以下是**排版思想/局部实现**的参考来源，每个项目标注「借鉴什么」。

| 项目 | 技术栈 | 借鉴点 | 对应本站位置 |
|---|---|---|---|
| [astro-paper](https://github.com/satnaing/astro-paper) | Astro + Tailwind | 文章页排版节奏：日期/标题/正文的字号层级、`<hr>` 分隔符用法、页脚简洁版权行 | 详情页排版、页脚 |
| [Bear Blog](https://github.com/HermanMartinus/bearblog) | Ruby + 纯 CSS（无框架） | 「无图也可读」的纯文字排版：正文宽度 36rem、行高 1.7、标题字重对比、引用块极简样式 | 详情页正文排版、minimal 卡片密度 |
| [Hugo PaperMod](https://github.com/adityatelange/hugo-PaperMod) | Hugo + 纯 CSS | 卡片 hover 时标题变色（而非整卡变色）、日期与摘要的字色分层 | 卡片 hover、摘要字色 |
| [Pico CSS](https://github.com/picocss/pico) | 纯 CSS 无类框架 | 语义化 HTML 下自动好看的基础样式、表单/按钮/表格的细节处理 | 搜索页表单、Tab 按钮基础态 |
| [simple.css](https://github.com/kevquirk/simple.css) | 纯 CSS 无类框架 | 暗色主题的层次处理（比背景略亮的 surface 作卡面）、对比度取舍 | 暗色卡片阴影/表面色微调 |
| [responsabilité](https://github.com/astronaut808/responsabilit%C3%A9) | Hugo + 纯 CSS | 窄屏排版降级：小屏标题字号逐级缩小、边距收紧但不局促 | 响应式断点复核 |
| [lantern](https://github.com/William-Velazquez/lantern) | Jekyll + 纯 CSS | 代码块/引用块/图片说明的排版细节 | 详情页正文扩展元素样式 |

**使用方式：** Claude Code 领任务时，若某任务对应上表某参考项目，就去看该项目对应文件的**实现思路**（不是复制代码），再结合本站令牌体系自写实现。

## 3. 风格定位

**Swiss Modernism / 极简编辑风**，具体到本站的落地原则：

1. **排版优先于装饰**：视觉层次靠字号/字重/留白/对齐，不靠阴影/渐变/图标。
2. **单一强调色**：现有 `--color-accent`（亮 #1a5fb4 / 暗 #6ea8fe）已够用，不新增第二强调色。
3. **克制过渡**：hover/focus 过渡统一 200ms ease；`prefers-reduced-motion` 已有处理，沿用。
4. **网格纪律**：masonry 断点（1→2→3→4 列）已有，不改；正文流式布局（`max-width 48rem`）不改。
5. **暗色主题**：沿用「surface 作卡面 + 深阴影」层次方案，微调数值但不推翻。

## 4. 任务清单（按优先级排序，Claude Code 逐个领取）

> 每个任务格式：目标 → 改哪些文件 → 具体改法 → 验收标准。
> 建议派发顺序：U1 → U2 → U3 → U4 → U5 → U6 → U7 → U8。

---

### U1 导航当前页指示器

**目标：** 用户一眼看出当前在哪个板块。

**改文件：** `src/components/SiteNav.astro`（仅 `<style>` 块）

**改法：**
1. 给 `a[aria-current='page']` 加视觉标识：底部 2px 实线，颜色 `var(--color-accent)`。
2. 非当前页链接 hover 时：底部 2px 实线但透明色（`transparent`）→ 保持布局稳定不跳动。
   实现方式：所有 nav 链接默认 `border-bottom: 2px solid transparent`，`aria-current` 才显示 accent 色。
3. 过渡 200ms，`prefers-reduced-motion` 已在全局处理。

**验收：**
- 手动访问 `/`、`/notes`、`/work`、`/life`，当前板块链接底部有蓝色下划线。
- hover 其他链接时下划线位置出现（透明→accent 过渡），布局不跳。
- `npm run check` 通过。

---

### U2 卡片 hover 反馈

**目标：** 鼠标悬停卡片时给出明确反馈，且不破坏「整卡可点」语义。

**改文件：** `src/components/ContentCard.astro`（仅 `<style>` 增补）

**改法：**
1. `:hover` 时卡面 `box-shadow` 由 `var(--card-shadow)` 过渡到更明显的值（亮色下 0 2px 8px rgba(0,0,0,0.08)，暗色下已有深阴影可保持）。
   ⚠️ 亮色 hover 阴影是**唯一允许**新增的 rgba 裸值场景（因它不是颜色令牌用途，是阴影令牌用途），须定义为 `:root` 令牌 `--card-shadow-hover` 并在暗色同步覆盖，不能直接写在组件里。
2. `.content-card__title a` hover 时 `color: var(--color-accent)`（参考 PaperMod：标题变色而非整卡变色）。
3. 过渡统一 `200ms ease`，作用于 `box-shadow` 和 `color`。

**验收：**
- hover 卡片：阴影变深 + 标题变蓝，移开后恢复。
- 键盘 focus 卡片内链接时同样出现标题变色（用 `:focus-within` 或对 `.content-card__link:focus-visible` 加样式）。
- `npm run check` 通过。

---

### U3 占位缩略图优化

**目标：** 把「斜纹色块」改成有信息量的视觉锚点，且**不引外部图片服务**。

**改文件：** `src/components/ContentCard.astro`（仅 `<style>` 块）

**改法：** 无图时缩略图区改为「分类首字大字排版」：取条目第一个 tag 的首字符（或标题首字符），以 `--text-3xl`、`--color-accent` 20% 透明度（用 `color-mix(in srgb, var(--color-accent) 20%, transparent)`，纯 CSS 原生支持，非新依赖）居中显示在缩略图区。
- 字符来源：`ContentCard.astro` 姑且用**标题首字符**（含中文支持，`[...title][0]` 展开取第一个 Unicode 码点），该值已在 frontmatter 有了（`entry.data.title`），**无需改 Props 或数据流**。
- 胡乱备选（若觉得字排版不搭，备选方案是保留斜纹但降低对比：把 `--color-border` 斜纹换成 `--color-surface` 与 `--color-bg` 的极淡渐变）。
- `aria-hidden="true"` 已有，纯装饰。

**验收：**
- 首页瀑布流与列表页卡片缩略图区显示标题首字（如「学」「工」），淡蓝大字居中。
- 暗色下同样可读（20% accent 在暗 surface 上对比度需 ≥3:1，若不足提高到 30%）。
- `npm run check` + `npm run build` 通过。

---

### U4 首页 masthead 视觉锚点

**定位：** 给首页头部一个「编辑感」开场，而非纯文字堆叠。

**改文件：** `src/pages/index.astro`（仅 `<style>` 块）

**边界说明**：本任务只改样式不改内容。

**改法：**
1. `.home-lede`（当前 h1）字号提升至 `--text-2xl`（或新增 `--text-4xl 2.5rem` 令牌）→ 大标题锚点。
2. `.home-sections` 链接列表改为**横向分隔线式**：链接间用 `border-right: 1px solid --color-border` 分隔（`li + li::before` 或 flex gap + pseudo），替代纯空白分隔。
3. masthead 底部加 `border-bottom: 1px solid --color-border`，与下方「精选」区形成分隔。
4. 留白：masthead 上下 padding 用 `--space-xl`（2.5rem），形成呼吸感。

**验收：**
- 首页顶部：大字 lede + 分隔线式板块入口 + 底部分隔线。
- 窄屏 360px：lede 不溢出，板块入口自动折行，分隔线折行时首尾不悬挂（用 `li:last-child::before` 或 flex wrap 处理）。
- `npm run check` + `npm run build` 通过。

---

### U5 Tab 选中态强化

**目标：** Tab 选中/未选中一眼可辨。

**改文件：`src/components/TabSection.astro`（仅 `<style>` 增补）**

**改法：**
1. `.tab-section__tab` 默认：无底边框、字色 `--color-text-muted`。
2. `[aria-selected='true']`：字色 `--color-text`、底部 2px `--color-accent` 实线、字重 500。
3. hover 未选中 tab：字色过渡到 `--color-text`，下划线位置显示 transparent→accent 30% 的浅色线（`color-mix`）。
4. 所有 tab 共同 `border-bottom: 2px solid transparent` 占位，保持高度不跳。

**验收：**
- 选中 tab：深色字 + 蓝色下划线；未选中：灰字无边。
- 键盘方向键切换时视觉同步。
- `npm run check`/`npm run check` 通过。

---

### U5b 详情页「编辑感」排版

**目标：** 文章详情页正文有「读文章」而非「看骨架」的体验。

**改文件：** `src/styles/global.css` 的正文排版区（`.prose` 或对应正文容器类——**领任务时先 grep 确认实际类名**）

**改法：**
1. 引用块 `blockquote`：左边框 3px `--color-accent` + 背景色 `--color-surface` + 左内边距 `--space-md` + 斜体可选。
2. 分隔符 `hr`：细线 + 上下大留白（`--space-xl`）+ 宽度 100%，或宽度 30% 居中（选一，保持全站统一）100%。
3. 首字下沉（**可选**，若做则只对文章正文第一个段落生效）：`p:first-of-type::first-letter` 大字排版，用现有字号令牌放大至 3em，float 左，中文首字下沉在部分系统字体下表现不稳定，**若实现困难则跳过，不阻塞任务**。
4. 代码块已有样式不动，行内 code 背景补 `--color-surface` 背景+`--radius-sm` 圆角（若无）。

**验收：**
- 含 blockquote/hr 的测试文章（合成数据）渲染正确，亮暗主题都对。
- 首字下沉若实现不稳定则不交付，不算失败。
- `npm run check` + `npm run build` 通过。

---

### U6 搜索页样式适配

**目标：** Pagefind 默认 UI 与全站风格统一。

**改文件：** `src/pages/search.astro`（仅 `<style>` 增补）

**改法：** 用 CSS 变量覆盖 Pagefind 默认 UI 的 CSS 自定义属性（Pagefind 支持 `--pagefind-ui-*` 参数）：
```css
.pagefind-ui {
	--pagefind-ui-scale: 0.9;
	--pagefind-ui-primary: var(--color-accent);
```
（此处 Pagefind 变量名以[官方文档](https://pagefind.app/docs/ui/)为准，实现时查文档取变量名，不要凭记忆猜）
实现时用实际变量名，以上仅为示意。

**验收：** 搜索输入框/结果列表/高亮色与全站令牌一致，亮暗主题均正常。
`npm run search:build`（若无此脚本则 build 后 `pagefind` 已集成进 build 流程，直接 `npm run build` 即可）。

---

### U7 页脚层次

**目标：** 页脚从「纯文字行」变成有层次的收尾。

**改文件：** `src/components/SiteFooter.astro`（仅 `<style>` 墠补）

**改法：**
参数说明：本任务小，不单独派发也可并入 U1 批次。
1. 顶部 `border-top: 1px solid --color-border` + 上 padding `--space-lg`。
若有 border 已存在则跳过此条，领任务时先看现状。
2. 版权行与链接行分两行：上行版权（字色 muted）、下行链接，行间距 `--space-sm`。
3. 需要时给链接加 hover 下划线（若全局 a 样式已有下划线则跳过）。

**验证：** `npm run check` 通过。

---

### U8 暗色主题层次微调

**目标：** 暗色下卡片/表面层次更分明。

**改文件：** `src/styles/global.css` 深色主题块

**改法：**
1. `--color-surface` 从 `#1c1f24` 调至 `#1e2126`（比背景亮一点，层次更明显）。
2. `--card-shadow` 深色值从 `0 令牌 2px rgba(0,0,0,0.4)` 改为 `0 2px 4px rgba(0,0,0,0.5)`（更清晰但不突兀）。
3. 任何颜色改动后：重算 WCAG AA 对比度表并更新 `docs/样式规范.md` §2.1 表格（此任务必做，不是可选）对比度计算用同一脚本/方法，方法不限，用 Python `math` 库即可算出，不需要装额外依赖。

**验收：**
- 暗色下卡片与背景层次比改前更分明，但对比度全部达标。
- `npm run check` 通过；对比度表已更新。

---

## 5. 任务依赖与派发建议

| 顺序 | 任务 | 依赖 | 建议说明 |
|---|---|---|样式令牌变更须与 docs/样式规范.md 同步，U8 改色后须回写规范文档，U3 用 `color-mix` 时确认浏览器基线（Astro 构建无兼容性问题，运行时浏览器支持 `color-mix` 的基线是 2023 年起的 Chromium/Firefox/Safari） |
| 1 | U1 | 无 | |
| 2 | U2 | 无 | U1/U2 可并行 |
| 3 | U3 | 无 | |
| 4 | U5b | 无 | 可与 U3 并行 |
| 5 | U4 | 无 | |
| 6 | U5/U6/U7/U8 | 无 | U6 需查 Pagefind 变量名，实现前先读官方文档 |
| | | | |

派发建议：**U1+U2 一批（导航+卡片 hover），U3+U5b 一批（缩略图+详情页排版），U4+U7 一批（masthead+页脚），U5/U6/U8 一批收尾**。每批完成后整体跑一次 `npm run check && npm run build`。

## 派工单格式（沿用 docs/任务拆解.md 模板）

```
## 目标
<一句话>

## 背景
- 项目：C:\Fristflow_ai（my-site）——本文档（UI 改版）
- 本文档不改语义结构，只改视觉样式

## 交付物
<改哪些文件>

## 约束
- 纯 CSS 变量，组件内禁止裸色值（阴影令牌除外，定义到 :root）
- 不新增依赖
- 改色值须重算对比度并更新 docs/样式规范.md §2.1
- 提交格式：<类型>: <描述>

## 验收命令
npm run check
npm run build
```

## 6. 明确不做的事

- 不整体套用 astro-paper/PaperMod/Bear Blog 主题
- 不引 Tailwind/组件库/外部字体 CDN/图片占位服务
- 不改 HTML 语义结构（仅调 `<style>` 块）
- 不改隐私过滤（getPublicEntries / publish 铁律不动）
- 不新增第二强调色、不推翻现有令牌体系
- 中文注释，提交格式 `<类型>: <描述>`

