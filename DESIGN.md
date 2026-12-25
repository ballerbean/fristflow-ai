# 设计规范（2026-12-25 更新）

> **Bean 2026-12-25 决定：UI 风格推倒，改用 Astryx（Meta 组件库 @astryxdesign/core 0.7.34 + theme-neutral）。**
> 新页面/新组件一律 Astryx 组件与主题 token，暗色模式由 Theme mode 切换；不再沿用下方 v3 章节制令牌。
> 下方 v3 内容仅作存量页面退场参考，新代码不得引用。安全铁律（发布状态机/敏感扫描）不受设计变更影响。

---
version: v3
name: Fristflow Chaptered Editorial · Ambient Edition
description: 章节制纸质编辑版面 —— 纯白画布、墨黑正文、中文衬线做章节标题、无衬线承担条目与正文；层级靠字阶分工与巨大留白，强调靠标题内强调词。v3 叠加可完整降级的环境互动层与在场感，并补齐状态完备性、键盘可达性与性能预算。
colors:
  primary: "#171717"
  secondary: "#6E6F71"
  secondary-strong: "#5A5B5D"
  tertiary: "#EB5939"
  accent-text: "#B23A1E"
  neutral: "#FFFFFF"
  surface: "#FFFFFF"
  surface-muted: "#F4F3EF"
  ink-block: "#0D0D0D"
  hairline: "#D5D5D2"
  greige: "#B7AB98"
  chapter-sky: "#8FB6CC"
  chapter-pink: "#C98F98"
  chapter-lilac: "#A78FB8"
  chapter-mint: "#8FB3A4"
  chapter-butter: "#BFAE72"
  ambient-ink-soft: "rgba(23,23,23,0.04)"
  skeleton-base: "#EFEDE8"
  skeleton-shimmer: "#F7F5F1"
  state-danger: "#B23A1E"
  state-success: "#3E6B4F"
typography:
  display-hero:
    fontFamily: "\"Noto Serif SC\", \"Source Han Serif SC\", \"Songti SC\", serif"
    fontSize: 5.75rem
    fontWeight: 600
    lineHeight: 1.02
    letterSpacing: "-0.035em"
  display-chapter:
    fontFamily: "\"Noto Serif SC\", \"Source Han Serif SC\", \"Songti SC\", serif"
    fontSize: 2.75rem
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  display-section:
    fontFamily: "\"Noto Serif SC\", \"Source Han Serif SC\", \"Songti SC\", serif"
    fontSize: 1.75rem
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  item-title:
    fontFamily: "\"Noto Sans SC\", \"MiSans\", \"PingFang SC\", -apple-system, \"Segoe UI\", sans-serif"
    fontSize: 1.0313rem
    fontWeight: 500
    lineHeight: 1.55
    letterSpacing: "0em"
  body-lg:
    fontFamily: "\"Noto Sans SC\", \"MiSans\", \"PingFang SC\", -apple-system, \"Segoe UI\", sans-serif"
    fontSize: 1.125rem
    fontWeight: 400
    lineHeight: 1.78
    letterSpacing: "0em"
  body-md:
    fontFamily: "\"Noto Sans SC\", \"MiSans\", \"PingFang SC\", -apple-system, \"Segoe UI\", sans-serif"
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.75
    letterSpacing: "0em"
  label-latin:
    fontFamily: "\"Bebas Neue\", \"Noto Sans SC\", sans-serif"
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: "0.14em"
  label-cjk:
    fontFamily: "\"General Sans\", \"MiSans\", \"PingFang SC\", sans-serif"
    fontSize: 0.7813rem
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "0.22em"
  meta-date:
    fontFamily: "\"Bebas Neue\", \"Noto Sans SC\", sans-serif"
    fontSize: 0.7813rem
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "0.12em"
  voice:
    fontFamily: "\"FangSong\", \"STFangsong\", \"Noto Serif SC\", serif"
    fontSize: 1.25rem
    fontWeight: 400
    lineHeight: 1.8
    letterSpacing: "0.01em"
  presence-note:
    fontFamily: "\"Noto Sans SC\", \"MiSans\", \"PingFang SC\", sans-serif"
    fontSize: 0.8125rem
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "0.02em"
rounded:
  none: 0px
  sm: 4px
  md: 20px
  lg: 24px
  pill: 999px
spacing:
  "2xs": 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 24px
  xl: 28px
  "2xl": 32px
  "3xl": 36px
  "4xl": 48px
  "5xl": 64px
  "6xl": 96px
  "7xl": 160px
  chapter-gap: 232px
