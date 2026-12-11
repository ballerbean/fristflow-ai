---
version: alpha
name: Fristflow Chaptered Editorial
description: 章节制的纸感编辑版面 —— 白底、墨黑正文、中文衬线做章节标题、无衬线承担条目与正文；层级靠字阶分工与巨大留白，强调靠标题内的强调词而非装饰。
colors:
  primary: "#171717"
  secondary: "#6E6F71"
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
    lineHeight: 1.75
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
  nav-link:
    textColor: "{colors.secondary}"
    typography: "{typography.label-cjk}"
    padding: "{spacing.xs}"
  nav-link-active:
    textColor: "{colors.accent-text}"
    typography: "{typography.label-cjk}"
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
---

## Overview

这套语言把两个参考的**机制**合起来用，而不是取它们的表面样式：

- **longarcsociety 的「章节制」**：首页不是一条竖直列表，而是把内容切成若干章节，
  每章 = 大号编号（每章一个身份色）+ 拉丁标签 + 中文标题 + 一句话描述 + 日期条目 + 章末 CTA。
- **minhpham.design 的「双声部字阶」**：拉丁小标（宽字距）与中文大标题成对出现；
  强调靠**标题内的强调词**（`<strong>` 上色），而不是靠装饰或换字号。

一句话概括：**像一本有章目的册子，而不是一页排下来的博客。**

三条不可让渡的原则：

1. **层级靠字阶分工，不靠装饰**。display 字阶只属于 Hero 与章节标题；**文章标题、条目正文一律
   回到 16.5px 无衬线**——这是本版最大的修正（见文末版本说明）。
2. **一个强调色，用在意指明确的地方**：标题里的强调词、可交互文字、当前章节编号。
   其余一切是纸与墨。
3. **动效只做"从容"这一件事**：入场 1.1s、每项错峰 0.12s、hover 位移 600ms。
   禁止无限循环、视差、滚动劫持。

刻意**不照搬**的参考特征：minhpham 的逐字飞入与视差层（首屏一次尚可，长页面里伤可读性）、
其整页暗底（本站是中文长文阅读场景）、longarcsociety 的视频弹层与轮播。

## Colors

纸墨打底 + 章节身份色 + 单一强调色。

- **Primary `#171717`（墨）**：所有正文与标题。白底 17.9:1（AAA）。
- **Neutral `#FFFFFF`（白）**：画布。纯白底，层次交给发丝线与板块浅灰。
- **Surface `#FFFFFF`（纸面）**：卡片与浮层；与画布同为白色，靠 1px 发丝线区分。
  需要"比画布深一档的板块底"时用 **surface-muted `#F4F3EF`**（浅暖灰）。
- **Secondary `#6E6F71`（注）**：描述、日期、元信息。白底 5.03:1（AA）。
- **Tertiary `#EB5939`（朱橙）**：**只用于 ≥28px 的强调词与图形**。白底 3.49:1，
  大字（≥24px 粗体）才达 AA，故**永不用于正文、小图标、小号链接**。
- **accent-text `#B23A1E`（深橙）**：所有**小字**强调（链接、当前导航、章末 CTA）。5.97:1（AA）。
- **Ink-block `#0D0D0D`**：局部深色块（页脚、章节锚点段落、灯箱底）。与纸白 19.4:1。
- **Hairline `#D5D5D2`**：1px 分隔线与卡片描边；承担全部层次感，替代阴影。
- **Greige `#B7AB98`**：深色块上的次级文字（8.6:1）。
- **章节身份色 `chapter-*`**：`sky #8FB6CC` / `pink #C98F98` / `lilac #A78FB8` /
  `mint #8FB3A4` / `butter #BFAE72`。**只用于章节编号与拉丁标签**，
  **绝不铺背景、绝不做渐变**。取参考站的做法：编号换色即换章节身份，读者靠颜色记位置。
  这些色对白底的对比度只有约 2.2–2.9:1，**因此编号必须 `aria-hidden`，章名必须在正文里可见**。

## Typography

**双声部 + 三档分工**：display（衬线）只给 Hero 与章节；条目用无衬线；元信息用宽字距小标。

- **display-hero（92px / 1.02 / −0.035em）**：仅首页 Hero。中文行高必须紧（≲1.05）。
- **display-chapter（44px / 1.1 / −0.02em）**：章节标题、文章详情页大标题。
  **同一屏只出现一处 display-chapter 级**，避免互相争夺。
- **display-section（28px / 1.2）**：列表页页头、正文中的 h2。
- **item-title（16.5px / 500 / 1.55，无衬线）**：**文章标题、章节条目、作品卡标题**。
  参考站的文章标题就是 15.5px——列表靠密度与日期节奏取胜，不靠把标题放大。
