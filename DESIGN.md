---
version: alpha
name: Fristflow Editorial
description: 纸感编辑式个人门户 — 暖纸底 + 墨黑正文 + 单一朱橙强调色，中文衬线标题与无衬线正文并置，靠巨大留白与细发丝线建立秩序。
colors:
  primary: "#171717"
  secondary: "#6E6F71"
  tertiary: "#EB5939"
  accent-text: "#B23A1E"
  neutral: "#F5F4F0"
  surface: "#FFFFFF"
  ink-block: "#0D0D0D"
  hairline: "#D5D5D2"
  greige: "#B7AB98"
  tint-sky: "#B8D9EA33"
  tint-pink: "#E7C4C833"
  tint-lilac: "#DCCEE633"
  tint-mint: "#D6E8E133"
  tint-butter: "#F3E6B533"
typography:
  display-xl:
    fontFamily: "\"Noto Serif SC\", \"Source Han Serif SC\", \"Songti SC\", serif"
    fontSize: 4.75rem
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: "-0.03em"
  display-lg:
    fontFamily: "\"Noto Serif SC\", \"Source Han Serif SC\", \"Songti SC\", serif"
    fontSize: 2.5rem
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  display-md:
    fontFamily: "\"Noto Serif SC\", \"Source Han Serif SC\", \"Songti SC\", serif"
    fontSize: 1.5rem
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  body-lg:
    fontFamily: "\"General Sans\", \"MiSans\", \"PingFang SC\", \"Noto Sans SC\", sans-serif"
    fontSize: 1.125rem
    fontWeight: 400
    lineHeight: 1.75
    letterSpacing: "0em"
  body-md:
    fontFamily: "\"General Sans\", \"MiSans\", \"PingFang SC\", \"Noto Sans SC\", sans-serif"
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.75
    letterSpacing: "0em"
  body-sm:
    fontFamily: "\"General Sans\", \"MiSans\", \"PingFang SC\", \"Noto Sans SC\", sans-serif"
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: "0em"
  label:
    fontFamily: "\"Bebas Neue\", \"General Sans\", sans-serif"
    fontSize: 0.75rem
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.14em"
  label-cjk:
    fontFamily: "\"General Sans\", \"MiSans\", \"PingFang SC\", sans-serif"
    fontSize: 0.75rem
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.22em"
  voice:
    fontFamily: "\"Zhuque Fangsong (technical preview)\", \"FangSong\", \"STFangsong\", \"Noto Serif SC\", serif"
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
  xl: 32px
  "2xl": 48px
  "3xl": 64px
  "4xl": 96px
  "5xl": 128px
  "6xl": 160px