components:
  site-nav:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.primary}"
    typography: "{typography.label-latin}"
    padding: "{spacing.md}"
    height: 64px
  skip-link:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.primary}"
    typography: "{typography.body-md}"
    padding: "{spacing.xs}"
    rounded: "{rounded.sm}"
  nav-link:
    textColor: "{colors.secondary}"
    typography: "{typography.label-cjk}"
    padding: "{spacing.xs}"
  nav-link-active:
    textColor: "{colors.accent-text}"
    typography: "{typography.label-cjk}"
  nav-search:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.primary}"
    rounded: "{rounded.none}"
    width: 170px
  hero-title:
    textColor: "{colors.primary}"
    typography: "{typography.display-hero}"
    width: 960px
  hero-tagline:
    textColor: "{colors.secondary}"
    typography: "{typography.label-latin}"
  hero-cta:
    textColor: "{colors.accent-text}"
    typography: "{typography.body-md}"
    padding: "{spacing.xs}"
  ambient-layer:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.ambient-ink-soft}"
  chapter-number:
    textColor: "{colors.tertiary}"
    typography: "{typography.display-chapter}"
  chapter-number-sky:
    textColor: "{colors.chapter-sky}"
    typography: "{typography.display-chapter}"
  chapter-number-pink:
    textColor: "{colors.chapter-pink}"
    typography: "{typography.display-chapter}"
  chapter-number-lilac:
    textColor: "{colors.chapter-lilac}"
    typography: "{typography.display-chapter}"
  chapter-number-mint:
    textColor: "{colors.chapter-mint}"
    typography: "{typography.display-chapter}"
  chapter-number-butter:
    textColor: "{colors.chapter-butter}"
    typography: "{typography.display-chapter}"
  chapter-label:
    textColor: "{colors.secondary}"
    typography: "{typography.label-latin}"
  chapter-title:
    textColor: "{colors.primary}"
    typography: "{typography.display-chapter}"
  chapter-desc:
    textColor: "{colors.secondary}"
    typography: "{typography.body-md}"
    height: 56px
  chapter-item:
    textColor: "{colors.primary}"
    typography: "{typography.item-title}"
    padding: "{spacing.xs}"
  chapter-item-date:
    textColor: "{colors.secondary}"
    typography: "{typography.meta-date}"
  chapter-cta:
    textColor: "{colors.accent-text}"
    typography: "{typography.body-md}"
  presence-strip:
    textColor: "{colors.secondary}"
    typography: "{typography.presence-note}"
    padding: "{spacing.2xs}"
  article-title:
    textColor: "{colors.primary}"
    typography: "{typography.item-title}"
  article-meta:
    textColor: "{colors.secondary}"
    typography: "{typography.meta-date}"
  prose-body:
    textColor: "{colors.primary}"
    typography: "{typography.body-lg}"
    width: 720px
  prose-quote:
    textColor: "{colors.secondary}"
    typography: "{typography.voice}"
    padding: "{spacing.lg}"
  emphasis-word:
    textColor: "{colors.tertiary}"
    typography: "{typography.display-chapter}"
  ink-block-panel:
    backgroundColor: "{colors.ink-block}"
    textColor: "{colors.neutral}"
    typography: "{typography.body-md}"
    padding: "{spacing.5xl}"
  artifact-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "{spacing.sm}"
  tag-pill:
    textColor: "{colors.secondary}"
    typography: "{typography.label-cjk}"
    rounded: "{rounded.pill}"
    padding: "{spacing.2xs}"
  footer-link:
    textColor: "{colors.greige}"
    typography: "{typography.body-md}"
    padding: "{spacing.xs}"
  hairline-divider:
    backgroundColor: "{colors.hairline}"
    height: 1px
  surface-muted-panel:
    backgroundColor: "{colors.surface-muted}"
    typography: "{typography.body-md}"
    padding: "{spacing.lg}"
  skeleton-block:
    backgroundColor: "{colors.skeleton-base}"
    rounded: "{rounded.sm}"
  skeleton-shimmer-band:
    backgroundColor: "{colors.skeleton-shimmer}"
    rounded: "{rounded.sm}"
  state-error-text:
    textColor: "{colors.state-danger}"
    typography: "{typography.body-md}"
  state-success-text:
    textColor: "{colors.state-success}"
    typography: "{typography.body-md}"
---

## Overview

**唯一事实源。** 本文件是本站设计的唯一规范，`AGENTS.md` 只做摘录。任何新增页面、组件、样式改动
先对齐这里，不得另起配色、字阶、间距或圆角。`npx -y -p @google/design.md designmd lint DESIGN.md`
必须 0 error。

把两个参考的**机制**合起来用，不取表面样式：