- **body-lg（18px / 1.75）**：文章正文与导语。中文 1.75 是下限。
- **body-md（16px / 1.75）**：描述、界面文案。
- **label-latin（14px / 0.14em / 大写）**：拉丁小标（`HARNESS AI`、`PERSONAL INDEX`、日期）。
  等宽感来自字距，不是等宽字体。
- **label-cjk（12.5px / 0.22em）**：中文小标（板块名、标签）。**中文不能套全大写拉丁字体**。
- **meta-date（12.5px / 0.12em）**：日期（`09.10`），用 label 字族形成"刻度列"。
- **voice（20px / 1.8，仿宋）**：引言与摘录，区分"转述"与"自述"。

**强调规则**：标题里要强调的词用 `<strong>` + `{colors.tertiary}`，**且该文字必须 ≥28px**。
这是参考站唯一的用色手法，也是本站"焦点感"的来源。小字强调一律用 `accent-text`。

## Layout

**章节制栅格 + 分级留白。**

- **章节网格**：桌面 3 栏（`repeat(3, minmax(0,1fr))`，`auto-flow: column`），
  平板 2 栏，手机 1 栏。章节之间垂直间距 `clamp(120px, 19vw, 290px)`——
  **这个量级是参考站"高级"的主因**，不要压缩。
- **章内节奏**（照抄参考站的间距关系）：
  编号→拉丁标签 28px → 标签→中文标题 8px → 标题→描述 12px → 描述→条目列表 36px →
  条目之间 12px → 条目列表→章末 CTA 32px。
- **描述块 `min-height: 3.5em`**：强制多栏描述视觉齐平，避免长短不一导致栅格错位。
  这是系统级细节，不是巧合。
- **三个宽度**：正文阅读 720px；章节网格与列表 1080px；Hero 与页脚全宽 1480px。
  页面左右留白 `clamp(20px, 5vw, 64px)`。
- **发丝线**：区块之间 1px `{colors.hairline}`，**两端不留内缩**，从容器左缘贯通到右缘。
- **首屏**：Hero 上下 `clamp(96px, 14vw, 208px)`；Hero 到第一个章节之间留
  `clamp(120px, 19vw, 290px)`，让首屏真正"呼吸"。

## Elevation & Depth

**默认零阴影。** 层次顺序：① 1px 发丝线 → ② 纸面明度差（`#F4F3EF` ↔ `#FFFFFF`）→ ③ 反相墨块。

例外仅两处：**作品灯箱**与**移动端抽屉**，可用
`0 24px 64px rgba(13,13,13,0.18)` 单层阴影。其余任何阴影都算违规。

章节身份色**不制造层次**——它只标记"你在第几章"，不改变前后关系。

## Shapes

- **图片与作品海报**：直角（`{rounded.none}`）。
- **卡片**：`{rounded.md}`（20px），仅用于作品卡与浮层；**文章列表不加卡片外框**。
- **按钮**：主 CTA 用文字 + 箭头（`进入驾驭 AI →`），不做实心按钮；
  确需实心时用 pill 墨底纸字，每屏最多一个。
- **标签**：pill、1px 描边、无填充。
- **禁止**：>24px 的卡片圆角、圆角图片、玻璃拟态、渐变描边、章节色铺背景。

## Components

- **`site-nav`**：吸顶 64px、纸底、底部发丝线。链接用 `label-cjk`（中文宽字距），
  当前项 `accent-text` + 2px 下划线（`text-underline-offset: 6px`），不做背景高亮块。
- **`hero-title`**：`display-hero`，最大宽 960px，最多 2 行；超出应删减文案，不缩字号。
  内部可用 `<strong>` 强调一个词组（朱橙，因 ≥28px 合法）。
- **`hero-tagline`**：英雄区下方一行拉丁口号（`label-latin`，0.14em），后接 `hero-cta`
  （`从这里开始 →`，`accent-text`）。**"大标题 + 一句拉丁口号 + 一个文字 CTA"是参考站的标志性组合。**
- **`chapter-grid`**：见 Layout 的三栏规则；每章一个 `<section>`，章间用发丝线分隔。
- **`category-hero`（分类落地页首屏）**：点击分类后**映入眼帘的第一屏**，参照参考站 `/self`：
  - `category-hero__number`：两位编号（`01`…`07`，按固定章节序），**拉丁 label 字族**
    （Bebas Neue）、`font-size: clamp(84px, 12vw, 190px)`、`line-height: .9`、章节身份色；
    带极轻的印刷阴影 `text-shadow: 1px 1.5px 0 rgba(255,255,255,.95), -1px -1px 1px rgba(23,23,23,.07)`；
    `aria-hidden="true"`（对比度低，不承载信息）；
  - `category-hero__label`：拉丁分类名（`HARNESS SELF` 式），`label-latin`、章节文字色、
    上边距 26px；
  - `category-hero__title`：中文分类名，`display-chapter`、上边距 10px；
  - `category-hero__lead`：概览段落，`body-lg`、行高 1.85、`max-width: 32em`、
    `text-wrap: pretty`、上边距 22px；
  - 整块顶部内边距 `clamp(48px, 8vw, 120px)`；**它下面才是文章列表区**，
    列表区段头用 `sec-h` 式两栏（拉丁标 + 中文小标 ｜ 右侧说明），上边距 `clamp(104px, 15vw, 220px)`。
