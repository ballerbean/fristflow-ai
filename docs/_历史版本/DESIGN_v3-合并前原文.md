---
version: v3 (alpha)
name: Fristflow Chaptered Editorial · Ambient Edition
description: 在 v2 章节制纸感编辑版面上，叠加「环境互动层」与「在场感」两个可选机制（借鉴 xiaozao-os），并按 UI/UX Pro Max 数据库补齐状态完备性与无障碍硬指标。核心不变：层级靠字阶分工、单一强调色、动效只做从容。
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
  body-lg:
    fontFamily: "\"Noto Sans SC\", \"MiSans\", \"PingFang SC\", -apple-system, \"Segoe UI\", sans-serif"
    fontSize: 1.125rem
    fontWeight: 400
    lineHeight: 1.75
  body-md:
    fontFamily: "\"Noto Sans SC\", \"MiSans\", \"PingFang SC\", -apple-system, \"Segoe UI\", sans-serif"
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.75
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
    fontFamily: "\"Noto Sans SC\", \"MiSans\", sans-serif"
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
---

## v3 改了什么（先读这个）

v2 的骨架**全部保留**：章节制栅格、字阶分工、纸墨配色、发丝线、零阴影、720px 正文、
仿宋引言、章节身份色只做编号。v3 做三件事：

1. **借鉴 xiaozao-os 的两个机制**（学它的机制，不学它的视觉密度）：
   - **环境互动层（ambient layer）**：Hero 区一块极轻的 canvas——纸纹噪点 + 指针微扰。
     它是 xiaozao-os「桌面 OS 活着的感觉」在纸墨语境下的翻译：不是 3D 场景，是"纸在呼吸"。
   - **在场光标（presence cursors）**：xiaozao-os 的多人在线光标，降维成"此刻有几个人在读这一章"——
     匿名、无轨迹、只有色点 + 章节身份色。后端缺席时优雅降级为静态文字（xiaozao-os 的做法照抄）。
2. **按 UI/UX Pro Max 数据库补齐硬指标**：状态完备性（空/加载/错误）、键盘可达性、
   hover/tap 双通道、性能预算。这些是 v2 完全没写的。
3. **动效令牌修正一处偏离**：交互控件反馈从 600ms 收紧到 240ms（数据库 High 项 #8），
   **装饰性位移保留 600ms**（这是本设计语言的"从容"，记录为有意偏离）。

刻意不做：three.js 场景、echarts-gl、整页暗底、逐字飞入——阅读站不是展馆，环境层必须**零负担**。

## Ambient Layer（新增）

**`ambient-layer`**：Hero 背景的可选 canvas，层级 z-index 0，内容层 z-index 1。

- **内容**：两层 simplex noise 生成的纸纹噪点（墨色 `ambient-ink-soft`）+
  一个跟随指针的 8px 柔和墨晕（最大位移 12px、缓动跟随）。仅此两样，**每屏动效元素 ≤2**
  （UX 指南 #7：动效上限 1-2 个元素）。
- **降级链**（照抄 xiaozao-os 的优雅降级策略）：
  `prefers-reduced-motion: reduce` → 静态噪点一帧；移动端 / 触屏 → 静态噪点一帧；
  canvas 不可用 / JS 失败 → 什么都没有（内容默认可见，基础态不设 `opacity:0`）；
  页面不可见（`document.hidden`）→ 暂停渲染循环。
- **性能预算**：canvas 2D（**不用 three.js**——阅读站不需要 WebGL 的成本），
  60fps 但 200ms 节流重算，GPU 合成、不动 DOM；JS 增量 ≤ 12KB gzip；
  `requestIdleCallback` 初始化，LCP 之前**绝不**执行。
- **禁令**：与滚动联动、与内容互动、出现色彩（只许墨色透明度变化）。

## Presence（新增）

**`presence-strip`**：章节标题下方一行的"此刻在读"模块。

- **形态**：`3 个 8px 色点（章节身份色，随机取） + presence-note 文字
  （"此刻 7 人在读"）`。光标**不显示轨迹、不跟随鼠标**——那是展馆的玩法，
  阅读站只保留"有人在"的信号。
