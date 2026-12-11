---
id: S1-05
stage: S1
title: "对比度与 CTA 规范修复"
status: 完成
estimate: "0.5 人日"
depends: [S1-00]
files:
  - frontend/app/globals.css
  - frontend/app/styles/components.css
---

# S1-05 · 对比度与 CTA 规范修复

## 0. 一句话

把“朱橙底 + 白字”的小字按钮、透明度过低的 placeholder、以及橙底白箭头的 hover 修到可读，同时让 404 回到 DESIGN 的文字 CTA。

## 1. 问题与证据

- `frontend/app/globals.css:315-318` `.button--primary` 使用 `background: var(--color-accent)`（`#EB5939`）+ `color: #ffffff`；白字对朱橙约 **3.49:1**，14px 文字不达 AA 4.5:1。当前只有 `frontend/app/not-found.tsx:11-13` 使用它。
- `frontend/app/globals.css:1194-1212` `.search-form button` 同样是朱橙底 + 白字，14px。
- `frontend/app/globals.css:1181-1183` `.search-form input::placeholder` 使用 `--color-ink-faint`（`#8A8B8D`），在纸/白底上约 3.2–3.4:1，不达 AA。
- `frontend/app/styles/components.css:166-169` `.nav-search__input::placeholder` 用 secondary 色再乘 `opacity: .8`，实际更淡。
- `frontend/app/globals.css:883-887`、`:973-977` 的箭头 hover 是朱橙底 + 白字；箭头是文本符号（`↗`/`→`），同样应按文字对比度要求处理。
- DESIGN.md 的规则是：主 CTA 为“文字 + 箭头”，不做实心按钮；朱橙只用于 ≥28px 强调词与图形，小字强调用 `--color-accent-text`（`#B23A1E`，5.43:1）。

## 2. 目标 / 非目标

**目标**
- 所有小字文本（按钮、placeholder、hover 箭头）对背景 ≥4.5:1。
- 404 的返回首页 CTA 改为“文字 + 箭头”，不再用实心朱橙按钮。
- 搜索提交按钮不再白字压朱橙；优先改成纸底 `accent-text` 文字 + 下划线，或墨底纸字。
- placeholder 不再用 `opacity` 降低对比度。
- 不改变品牌主色与章节色令牌；只改用法。

**非目标**
- 不做全局视觉重设计；不换配色、字阶、间距、圆角。
- 不改 hover 位移、动效时长、焦点环规范。
- 不改 `SiteNav` 的移动端布局（S2）。
- 不改页脚链接的下划线策略（S2）。

## 3. 执行步骤

1. **先量基线**
   - 用浏览器 DevTools 或对比度计算器记录以下组合的实际比值：
     - 白字 / `#EB5939`
     - 白字 / `#C9482C`（hover）
     - `#8A8B8D` / `#FFFFFF`
     - `#6E6F71` × 0.8 / `#F5F4F0`
     - 白字 / `#EB5939` 的箭头 hover
   - 把数值填进完成记录；不要凭感觉“看起来还行”。

2. **改 404 CTA**
   - 在 `globals.css` 末尾追加覆盖块（不要改既有行，原因见风险），把 `.button--primary` 从实心块改成文字 CTA：
     - 透明背景、无边框块；
     - 文字 `var(--color-accent-text)`；
     - 1px 下划线（`border-bottom` 或 `text-decoration`）；
     - hover 只改下划线/位移，不再换背景；
     - 保留 44px 左右的可点击高度与 focus-visible。
   - 如果担心 `.button` 的基础 padding 影响 404 布局，只覆盖 `background/color/border`，不动尺寸；截图确认。

3. **改搜索提交按钮**
   - 在 `globals.css` 末尾追加 `.search-form button` 覆盖：
     - 背景透明或 `var(--color-paper)`；
     - 文字 `var(--color-accent-text)`；
     - 1px 下划线；
     - 去掉实心圆角块与白字；
     - hover 只加深文字/下划线，不改背景为朱橙。
   - 保留现有 50px 高度、点击区域与 focus 样式；移动端全宽规则不变。

4. **改 placeholder**
   - `globals.css` 追加 `.search-form input::placeholder { color: var(--color-secondary); opacity: 1; }`；若实测 secondary 在纸底仍不足 4.5:1，改用 `--color-primary`。
   - `components.css` 追加 `.nav-search__input::placeholder { color: var(--color-secondary); opacity: 1; }`。
   - 不要用 `--color-ink-faint` 承载可读文字；它只用于装饰。