- **`nav-search`**：导航左侧的站内搜索框。**不要做成带底色的输入框**——
  用无背景、只有一条下边框的极简样式：`background: transparent`、`border: 0`、
  `border-bottom: 1px solid {colors.hairline}`、`border-radius: 0`、宽 170px、
  `padding: 4px 0`、字号 13px；focus 时下边框转 `accent-text` 并保留 2px focus ring
  （不可 `outline: none`）。提交按钮是纯文字（`accent-text`），不做实心按钮。
- **`chapter-number`**：`display-chapter` 字号、每章一个 `chapter-*` 色、`aria-hidden="true"`
  （纯装饰，不进无障碍树）。数字两位补零（`01`）。
- **`chapter-label`**：拉丁章名（`HARNESS AI` 式），`label-latin`、`secondary`，位于编号下方 28px。
- **`chapter-title`**：中文章名，`display-chapter`，紧随 label 8px。
- **`chapter-desc`**：一句话描述，`body-md`、`secondary`、`min-height: 3.5em`。
- **`chapter-item`**：`日期 + 标题` 一行。日期 `meta-date`、固定 48px 宽右对齐形成"刻度列"，
  标题 `item-title`。hover：标题右移 4px（600ms），**不加下划线、不换色**。
- **`chapter-cta`**：`进入 X →`，`accent-text`，箭头 hover 右移 4px。
- **`article-title`**：列表页与卡片里的文章标题用 `item-title`（16.5px 无衬线）。
  **禁止在列表中用衬线大字**——那会与章节标题争夺层级。
- **`article-meta`**：日期 / 阅读时长，`meta-date`、`secondary`。
- **`prose-body`**：720px、18px/1.75；段间距 1.4em；h2 上留白 2.4em、下 0.6em。
- **`prose-quote`**：左 2px 朱橙竖线 + `voice` 仿宋，无背景、无引号装饰。
- **`ink-block-panel`**：深色块（页脚 / 章节锚点），纸白文字，上下 96px。
- **`artifact-card`**：20px 圆角、1px 描边、零阴影；海报直角 11:13；hover 仅 `scale(1.02)`（600ms）。

## Motion

动效只做"从容"这一件事。实现集中在 `frontend/app/styles/motion.css`（工具类与 keyframes 的唯一来源），
页面只负责挂类名与传 `--i`，**不自带 keyframes**。

**令牌**

| 令牌 | 值 | 用途 |
|---|---|---|
| `--ease` | `cubic-bezier(.45, 0, .15, 1)` | 入场、hover 等主曲线 |
| `--ease-snap` | `cubic-bezier(.165, .84, .44, 1)` | 短促反馈（按钮按下、状态切换） |
| `--dur-reveal` | `1100ms` | 首屏入场时长 |
| `--dur-scroll` | `520ms` | 滚动揭示时长 |
| `--dur-hover` | `600ms` | hover 位移时长 |
| `--stagger` | `120ms` | 每项错峰间隔 |

**四种机制**

1. **首屏入场**：1.1s 淡入 + 上浮 16px，每项错峰 `--stagger`（0.12s）。
   用 `.u-enter`（整块）与 `.u-enter-item`（逐项，配合 `style="--i: n"`）挂载。
   `fill-mode: both`，动画结束停在终态，**不依赖 JS**。
2. **滚动揭示**：`animation-timeline: view()` 渐进增强，y 位移 16px、520ms，
   用 `.u-reveal` 与 `.u-reveal-item`（`--i` 步长 40ms）。
   **不支持该特性的浏览器、爬虫、无 JS 环境一律内容默认可见**——基础态不设 `opacity: 0`。
3. **页面转场**：`app/template.tsx` 包裹，App Router 每次导航重新挂载，
   进入有动效、**离开无动画**（退出快于进入）。
4. **reduced-motion 闸**：全局 `prefers-reduced-motion: reduce` 下动效全关
   （时长压到 0.01ms、`animation-delay` 一并清零、过渡关闭），**内容完整可见**。

**禁令**

- ❌ 无限循环动画、视差、滚动劫持。
- ❌ 逐字／逐段飞入（长页面里伤可读性；等宽正文块整体淡入即可）。
- ❌ `transition: all`（逐属性写清，别偷懒）。
- ❌ 动 `transform`、`opacity` 之外的属性（颜色、下边框等交给 `transition` 单独写）。
- ❌ 交互控件（搜索框、筛选按钮）加入场延迟——控件反馈必须即时。