- **longarcsociety 的「章节制」**：首页是一本有章目的册子，不是一条竖直列表。每章 =
  大号编号（每章一个身份色）+ 拉丁标签 + 中文标题 + 一句话描述 + 日期条目 + 章末 CTA。
- **minhpham.design 的「双声部字阶」**：拉丁小标（宽字距）与中文大标题成对出现；
  强调靠**标题内的强调词**（`<strong>` 上色），不靠装饰或换字号。

一句话：**像一本有章目的册子，而不是一页排下来的博客。**

三条不可让渡的原则：

1. **层级靠字阶分工，不靠装饰。** display 字阶只属于 Hero 与章节标题；文章标题、条目正文
   一律回到 16.5px 无衬线。
2. **一个强调色，用在意指明确的地方。** 标题里的强调词、可交互文字、当前章节编号；
   其余一切是纸与墨。
3. **动效只做「从容」这一件事。** 装饰位移慢（600ms），控件反馈快（240ms）。
   禁止视差、滚动劫持、逐字飞入。

刻意**不照搬**：minhpham 的逐字飞入与视差层、整页暗底（本站是中文长文阅读场景）、
longarcsociety 的视频弹层与轮播、xiaozao-os 的 three.js 场景与展馆级视觉密度。

## Colors

纸墨打底 + 章节身份色 + 单一强调色。**画布纯白**，层次交给发丝线与板块浅灰，不靠底色深浅。

| 令牌 | 值 | 用途 | 白底对比度 |
|---|---|---|---|
| primary（墨） | `#171717` | 所有正文与标题 | 17.93:1（AAA） |
| neutral / surface（白） | `#FFFFFF` | 画布与卡片，同白，靠 1px 发丝线区分 | — |
| surface-muted | `#F4F3EF` | 需要"比画布深一档"的板块底 | 1.11:1（仅分层，不承载文字） |
| secondary（注） | `#6E6F71` | 日期、计数、标签等元信息、presence 文字 | 5.03:1（AA） |
| secondary-strong（深注） | `#5A5B5D` | 正文级次级文字：导语、摘要、描述、图注 | 6.80:1（AA） |
| tertiary（朱橙） | `#EB5939` | **只用于 ≥28px 的强调词与图形** | 3.49:1（仅大字/图形） |
| accent-text（深橙） | `#B23A1E` | 所有**小字**强调：链接、当前导航、章末 CTA | 5.97:1（AA） |
| ink-block | `#0D0D0D` | 局部深色块（页脚、章节锚点、灯箱底） | 纸白在其上 19.44:1 |
| hairline | `#D5D5D2` | 1px 分隔线与卡片描边，承担全部层次感 | — |
| greige | `#B7AB98` | **只用于深色块上的次级文字** | 墨块上 8.60:1（白底 2.26:1，禁用） |
| state-danger | `#B23A1E` | 错误文案与错误态描边 | 5.97:1（AA） |
| state-success | `#3E6B4F` | 成功态文案 | 6.14:1（AA） |
| skeleton-base / shimmer | `#EFEDE8` / `#F7F5F1` | 骨架屏底与脉冲高光 | 1.17:1 / 1.09:1（刻意极轻） |
| ambient-ink-soft | `rgba(23,23,23,0.04)` | 环境层唯一允许的颜色（墨色透明度） | — |

**章节身份色** `chapter-*`：sky `#8FB6CC` / pink `#C98F98` / lilac `#A78FB8` /
mint `#8FB3A4` / butter `#BFAE72`。

- **只作图形与大字**（章节编号、presence 色点），绝不铺背景、绝不做渐变；
  **一切可读文字用墨色（primary / secondary-strong），强调小字用 accent-text**，
  身份色不得承载任何小字信息（2026-12 三升级包成文）。
- 白底对比度仅 2.16–2.89:1，**因此编号必须 `aria-hidden`，章名必须在正文里可见**。
- 一章一色，读者靠颜色记位置，不喧宾夺主。

## Typography

**双声部 + 三档分工**：display（衬线）只给 Hero 与章节；条目用无衬线；元信息用宽字距小标。