components:
  site-nav:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.primary}"
    typography: "{typography.body-sm}"
    padding: "{spacing.md}"
    height: 64px
  nav-link:
    textColor: "{colors.secondary}"
    typography: "{typography.body-sm}"
    padding: "{spacing.xs}"
  nav-link-active:
    textColor: "{colors.primary}"
    typography: "{typography.body-sm}"
  hero-eyebrow:
    textColor: "{colors.secondary}"
    typography: "{typography.label-cjk}"
  hero-title:
    textColor: "{colors.primary}"
    typography: "{typography.display-xl}"
  hero-lead:
    textColor: "{colors.secondary}"
    typography: "{typography.body-lg}"
    width: 580px
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.neutral}"
    typography: "{typography.label-cjk}"
    rounded: "{rounded.pill}"
    padding: "{spacing.md}"
    height: 44px
  button-primary-hover:
    backgroundColor: "{colors.ink-block}"
    textColor: "{colors.neutral}"
  button-text:
    textColor: "{colors.primary}"
    typography: "{typography.body-md}"
  section-index:
    textColor: "{colors.tertiary}"
    typography: "{typography.display-md}"
  article-card:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.primary}"
    rounded: "{rounded.none}"
    padding: "{spacing.lg}"
  article-card-title:
    textColor: "{colors.primary}"
    typography: "{typography.display-md}"
  artifact-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "{spacing.sm}"
  tag-pill:
    textColor: "{colors.secondary}"
    typography: "{typography.label-cjk}"
    rounded: "{rounded.pill}"
    padding: "{spacing.xs}"
  prose-body:
    textColor: "{colors.primary}"
    typography: "{typography.body-lg}"
    width: 720px
  prose-quote:
    textColor: "{colors.secondary}"
    typography: "{typography.voice}"
    padding: "{spacing.lg}"
  toc-link:
    textColor: "{colors.secondary}"
    typography: "{typography.body-sm}"
    padding: "{spacing.2xs}"
  toc-link-active:
    textColor: "{colors.primary}"
    typography: "{typography.body-sm}"
  footer-block:
    backgroundColor: "{colors.ink-block}"
    textColor: "{colors.neutral}"
    typography: "{typography.body-sm}"
    padding: "{spacing.3xl}"
  footer-link:
    textColor: "{colors.greige}"
    typography: "{typography.body-sm}"
    padding: "{spacing.xs}"
  tag-pill-sky:
    backgroundColor: "{colors.tint-sky}"
    textColor: "{colors.primary}"
    typography: "{typography.label-cjk}"
    rounded: "{rounded.pill}"
    padding: "{spacing.xs}"
  tag-pill-pink:
    backgroundColor: "{colors.tint-pink}"
    textColor: "{colors.primary}"
    typography: "{typography.label-cjk}"
    rounded: "{rounded.pill}"
    padding: "{spacing.xs}"
  tag-pill-lilac:
    backgroundColor: "{colors.tint-lilac}"
    textColor: "{colors.primary}"
    typography: "{typography.label-cjk}"
    rounded: "{rounded.pill}"
    padding: "{spacing.xs}"
  tag-pill-mint:
    backgroundColor: "{colors.tint-mint}"
    textColor: "{colors.primary}"
    typography: "{typography.label-cjk}"
    rounded: "{rounded.pill}"
    padding: "{spacing.xs}"
  tag-pill-butter:
    backgroundColor: "{colors.tint-butter}"
    textColor: "{colors.primary}"
    typography: "{typography.label-cjk}"
    rounded: "{rounded.pill}"
    padding: "{spacing.xs}"
  text-accent:
    textColor: "{colors.accent-text}"
    typography: "{typography.body-sm}"
  hairline-divider:
    backgroundColor: "{colors.hairline}"
    height: 1px
---

## Overview

这套语言把两个参考站的气质各取一半：**minhpham.design 的"纪念碑式排版"**——超大字号、紧字距、
近乎奢侈的留白、全站只有一个高饱和强调色；**longarcsociety.com 的"纸上编务感"**——暖纸底色、
单色墨黑、中文衬线做标题、细发丝线代替阴影、柔和的淡彩用来给内容分区做标记。

合并后的定位是 **Editorial Minimalism / 纸感编辑式**：读起来像一本排版讲究的册子，而不是一个
SaaS 落地页。它服务于本站的真实内容——SAP 项目复盘、AI 工作流、读书拆解、作品集——这些是
需要"读"的长内容，不是需要"扫"的功能页。

三条不可让渡的原则：

1. **内容即版式**。没有装饰性的图形、光斑、渐变。层级只靠字阶、留白、发丝线三件事建立。
2. **一个强调色**。朱橙 `#EB5939` 只承担"可交互"与"当前态"，全站其余部分保持墨黑 + 纸白。
3. **动效只做反馈**。位移不超过 8px、时长不超过 600ms、只响应 hover/focus/进场，
   **禁止无限循环动画**（呼吸、漂流、跑马灯一律不写）。

刻意**不照搬**的参考特征：minhpham 的字母拆散滚动特效（gimmick，伤可读性）、
其整页暗底（本站是长文阅读场景，暗底会牺牲中文长段落的可读性）、
longarcsociety 的轮播与视频弹层（本站内容形态不同）。