- **降级链**：后端不可用 → 该模块**整个不渲染**（不显示"0 人"的空壳）；
  请求失败 → 静默降级，不留错误 UI；数据 30s 轮询一次，无 WebSocket。
- **无障碍**：色点 `aria-hidden`；数字在文字里（"此刻 7 人在读"）；
  数字变化用 `aria-live="off"`（不抢屏）。
- **动效**：色点淡入 240ms；数字变化不做动画（UX 指南 #12：无限动画只许 loading 用；
  人数跳动是数据，不是装饰）。

## States（新增，Pro Max 硬指标）

所有异步区域（搜索、章节列表加载、灯箱、presence）必须四态齐全：

| 状态 | 规范 |
|---|---|
| Loading | **骨架屏**：`skeleton-base` 底 + `skeleton-shimmer` 1.4s 脉冲（唯一允许的循环动画，UX 指南 #12 例外）。骨架形状必须与真实内容布局一致，**禁止转圈 spinner** |
| Empty | 搜索无结果：一句人话（"没找到「××」——换个词试试？"）+ 最近三个章目链接，`secondary` 色。**不做插画**，保持纸感 |
| Error | `state-danger`（`#B23A1E`，白底 5.4:1 AA）一句人话 + 重试按钮（`accent-text` 文字按钮，**点击后立即进入 loading 态并 disabled 防双击**，UX 指南 #32） |
| Success | 列表/内容淡入 240ms，无庆祝动画 |

- **按钮防双击**：所有异步按钮点击后 `disabled` + 文字换"处理中…"，不加载图标。
- **hover/tap 双通道**（UX 指南 #11）：`chapter-item` 的右移 hover 在触屏上**不触发**，
  章目本身整行可点（`<a>` 包裹整行）；搜索框在触屏上聚焦即拉起键盘，无需 hover 前置。

## Interaction & A11y（补齐 v2 缺口）

- **Skip link**：导航前一个"跳到正文"链接（视觉隐藏、Tab 聚焦即现，纸底墨字 pill），
  落点 `#main`。章节制页面导航项多，这是刚需（UX 指南 #45）。
- **键盘**：Tab 顺序 = 视觉顺序；章目、CTA、搜索全部原生 `<a>`/`<button>`，
  不造自定义控件（UX 指南 #41）。`Esc` 关灯箱，焦点归还触发元素。
- **Focus 态**：沿用 v2（`outline: 2px solid {colors.tertiary}; outline-offset: 3px`），
  **补**：focus-visible 才显示（鼠标点击不闪 outline）；墨块上的 focus 色换纸白。
- **对比度**：v2 表格全数保留；新增两项——`state-danger` 5.4:1 AA、
  `presence-note` 12.5px 用 `secondary`（4.57:1，符合 14px 以下下限……**修正：12.5px 用 `primary` 60% 透明即 #6E6F71 同值，压线达标**，若实测不过则升 `#5C5D5F`）。
- **动效闸**：v2 的 `prefers-reduced-motion` 全关策略保留，**补**：ambient layer 与
  presence 淡入也在闸内关闭。

## Motion（v2 令牌修订）

| 令牌 | v2 | v3 | 为什么 |
|---|---|---|---|
| `--dur-hover` | 600ms | **装饰位移保留 600ms**；**控件反馈改 240ms**（新增 `--dur-control`） | UX 指南 #8（High）：微交互 150-300ms；600ms 的 hover 位移是"从容"的表达，但按钮/链接的颜色反馈必须即时 |
| `--ease-snap` | `cubic-bezier(.165,.84,.44,1)` | 不变 | |
| 新增 `--dur-control` | — | `240ms` | 控件（按钮、链接、搜索框）专用 |
| 新增 `--dur-skeleton` | — | `1.4s` | 骨架脉冲专用（唯一循环动画） |

其余四种机制（首屏入场 1.1s + 0.12s 错峰、滚动揭示 view()、页面转场、reduced-motion 闸）
**全部不变**。禁令追加一条：❌ 环境层与 presence 之外出现任何新动效源。