| 角色 | 规格 | 用在哪 |
|---|---|---|
| display-hero | 92px / 1.02 / −0.035em | **仅首页 Hero**；中文行高必须紧（≲1.05），最多 2 行 |
| display-chapter | 44px / 1.1 / −0.02em | 章节标题、文章详情页大标题；**同一屏只出现一处** |
| display-section | 28px / 1.2 / −0.01em | 列表页页头、正文 h2 |
| item-title | 16.5px / 500 / 1.55 无衬线 | **文章标题、章节条目、作品卡标题** |
| body-lg | 18px / 1.78 | 文章正文与导语；中文行高 1.7–1.8，行宽 ≤72 字符 |
| body-md | 16px / 1.75 | 描述、界面文案 |
| label-latin | 14px / 0.14em / 大写 | 拉丁小标（`HARNESS AI`、日期） |
| label-cjk | 12.5px / 0.22em | 中文小标；**不能套全大写拉丁字体** |
| meta-date | 12.5px / 0.12em | 日期（`09.10`），形成"刻度列" |
| voice | 20px / 1.8 仿宋 | 引言与摘录，区分"转述"与"自述" |
| presence-note | 13px / 1.4 / 0.02em | 在场感文案（"此刻 7 人在读"） |

**强调规则**：标题里要强调的词用 `<strong>` + `tertiary`，**该文字必须 ≥28px**。
小字强调一律用 `accent-text`。这是全站"焦点感"的唯一来源。

## Layout

**章节制栅格 + 分级留白。**

- **章节网格**：桌面 3 栏（`repeat(3, minmax(0,1fr))`，`auto-flow: column`）→ 平板 2 栏 →
  手机 1 栏。章节之间 `clamp(120px, 19vw, 290px)` —— **这个量级是"高级"的主因，不要压缩**。
- **章内节奏**：编号→拉丁标签 28px → 标签→中文标题 8px → 标题→描述 12px →
  描述→条目列表 36px → 条目之间 12px → 条目列表→章末 CTA 32px。
- **描述块 `min-height: 3.5em`**（16px 下 = 56px）：强制多栏描述视觉齐平，是系统级细节；
  不要靠手写 `<br>` 凑高度。
- **三个宽度**：正文阅读 720px；章节网格与列表 1080px；Hero 与页脚全宽 1480px。
  页面左右留白 `clamp(20px, 5vw, 64px)`。
- **发丝线**：区块之间 1px `hairline`，两端不内缩，从容器左缘贯通右缘。
- **首屏**：Hero 上下 `clamp(96px, 14vw, 208px)`；Hero 到第一章之间留 `clamp(120px, 19vw, 290px)`。

## Elevation & Depth

**默认零阴影。** 层次顺序：① 1px 发丝线 → ② 明度差（`#F4F3EF` ↔ `#FFFFFF`）→ ③ 反相墨块。

例外仅两处：**作品灯箱**与**移动端抽屉**，可用 `0 24px 64px rgba(13,13,13,0.18)` 单层阴影。
其余任何阴影都算违规。章节身份色**不制造层次**——它只标记"你在第几章"，不改变前后关系。

## Ambient Layer（环境互动层）

> **实现状态（2026-12-19 核对）：⬜ 未实现。** 前端无 canvas / simplex noise /
> `requestIdleCallback` 环境层代码；本节为保留的设计承诺，未排期前不得宣称已具备，
> 性能预算中 ambient 的 12KB 是预留额度、非实测值。做或删（移除承诺）待 Bean 拍板。

Hero 背景的一块**可选** canvas，`z-index: 0`，内容层 `z-index: 1`。

- **内容只有两样**：两层 simplex noise 生成的纸纹噪点（`ambient-ink-soft` 墨色）+
  一个跟随指针的 8px 柔和墨晕（最大位移 **12px**，缓动跟随）。
- **每屏动效元素 ≤2**。硬上限，不是建议。
- **降级链**（逐级兜底）：
  1. `prefers-reduced-motion: reduce` → 静态噪点一帧；
  2. 移动端 / 触屏 → 静态噪点一帧；
  3. canvas 不可用 / JS 失败 → 什么都不画（**内容默认可见，基础态不设 `opacity: 0`**）；
  4. `document.hidden` → 暂停渲染循环。
- **性能预算**：canvas 2D（**不用 WebGL**）；60fps 但 200ms 节流重算；GPU 合成、不动 DOM；
  JS 增量 ≤ 12KB gzip；`requestIdleCallback` 初始化，**LCP 之前绝不执行**。
- **禁令**：不与滚动联动、不与内容互动、不出现任何色彩（只许墨色透明度变化）。

## Presence（在场感）

> **实现状态（2026-12-19 核对）：⬜ 未实现。** 无服务端聚合计数、无轮询、
> 无 `presence-strip` 组件；首页 `home-hero__presence` 只是静态的域/文章计数眉标，
> 不是在场感模块，勿混为已实现。服务端聚合口径未定，做或删待 Bean 拍板。

**`presence-strip`**：章节标题下方一行的"此刻在读"模块。

- **形态**：3 个 8px 色点（章节身份色，随机取）+ `presence-note` 文字（"此刻 7 人在读"）。
  **不显示轨迹、不跟随鼠标**——阅读站只保留"有人在"的信号。