## Colors

纸墨双色打底，淡彩只做"类目标记"，朱橙只做"交互信号"。

- **Primary `#171717`（墨）**：正文、标题、导航当前项。在纸底上对比度 16.3:1（AAA）。
- **Neutral `#F5F4F0`（雾纸）**：全站画布底色。暖白而非纯白，降低长时间阅读的眩光。
- **Surface `#FFFFFF`（纸面）**：仅用于卡片/浮层，与画布只差一档亮度——层次靠发丝线而非明度跳变。
- **Secondary `#6E6F71`（注）**：元信息、说明文字、次级导航。对比度 4.57:1（AA）。**不要用更浅的灰**：
  参考站的 `#77787A` 只有 4.02:1，在中文字形下偏吃力。
- **Tertiary `#EB5939`（朱橙）**：唯一的强调色。**纸底上仅 3.17:1**，因此
  **只允许出现在 ≥24px 的粗体文字、图形标记、下划线、focus ring 上**，绝不做小字正文
  或小号图标填色。放在墨黑块上时对比度 5.57:1，可正常用于文字。
- **Ink-block `#0D0D0D`**：深色块（页脚、首页 Hero 的锚点段落、作品灯箱）。
  与纸白对比 17.7:1。**不做整页暗色主题**——只在局部形成"印刷块"的节奏。
- **Hairline `#D5D5D2`**：1px 分隔线、卡片描边、表格边框。它承担全部层次感，替代阴影。
- **Greige `#B7AB98`**：用于深色块上的次级文字（对 `#0D0D0D` 为 8.6:1），
  呼应参考站那种"旧纸+金属"的暖调。
- **淡彩 `tint-*`**：sky / pink / lilac / mint / butter。只做板块标记——标签底色、
  板块入口左侧的 4px 竖线、Artifact 卡片的角标。**不做大面积背景填充**，一处面积不超过 120×32px。

## Typography

**中文标题用衬线，正文用无衬线**——这是让中文页面显得"讲究"的最短路径：
衬线给标题以刻印感，无衬线保证长段落与界面的清晰。

- **display-xl（76px / 1.05 / -0.03em）**：仅用于首页 Hero 主标题。中文行高必须比西文更紧
  （1.05–1.2），因为汉字本身就是满字身；负字距只在大字号下用，且不超过 -0.03em。
- **display-lg（40px）/ display-md（24px）**：板块标题、文章标题。正文中的 h2 用 display-md，
  不要用 display-lg（会打断阅读节奏）。
- **body-lg（18px / 1.75）**：文章正文与导语。中文正文 1.75 行高是下限——参考站的 1.5 适用于
  西文与短句，直接搬到中文长段落会挤。
- **body-md（16px / 1.75）**：界面文案、卡片描述。
- **body-sm（14px / 1.6）**：元信息、日期、计数。
- **label（Bebas Neue，0.75rem，0.14em 字距，全大写）**：仅用于纯拉丁小标签
  （`PERSONAL INDEX`、`SELECTED`）。Bebas 无中文字形，中文标签必须用 **label-cjk**（无衬线 + 0.22em 字距）。
- **voice（朱雀仿宋 / FangSong，20px / 1.8）**：只用于引言、摘录、书中的句子。
  这是全站唯一"有语气"的字体，用来区分"作者转述"与"作者自己说的话"。

字体栈按参考站的做法：先写最想要的，再退到系统可用字体，最后兜底 generic。
本站不引入 webfont 之外的字体文件时，`Songti SC` / `PingFang SC` 在 macOS、
`MiSans` / `Microsoft YaHei` 在 Windows 上即可成立。

## Layout

**8pt 栅格，但留白按"段"而非"元素"给。**