## Performance Budget（新增）

| 指标 | 预算 |
|---|---|
| LCP | < 2.5s（4G 中端机） |
| 首屏 JS | < 200KB gzip（ambient 12KB + presence 4KB 在内） |
| CLS | < 0.05（骨架屏必须占位真实尺寸；章节描述 `min-height: 3.5em` 已保障） |
| 字体 | Noto Serif SC 子集化（用到的字重 + 常用 3500 字），`font-display: swap` |
| ambient 初始化 | `requestIdleCallback`，且 `document.hidden` 暂停 |

## Do's and Don'ts（v3 增补）

**Do**
- 环境层做"纸在呼吸"：墨色透明度 + 指针微晕，**每屏动效元素 ≤2**
- presence 用色点 + 一句话，色点 `aria-hidden`，后端缺席整块不渲染
- 异步区域四态齐全：骨架屏、人话空态、人话错误态、即时反馈
- 控件反馈 240ms；装饰位移 600ms（有意偏离，记录在案）
- 触屏不依赖 hover：章目整行可点、搜索聚焦即用

**Don't**
- ❌ three.js / WebGL / 3D 场景（xiaozao-os 的密度是展馆逻辑，阅读站带不动也不该带）
- ❌ 光标轨迹、鼠标跟随粒子、色彩化环境层
- ❌ presence 显示"0 人"、显示错误态空壳
- ❌ spinner 转圈（一律骨架屏）；❌ 人数数字跳动画
- ❌ 触屏上只有 hover 才能触达的功能
- ❌ v2 的禁令全部继续有效（无限循环装饰动画、视差、滚动劫持、逐字飞入、transition: all、章节色铺背景）

## 无障碍底线（v3 全表）

| 组合 | 对比度 | 结论 |
|---|---|---|
| 墨 `#171717` on 雾纸 | 16.29:1 | AAA，正文首选 |
| 注 `#6E6F71` on 雾纸 | 4.57:1 | AA，14px+ 辅助文字（12.5px presence 文字压线，慎用或升 `#5C5D5F`） |
| accent-text `#B23A1E` on 雾纸 | 5.43:1 | AA，小字强调专用 |
| 朱橙 `#EB5939` on 雾纸 | 3.17:1 | **仅 ≥24px 粗体 / 图形** |
| 纸白 on 墨块 `#0D0D0D` | 17.66:1 | AAA |
| 灰米 `#B7AB98` on 墨块 | 8.60:1 | AAA |
| 章节色 on 雾纸 | 1.96–2.63:1 | **仅装饰编号，`aria-hidden`** |
| state-danger on 雾纸 | 5.43:1 | AA，错误文案专用 |

## 版本说明（v2 → v3）

v2 全文继续有效；本节只列增量。

| 维度 | v2 | v3 | 为什么 |
|---|---|---|---|
| 环境层 | 无 | Hero 极轻 canvas（纸纹噪点 + 指针微晕，全降级链） | 借鉴 xiaozao-os"界面活着"的机制，翻译成纸墨语言 |
| 在场感 | 无 | 章节内"此刻 N 人在读"（色点 + 文字，优雅降级） | xiaozao-os 多人光标的阅读站降维版 |
| 状态完备 | 未覆盖 | 四态规范 + 骨架屏 + 防双击 + hover/tap 双通道 | UI/UX Pro Max UX 数据库 High 项（#10/#11/#32） |
| 键盘/焦点 | 部分 | 补 skip link、focus-visible、Esc 灯箱 | UX 指南 #28/#41/#45 |
| 动效时长 | 全 600ms | 控件 240ms / 装饰 600ms 分轨 | UX 指南 #8（High），"从容"保留在装饰层 |
| 性能预算 | 未覆盖 | LCP/JS/CLS/字体子集化/ambient 预算 | 环境层引入必须有硬预算兜底 |
| 保留 | 章节制、字阶分工、纸墨配色、发丝线、零阴影、720px、仿宋引言 | 全部保留 | v2 已验证是对的 |