- **降级链**：后端不可用 → 该模块**整个不渲染**（不显示"0 人"的空壳）；
  请求失败 → 静默降级，不留错误 UI；30s 轮询，**不用 WebSocket**。
- **隐私约束（硬）**：计数只在服务端聚合，**不落 cookie、不写访客标识、不做个人追踪**，
  对外只暴露一个整数。
- **无障碍**：色点 `aria-hidden`；数字必须在文字里；数字变化用 `aria-live="off"`。
- **动效**：色点淡入 240ms；**数字变化不做动画**（人数是数据，不是装饰）。

## Components

- **`site-nav`**：吸顶 64px、白底、底部发丝线。链接用 `label-cjk`；当前项 `accent-text` +
  2px 下划线（`text-underline-offset: 6px`），**不做背景高亮块**。
- **`skip-link`**：导航前第一个可聚焦元素，「跳到正文」→ `#main`；视觉隐藏，Tab 聚焦即现。
  章节制页面导航项多，这是刚需。
- **`nav-search`**：导航左侧站内搜索。**不要做成带底色的输入框**——`background: transparent`、
  `border: 0`、`border-bottom: 1px solid hairline`、`border-radius: 0`、宽 170px、
  `padding: 4px 0`、字号 13px；focus 时下边框转 `accent-text` 并保留 2px focus ring
  （**不可 `outline: none`**）。提交按钮是纯文字，不做实心按钮。
- **`hero-title`**：`display-hero`，最大宽 960px，最多 2 行；**超出应删减文案，不缩字号**。
  内部可用 `<strong>` 强调一个词组（朱橙，因 ≥28px 合法）。
- **`hero-tagline`**：一行拉丁口号（`label-latin`）+ `hero-cta`（`从这里开始 →`，`accent-text`）。
  **"大标题 + 一句拉丁口号 + 一个文字 CTA"是标志性组合。**
- **`chapter-grid`**：见 Layout 三栏规则；每章一个 `<section>`，章间用发丝线分隔。
- **`category-hero`**（分类落地页首屏）：
  - `category-hero__number`：两位编号（`01`…`07`，按固定章节序）、Bebas Neue、
    `clamp(84px, 12vw, 190px)`、`line-height: .9`、章节身份色、极轻印刷阴影
    `text-shadow: 1px 1.5px 0 rgba(255,255,255,.95), -1px -1px 1px rgba(23,23,23,.07)`、
    `aria-hidden="true"`；
  - `category-hero__label`：拉丁分类名（`HARNESS SELF` 式），`label-latin`，上边距 26px；
  - `category-hero__title`：中文分类名，`display-chapter`，上边距 10px；
  - `category-hero__lead`：`body-lg`、行高 1.85、`max-width: 32em`、`text-wrap: pretty`，
    上边距 22px；整块顶部内边距 `clamp(48px, 8vw, 120px)`；
  - 列表区段头上边距 `clamp(104px, 15vw, 220px)`，两栏（拉丁标 + 中文小标 ｜ 右侧说明）。
- **`chapter-number`**：`display-chapter` 字号、每章一个 `chapter-*` 色、`aria-hidden="true"`、
  两位补零。
- **`chapter-label`**：拉丁章名，`label-latin`、`secondary`，编号下方 28px。
- **`chapter-title`**：中文章名，`display-chapter`，紧随 label 8px。
- **`chapter-desc`**：一句话描述，`body-md`、`secondary`、`min-height: 3.5em`。
- **`chapter-item`**：`日期 + 标题` 一行。日期 `meta-date`、固定 48px 宽右对齐形成"刻度列"；
  标题 `item-title`。hover：标题右移 4px（600ms），**不加下划线、不换色**。
  **整行由 `<a>` 包裹**，触屏可直接点。
- **`chapter-cta`**：`进入 X →`，`accent-text`，箭头 hover 右移 4px。
- **`article-title`**：列表与卡片里的文章标题用 `item-title`（16.5px 无衬线）。
  **禁止在列表中用衬线大字**——会与章节标题争夺层级。
- **`article-meta`**：日期 / 阅读时长，`meta-date`、`secondary`。
- **`prose-body`**：`min(720px, 72ch)`、18px/1.78；段间距 1.4em；h2 上留白 2.4em、下 0.6em；标题 `text-wrap: balance`。
- **`prose-quote`**：左 2px 朱橙竖线 + `voice` 仿宋，无背景、无引号装饰。
- **`ink-block-panel`**：深色块（页脚 / 章节锚点），纸白文字，上下 96px。
- **`artifact-card`**：20px 圆角、1px 描边、零阴影；海报直角 11:13；hover 仅 `scale(1.02)`（600ms）。