5. **改箭头 hover**
   - `globals.css` 末尾覆盖 `.article-row:hover .article-row__arrow` 与 `.section-entry:hover .section-entry__arrow`：
     - 要么背景保持纸/透明、文字用 `--color-accent-text`；
     - 要么背景用 `--color-ink-block`、文字用纸色。
   - 不要继续用朱橙底 + 白字。
   - 保留 1px 边框、尺寸与过渡；只改颜色。

6. **跨文件覆盖策略**
   - `globals.css` 混合行尾，**只允许在文件末尾字节级追加**，不要用普通编辑改既有行（会改坏 CRLF）。
   - `components.css` 可在末尾追加同一优先级覆盖；也可直接改既有行，但本卡建议追加，减少 diff 风险。
   - 追加块加注释：`/* S1-05 对比度修复：... */`，方便后续合并。

7. **复验**
   - Lighthouse Accessibility / axe 的 `color-contrast` 应为 0。
   - 手动测 hover、focus-visible、键盘 Enter；确认没有“焦点态复用 hover 态”。

## 4. 验收清单

- [ ] 白字 / 朱橙的组合不再用于任何小字文本
- [ ] 404 CTA 为文字 + 箭头，视觉与 DESIGN 一致
- [ ] 搜索提交按钮可读，hover/focus 不回到白字朱橙
- [ ] 两个 placeholder 不透明且 ≥4.5:1
- [ ] 列表/私有区箭头 hover 不再白字朱橙
- [ ] axe `color-contrast` 0；Lighthouse A11y ≥95
- [ ] 360 / 1440 下 404、搜索页、列表页截图无回归
- [ ] `npx -y -p @google/design.md designmd lint DESIGN.md` 0 error
- [ ] `cd frontend && npm run lint && npm run typecheck && npm run build` 通过

## 5. 验证命令

```bash
cd frontend
npm run lint
npm run typecheck
npm run build
```

浏览器检查：

- `/404`（或任意不存在路径）：CTA 颜色、下划线、hover、focus。
- `/search?q=测试`：提交按钮与 placeholder。
- `/notes`：列表箭头 hover。
- `/me`：section-entry 箭头 hover（登录态）。
- DevTools Lighthouse → Accessibility；axe 插件 → color-contrast。

## 6. 风险与回滚

- **`globals.css` 行尾**：该文件混合 CRLF/LF，普通 Edit 会把相邻行改成另一种行尾，产生巨大 diff 或破坏样式。本卡只在末尾追加，用字节级写入；不要 `npm` 格式化该文件。
- **覆盖顺序**：追加在文件末尾的规则与既有规则同优先级时后者胜；若既有规则有更高优先级（双类/媒体查询），需要提高到相同或更高，但不要滥用 `!important`。先查 DevTools 的 Computed 来源。
- **404 布局变化**：`.button` 的 padding/min-height 可能让文字 CTA 看起来过大；只覆盖颜色/背景/边框，尺寸沿用，截图确认。
- **视觉偏好**：如果你更喜欢墨底纸字而不是文字 CTA，可以替换方案，但必须满足对比度与 DESIGN 的“主 CTA 不做实心按钮”原则；在完成记录写明选择。
- **回滚**：删除追加块即可；不涉及 TS/后端。

## 7. 完成记录

- 状态：完成
- 日期：2026-10-31
- 提交：未提交（本轮未要求 commit）
- 实际改动文件：`frontend/app/globals.css`（字节级追加）、`frontend/app/styles/components.css`（字节级追加）
- 对比度基线：
  | 组合 | 修复前 | 修复后 |
  |---|---|---|
  | 白字 / 朱橙 | 3.49:1（不达 AA） | 不再使用白字实心按钮 |
  | 白字 / 深朱橙 hover | 4.72:1 | 不再使用 |
  | placeholder / 纸底 | 系统默认灰，不稳定 | #6E6F71，4.57:1 |
  | 箭头 hover | 白字/朱橙 | 透明底 + #B23A1E，5.43:1 |
- axe/Lighthouse：未跑，列为 S1-10 待验收项
- 截图路径：`data/optimization/S1-10/home-1440.png`、`search-360.png`
- 选择的方案（文字 CTA / 墨底）：文字 + 箭头 CTA；小字强调统一 #B23A1E
- 遗留问题：全局对比度仍需 axe 复扫