**参考站手法落地**

clip-path 擦除（`motion-wipe`）**只用于首页 hero 强调词一处**，别处不得使用。

## Do's and Don'ts

**Do**

- 用**字阶分工**建立层级：Hero 92 > 章节 44 > 页头 28 > 条目 16.5 > 正文 16。
  相邻层级不要挤在一起（这正是 v1 失败的地方）。
- 章节编号用身份色，**一章一色**；编号只是"章目"，不参与信息传递，故需 `aria-hidden`。
- 描述块用 `min-height` 对齐；不要靠手写 `<br>` 凑高度。
- 入场用 1.1s + 0.12s 错峰；hover 位移 4px / 600ms。
- 滚动揭示用 `animation-timeline: view()`，并保证不支持的浏览器里内容默认可见。
- 强调词用 `<strong>` + 朱橙，**且只在 ≥28px 的文字上**。
- 中文正文 1.75 行高、720px 行宽。

**Don't**

- ❌ 让文章标题和章节标题同字号（v1 的原罪：两者都是 24px 衬线，全页没有层级）。
- ❌ 把衬线用在 24px 以下的列表标题上——小字号衬线显得"装饰"而非"权威"。
- ❌ 用 `#EB5939` 做链接色、小图标、正文强调（3.17:1，AA 不过）。
- ❌ 章节色铺背景、做大色块、做渐变。
- ❌ 无限循环动画、视差滚动、滚动劫持、逐字飞入（长页面里）。
- ❌ 逐段飞入、视差层、滚动劫持（正文与等宽块整块淡入即可）。
- ❌ `transition: all`；❌ 动 `transform`、`opacity` 之外的属性。
- ❌ 给交互控件加入场延迟（搜索、筛选、复制等按钮必须即时反馈）。
- ❌ 卡片套卡片、满屏阴影、玻璃拟态、悬浮放大超过 1.02。
- ❌ 把所有区块做成同一种竖直列表——章节制就是为了打破这种单调。

**无障碍底线**

| 组合 | 对比度 | 结论 |
|---|---|---|
| 墨 `#171717` on 雾纸 | 16.29:1 | AAA，正文首选 |
| 注 `#6E6F71` on 雾纸 | 4.57:1 | AA，14px+ 辅助文字 |
| accent-text `#B23A1E` on 雾纸 | 5.43:1 | AA，小字强调专用 |
| 朱橙 `#EB5939` on 雾纸 | 3.17:1 | **仅 ≥24px 粗体 / 图形** |
| 纸白 on 墨块 `#0D0D0D` | 17.66:1 | AAA |
| 灰米 `#B7AB98` on 墨块 | 8.60:1 | AAA |
| 章节色（sky/mint 1.96–2.08，pink/lilac/butter 2.01–2.63）on 雾纸 | 1.96–2.63:1 | **仅装饰编号，必须 `aria-hidden`** |

焦点态统一：`outline: 2px solid {colors.tertiary}; outline-offset: 3px`，不复用 hover 样式。

## 版本说明（v1 → v2）

v1 存档于 `docs/_历史版本/DESIGN_v1.md`。

| 维度 | v1（当前实现） | v2（本版） | 为什么改 |
|---|---|---|---|
| 首页结构 | 竖直列表：序号 + 标题 + 描述 + 篇数 | **章节网格**：编号 + 双语标题 + 描述 + 日期条目 + 章末 CTA | 竖直列表单调、无"进入感"；章目结构是参考站高级的主因 |
| 层级 | 章节标题 24px 衬线，文章标题 24px 衬线 | 章节 44px 衬线，**文章 16.5px 无衬线** | 两个层级被压成同一档，页面没有焦点 |
| 标签 | 中文小标与拉丁小标混用 | **双声部配对**：拉丁 0.14em + 中文 0.22em 成对出现 | 双语对是参考站的身份标记 |
| 强调 | 朱橙只做下划线与序号 | 朱橙进军**标题内强调词**（≥28px） | 全站缺焦点；这是参考站唯一合法的用色手法 |
| 动效 | 400ms 淡入 | **1.1s + 0.12s 错峰** | 更慢＝更从容 |
| 留白 | 区块 64–160px | 章节间 **clamp(120,19vw,290)**；描述对齐 3.5em | 章节制的留白量级要更大 |
| 身份色 | 无 | 每章一个 `chapter-*` 色（仅编号与标签） | 读者靠颜色记位置，且不喧宾夺主 |
| 保留 | 纸墨配色、发丝线、零阴影、720px、仿宋引言 | 全部保留 | 这些是对的 |