## States（四态完备）

> **实现状态（2026-12-19 核对）：⚠️ 部分已实现，未达"四态齐全"。**
>
> | 区域 | Loading | Empty | Error | Success |
> |---|---|---|---|---|
> | 搜索页 `/search` | ⬜ 无骨架（服务端渲染；搜索浮层仅"搜索中…"文字） | ✅ 人话空态 | ✅ 人话错误态（无重试按钮，仅返回首页） | ✅ 结果列表 |
> | 章节/文章列表（notes、work、ai、ai/works、x-picks、sap-knowledge 及详情） | ✅ `loading.tsx` 骨架屏 | ✅ `EmptyState` | ⚠️ 多与空态合并（请求失败落为空列表显示"暂无公开内容"，无独立错误态与重试） | ✅ 内容渲染 |
> | 首页、english、project、resume、about、tags、search | ⬜ 无 `loading.tsx` 骨架 | ✅ 多数有空态 | ⚠️ 同上合并 | ✅ |
> | 灯箱 | 未逐项核对四态 | — | — | — |
> | presence | ⬜ 模块本身未实现 | — | — | — |
>
> 另有参数偏差：骨架实现为 1.8s 透明度呼吸（`sk-breathe`），规范下表写 1.4s
> shimmer 脉冲；统一方向（改实现或改规范）未定，标注在此不虚报一致。

所有异步区域（搜索、章节列表、灯箱、presence）**必须四态齐全**。只画默认态视为未完成。

| 状态 | 规范 |
|---|---|
| **Loading** | **骨架屏**：`skeleton-base` 底 + `skeleton-shimmer` 1.4s 脉冲（**全站唯一允许的循环动画**）。骨架形状必须与真实内容布局一致，**禁止转圈 spinner** |
| **Empty** | 一句人话（`没找到「××」——换个词试试？`）+ 最近三个章目链接，`secondary` 色。**不做插画**，保持纸感 |
| **Error** | `state-danger` 一句人话 + 重试按钮（`accent-text` 文字按钮）；点击后**立即进入 loading 态并 `disabled`**，防双击 |
| **Success** | 内容淡入 240ms，**无庆祝动画** |

- **按钮防双击**：所有异步按钮点击后 `disabled` + 文字换"处理中…"，不加载图标。
- **hover / tap 双通道**：`chapter-item` 的右移 hover 在触屏上不触发，整行本身可点；
  搜索框在触屏上聚焦即拉起键盘，无需 hover 前置。
  **不许存在"只有 hover 才能触达"的功能。**

## Interaction & A11y

- **键盘**：Tab 顺序 = 视觉顺序；章目、CTA、搜索全部原生 `<a>` / `<button>`，
  **不造自定义控件**。`Esc` 关灯箱，焦点归还触发元素。
- **Focus 态**：`outline: 2px solid #EB5939; outline-offset: 3px`，**仅 `:focus-visible` 显示**
  （鼠标点击不闪 outline）；墨块上的 focus 色换纸白。**不复用 hover 样式**，不可 `outline: none`。
- **对比度**：见《无障碍底线》白底实测表。
- **动效闸**：`prefers-reduced-motion: reduce` 下动效全关（时长 0.01ms、`animation-delay` 清零、
  过渡关闭），**内容完整可见**；ambient layer 与 presence 淡入也在闸内。

## Motion

动效只做"从容"这一件事。实现集中在 `frontend/app/styles/motion.css`（工具类与 keyframes 的
唯一来源），页面只挂类名与传 `--i`，**不自带 keyframes**。

| 令牌 | 值 | 用途 |
|---|---|---|
| `--ease` | `cubic-bezier(.45, 0, .15, 1)` | 入场、装饰位移的主曲线 |
| `--ease-snap` | `cubic-bezier(.165, .84, .44, 1)` | 短促反馈 |
| `--dur-reveal` | `1100ms` | 首屏入场 |
| `--dur-scroll` | `520ms` | 滚动揭示 |
| `--dur-hover` | `600ms` | **装饰位移**（chapter-item 右移、箭头、卡片浮起） |
| `--dur-control` | `240ms` | **控件反馈**（按钮、链接、搜索框的颜色与边框） |
| `--dur-skeleton` | `1400ms` | 骨架脉冲（唯一循环动画） |
| `--stagger` | `120ms` | 首屏大标题逐行错峰 |
| `--motion-duration` | `360ms` | 条目/列表入场（Subtle 档 300–400ms） |
| `--motion-ease` | `cubic-bezier(.165, .84, .44, 1)` | 条目入场缓动（power1.out 量级） |
| `--motion-distance` | `12px` | 条目入场位移（8–16px） |
| `--motion-stagger` | `60ms` | 条目入场每项错峰 |