- **间距刻度**：4 / 8 / 12 / 16 / 24 / 32 / 48 / 64 / 96 / 128 / 160px。组件内部用 ≤24px 档，
  区块之间用 ≥64px 档。参考 minhpham 的做法：区块间距（96–160px）是组件内间距（8–16px）的
  **一个数量级**——这是"高级感"的主要来源，不是靠装饰。
- **三个宽度**：
  - 正文阅读宽度 **720px**（约 34–38 个汉字/行，中文最佳阅读区间）；
  - 列表/卡片网格 **1080px**；
  - 全宽舞台 **1480px**（仅 Hero 与页脚深色块）。
  页面左右留白：`clamp(20px, 5vw, 64px)`。
- **区块节奏**：区块垂直内边距 `clamp(64px, 9vw, 160px)`；首页 Hero 用 `clamp(96px, 14vw, 208px)`。
- **发丝线**：区块之间用 1px `{colors.hairline}` 分隔，不用色块或阴影分割。
  分隔线两端**不留内缩**，直接从容器左边缘到右边缘——这是编辑式版面的标志性动作。

## Elevation & Depth

**默认零阴影。** 层次由三件事表达，优先级从高到低：

1. **发丝线**（1px `{colors.hairline}`）：卡片描边、区块分隔、表格框线。
2. **纸面明度差**：`#F5F4F0` 画布 ↔ `#FFFFFF` 纸面，仅一档，用于卡片与浮层。
3. **反相块**：`#0D0D0D` 墨块，用于页脚与 Hero 锚点段落，形成"印刷块"的重音。

例外只有两处：**作品灯箱**与**移动端抽屉**，允许 `0 24px 64px rgba(13,13,13,0.18)` 的单层阴影。
其余任何地方出现阴影都算违规。

## Shapes

- **图片与作品海报**：直角（`{rounded.none}`），不做圆角裁切——参考站的直角海报是版面语气的关键。
- **卡片**：`{rounded.md}`（20px）。仅用于 Artifact 作品卡与浮层内容，文章列表**不加卡片外框**，
  直接靠发丝线分隔（避免"模板感卡片"）。
- **按钮**：主按钮 `{rounded.pill}`；次级动作用文字链接 + 下划线（`text-underline-offset: 4px`），
  不画按钮框。
- **标签**：`{rounded.pill}`，1px 描边，无填充；需着色时用 12% 透明度的 `tint-*`。
- **禁止**：大圆角（>24px 的卡片）、圆角图片、玻璃拟态、渐变边框。

## Components

- **`site-nav`**：吸顶 64px，纸底，底部 1px 发丝线。当前项用 `nav-link-active`（墨色 + 2px 朱橙下划线，
  下划线距文字 6px）。导航项之间 24px，不做背景高亮块。
- **`hero-title`**：首页唯一的大字号。行高 1.05，最大宽度 960px——中文长标题限制在 2 行内，
  超出即视为文案需精简，而不是缩字号。
- **`hero-lead`**：580px 限宽、18px/1.75、`{colors.secondary}`。**最多两行**。
- **`button-primary`**：墨底纸字、pill、44px 高。全站每屏**最多一个**。
  hover 只改背景到 `{colors.ink-block}`，不位移、不缩放。
- **`section-index`**：板块入口左侧的序号（`01 / 02 / 03`），朱橙，24px 衬线。
  这是全站少数允许用朱橙做文字的地方（≥24px 满足对比度要求）。
- **`article-card`**：无边框、无底色、无阴影。结构是「标签行 → 衬线标题 → 一行摘要 → 元信息」，
  下方 1px 发丝线。hover 时标题出现 2px 朱橙下划线（`text-underline-offset: 6px`），
  **不改变字号、不加阴影、不做卡片浮起**。
- **`artifact-card`**：作品专用。11:13 竖版海报位（直角）+ 下方一行标题与标签，
  卡片本体 `{rounded.md}` 但**海报本身不圆角**。hover：海报 `scale(1.02)`、300ms，
  遮罩从 0 → 6% 墨色，标题下划线出现。**不做旋转、不做倾斜、不做视差**。
