---
title: "合成项目案例：私有条目占位标题"
date: 2026-02-01
type: case
summary: "合成示例条目，publish: false，用于验证私有条目也被迁移且 publish=0。"
tags: ["合成", "占位"]
publish: false
---

这是一篇 **`publish: false`** 的合成示例条目，代表工作/项目类默认私有的内容。

迁移**不过 policy 闸**：存量搬运照原样搬入 D1 并置 publish=0，policy 闸在 M1 的写入路径。

它只用于验证两件事：

- 迁移不因 `publish: false` 而跳过该篇（少搬一篇比多搬一篇更难发现）；
- 快照导出不含该篇（私有内容不进第二个 git 仓，铁律 1）。