**为什么分两轨**：600ms 的位移是本设计语言"从容"的表达；但按钮/链接的颜色反馈必须即时，
600ms 会让人以为没点到。装饰慢、控件快——这是**有意的偏离**，不是遗漏。

**四种机制**

1. **首屏入场**：大标题逐行揭示 1.1s、错峰 0.12s（`.u-enter` / `.u-line-mask`）；
   条目入场统一 Subtle 档 token 三件套 `--motion-duration/ease/distance`
   （360ms / power1.out 量级 / 12px，错峰 60ms，`.u-enter-item` + `style="--i: n"`）。
   `fill-mode: both`，**不依赖 JS**。
2. **滚动揭示**：`animation-timeline: view()` 渐进增强，y 位移 12px、360ms，
   `.u-reveal` / `.u-reveal-item`（步长 60ms，同 motion token）。**不支持的浏览器、爬虫、无 JS 环境内容默认可见**
   —— 基础态不设 `opacity: 0`。
3. **页面转场**：`app/template.tsx` 包裹，进入有动效、**离开无动画**。
4. **reduced-motion 闸**：全局关闭，内容完整可见。

**禁令**

- ❌ 无限循环动画——**唯一例外**：骨架屏脉冲（`--dur-skeleton`）。
- ❌ 视差、滚动劫持、逐字／逐段飞入。
- ❌ `transition: all`（逐属性写清）。
- ❌ 动 `transform`、`opacity` 之外的属性（颜色、下边框交给 `transition` 单独写）。
- ❌ 给交互控件（搜索、筛选、复制按钮）加入场延迟——**控件反馈必须即时**。
- ❌ 环境层与 presence 之外出现任何新动效源。
- clip-path 擦除（`motion-wipe`）**只用于首页 hero 强调词一处**，别处不得使用。

## Performance Budget

| 指标 | 预算 |
|---|---|
| LCP | < 2.5s（4G 中端机） |
| 首屏 JS | < 200KB gzip（ambient 12KB + presence 4KB 计算在内） |
| CLS | < 0.05（骨架屏必须占位真实尺寸；章节描述 `min-height: 3.5em` 已保障） |
| 字体 | ✅ 已实现（分片形式）：Noto Serif SC / Noto Sans SC 各 101 片 unicode-range 分片 woff2 自托管、按需加载，可变字重 400–700；Serif 与 Bebas Neue 用 `font-display: swap`，Sans 用 `optional`。注意这不是"常用 3500 字裁剪"——全字集分片、浏览器只下载命中的片；原"3500 字"表述已按实现修正 |
| ambient 初始化 | `requestIdleCallback`，且 `document.hidden` 暂停 |

## Do's and Don'ts

**Do**

- 用**字阶分工**建立层级：Hero 92 > 章节 44 > 页头 28 > 条目 16.5 > 正文 16。相邻层级不要挤在一起。
- 章节编号用身份色，**一章一色**，并 `aria-hidden`。
- 描述块用 `min-height` 对齐。
- 首屏大标题入场 1.1s + 0.12s 错峰；条目入场走 `--motion-*` token（360ms/12px/60ms）；**装饰位移 4px / 600ms，控件反馈 240ms**。
- 触控热区 ≥44px（视觉不变、扩大热区，相邻目标 ≥8px）；复制等微反馈用朱橙小字确认 + `aria-live` 播报。
- 滚动揭示用 `animation-timeline: view()`，保证不支持的浏览器里内容默认可见。
- 强调词用 `<strong>` + 朱橙，**且只在 ≥28px 的文字上**。
- 中文正文 1.78 行高、行宽 `min(720px, 72ch)`；标题 `text-wrap: balance`。
- 异步区域四态齐全：骨架屏、人话空态、人话错误态、即时反馈。
- 环境层做"纸在呼吸"：墨色透明度 + 指针微晕，**每屏动效元素 ≤2**。
- presence 用色点 + 一句话；后端缺席整块不渲染。
- 触屏不依赖 hover：章目整行可点、搜索聚焦即用。

**Don't**