- **`tag-pill`**：`#标签` 形式，14px，pill 描边。多个标签之间 8px，换行时行距 8px。
- **`prose-body`**：720px、18px/1.75。段间距 1.4em（比段内行高大一档，形成"段"的呼吸）。
  h2 前留 2.4em、h3 前 1.8em——标题的"上留白大于下留白"是编辑排版的通例。
- **`prose-quote`**：左侧 2px 朱橙竖线 + `voice` 仿宋字体，无引号装饰、无背景色。
- **`toc-link`**：右栏 180px 宽，`{colors.secondary}`；当前小节转墨色 + 左侧 2px 朱橙竖线。
- **`footer-block`**：墨黑整块、纸白文字、上下 96px 内边距。链接默认 `{colors.greige}`，
  hover 转纸白。

## Do's and Don'ts

**Do**

- 用**留白**制造层级：拿不准时，先加大区块间距（96→128px），而不是加装饰。
- 用**发丝线**分隔，且让线贯通容器全宽。
- 中文正文行高 1.75、行宽 720px（约 34–38 字/行）。
- 强调色只出现在三类地方：**可交互元素、当前态、≥24px 的序号/大数字**。
- 动效统一 `cubic-bezier(.45, 0, .15, 1)`；hover 120–200ms，进场 400ms（8px 上移 + 淡入）。
- 深色块只做局部（页脚、Hero 锚点），整页保持纸底。
- 图片直角；海报按 11:13 或 4:3 定框，不裁切成异形。

**Don't**

- ❌ 渐变光斑、aurora、噪点纹理铺满背景（参考站的 noise 只做 3% 透明度点缀，本站一律不用）。
- ❌ 无限循环动画（呼吸/漂浮/跑马灯）、视差滚动、滚动劫持。
- ❌ 卡片套卡片、满屏阴影、玻璃拟态、悬浮放大到 1.05 以上的夸张 hover。
- ❌ 用 `#EB5939` 做小字正文或小图标填色（纸底 3.17:1，不达 AA）——小字强调一律改用
  `accent-text` `#B23A1E`（5.43:1，AA）。判断标准：字号 < 24px 或非常规字重的文字，用 `accent-text`；
  ≥24px 的序号/大数字、下划线、focus ring 用 `#EB5939`。
- ❌ 用 `#77787A` 或更浅的灰做正文级信息（4.02:1，中文下偏吃力）。
- ❌ 中英混排时给中文套 Bebas Neue / 全大写——中文没有小写字形，只会显得生硬。
- ❌ 段间距等于行高（会让长文糊成一块）。
- ❌ 在文章列表用卡片外框 + 阴影（这是"模板感"的主要来源）。

**无障碍底线**

| 组合 | 对比度 | 结论 |
|---|---|---|
| 墨 `#171717` on 雾纸 `#F5F4F0` | 16.29:1 | AAA，正文首选 |
| 注 `#6E6F71` on 雾纸 | 4.57:1 | AA，可用于 14px+ 辅助文字 |
| 纸白 on 墨块 `#0D0D0D` | 17.66:1 | AAA |
| 灰米 `#B7AB98` on 墨块 | 8.60:1 | AAA |
| 朱橙 `#EB5939` on 墨块 | 5.57:1 | AA，可做文字 |
| 朱橙 `#EB5939` on 雾纸 | 3.17:1 | **仅大字号/图形** |
| 深橙 `#B23A1E` on 雾纸 | 5.43:1 | AA，小字强调专用 |
| 发丝线 `#D5D5D2` on 雾纸 | 1.34:1 | 仅装饰线，不可承载信息 |

焦点态统一用 `outline: 2px solid {colors.tertiary}; outline-offset: 3px`，不复用 hover 样式。