- ❌ 让文章标题与章节标题同字号（v1 的原罪：两者都是 24px 衬线，全页没有层级）。
- ❌ 把衬线用在 24px 以下的列表标题上——小字号衬线显得"装饰"而非"权威"。
- ❌ 用 `#EB5939` 做链接色、小图标、正文强调（3.49:1，AA 不过）。
- ❌ 章节色铺背景、做大色块、做渐变。
- ❌ `greige #B7AB98` 用于白底（2.26:1）——它只属于深色块。
- ❌ 无限循环动画（骨架屏除外）、视差滚动、滚动劫持、逐字飞入。
- ❌ `transition: all`；❌ 动 `transform`、`opacity` 之外的属性。
- ❌ 给搜索、筛选、复制等交互控件加入场延迟。
- ❌ 卡片套卡片、满屏阴影、玻璃拟态、hover 放大超过 1.02。
- ❌ 把所有区块做成同一种竖直列表——章节制就是为了打破这种单调。
- ❌ three.js / WebGL / 3D 场景（阅读站带不动也不该带）。**唯一豁免**：`public/demos/sap-logistics/` 的 SAP 后勤知识图谱 · SAP 小镇是独立单文件交互演示（Bean 2026-12-19 确认保留 3D 并要求显示），不属于阅读站页面；其界面框架须用站内令牌（白底/墨/朱橙/发丝线），3D 画布可留深色舞台，节点分类色为信息编码保留。此豁免不扩展到站内其他页面；站内新增 3D 互动须先改本条再做。
- ❌ 光标轨迹、鼠标跟随粒子、色彩化环境层。
- ❌ presence 显示"0 人"、显示错误态空壳。
- ❌ spinner 转圈（一律骨架屏）；❌ 人数数字做跳动画。
- ❌ 触屏上只有 hover 才能触达的功能。

## 无障碍底线（白底实测）

| 组合 | 对比度 | 结论 |
|---|---|---|
| 墨 `#171717` on 白 | **17.93:1** | AAA，正文首选 |
| 注 `#6E6F71` on 白 | **5.03:1** | AA，14px+ 辅助文字；12.5px presence 文字同样达标 |
| accent-text `#B23A1E` on 白 | **5.97:1** | AA，小字强调专用 |
| 朱橙 `#EB5939` on 白 | **3.49:1** | **仅 ≥24px 粗体 / 图形** |
| state-danger `#B23A1E` on 白 | **5.97:1** | AA，错误文案专用 |
| state-success `#3E6B4F` on 白 | **6.14:1** | AA |
| 纸白 on 墨块 `#0D0D0D` | **19.44:1** | AAA |
| 灰米 `#B7AB98` on 墨块 | **8.60:1** | AAA（**禁用于白底**，白底仅 2.26:1） |
| 章节色 on 白 | **2.16–2.89:1** | **仅装饰编号，必须 `aria-hidden`** |

焦点态统一：`outline: 2px solid #EB5939; outline-offset: 3px`，仅 `:focus-visible`。

## 实现状态

规范先于实现。改动此表时同步更新：

| 机制 | 状态 |
|---|---|
| 章节制栅格 / 字阶分工 / 纸墨配色 / 发丝线 / 零阴影 | ✅ 已实现（v2 起） |
| skip link / focus-visible / Esc 关灯箱 | ✅ 已实现 |
| 四态（骨架屏 / 空 / 错 / 成功） | ⚠️ 部分已实现（2026-12-19 核对，明细见 States 节）：列表/详情骨架与空态已覆盖；搜索无骨架、列表错误态多与空态合并无重试、灯箱未核、presence 未实现；骨架 1.8s 呼吸与规范 1.4s shimmer 有偏差待统一 |
| Ambient layer | ⬜ 未实现（规范保留、未排期；做或移除承诺待拍板，不得宣称已具备） |
| Presence | ⬜ 未实现（需先定服务端聚合口径；首页静态计数眉标不是 presence-strip） |
| 字体子集化 | ✅ 已实现（unicode-range 分片形式，Serif/Sans 各 101 片自托管 woff2；非"常用 3500 字"裁剪，Sans 为 `font-display: optional` 与规范 swap 有别，已在性能预算节标注） |

## 版本说明

| 版本 | 变更 | 存档 |
|---|---|---|
| v1 | 竖直列表；章节标题与文章标题同为 24px 衬线 → 全页无层级 | `docs/_历史版本/DESIGN_v1.md` |
| v2 | **章节制**：章节网格、双声部字阶、文章标题回到 16.5px 无衬线、朱橙进军标题内强调词、动效 1.1s+0.12s、留白量级放大 | `docs/_历史版本/DESIGN_v2.md` |
| **v3**（当前） | 叠加**环境互动层**与**在场感**（均可完整降级）；补齐**四态完备性**、**键盘与焦点**、**性能预算**；动效**分两轨**（控件 240ms / 装饰 600ms）；对比度表统一为**白底实测** | 本文件 |

v2 的骨架、配色哲学与禁令全部保留；v3 只做加法与两处修正（动效分轨、白底数值）。
