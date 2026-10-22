# admin 融入主程序 & Obsidian 数据填充 · 方案分析

> 定位：回答两个问题——① 怎么把 admin 从「另一个网站」变成主程序的一部分；② 怎么把 Obsidian 知识库的数据灌进 web 页面。
> 依据：`docs/admin-架构设计.md`、`AGENTS.md` 安全铁律、`scripts/publish/` 既有三层防线。
> 原则：**所有方案都不新开防线、不重写判定逻辑、不把 admin 带进生产构建**。

---

## 0. 现状诊断：为什么「感觉分离」

### 0.1 两个端口、两个进程、两套入口

| | 主站 | admin |
|---|---|---|
| 启动 | `npm run dev` → `:4321` | `npm run admin` → `:4322` |
| 形态 | Astro 静态站 | 独立 Node `http.Server` + 独立 SPA |
| 鉴权假设 | 无 | 令牌 + origin 白名单**写死 `:4322`** |

两条命令、两个标签页，这就是「分离感」的直接来源。

### 0.2 三条数据通路，互相不接

| 通路 | 现状 | 断点 |
|---|---|---|
| ① admin 上传 | 拖文件 + 手填 frontmatter → 六态队列 → 落 `src/content/` | 能用，但每篇都要从 vault 手工导出再拖进浏览器，日常不可持续 |
| ② `sync.py` CLI | vault → policy 判定 → 扫描 → 转换 → 落 `.staging/` | **缺最后一跳**：staging 产物不会自动进 `src/content/`；且输出结构 `notes/xxx/index.md` 与 Astro collection 要求的 `<slug>.md` 拍平结构不匹配 |
| ③ 手工拷贝 | `src/content/notes/covey-seven-habits.md`（当前未提交）就是这么来的 | 手改 frontmatter 映射（vault 四字段 → 站点六字段），易错、不过任何防线 |

**结论**：admin「不能直接上传」的不是缺功能，而是三件事——入口分离（0.1）、CLI 断链（通路 ② 的最后一跳）、vault 与 admin 之间没有直达桥（通路 ① 的输入靠手工）。

---

## 1. 方案 A：admin 融入主程序（dev middleware 挂载）

### 1.1 思路

admin 的核心资产是 `handleRequest(req, res, …)`（`tools/admin/server/index.ts:930`）与 `startAdminServer()`（`:1141`）。把「独立建 server」重构为「导出一个可挂载的 handler」，由 Astro dev server 在 `/admin` 前缀下挂载。**一个 `npm run dev`，同时拿到站点和后台**；`npm run admin` 独立模式保留为 fallback。

```
现在：  浏览器 → :4321 站点   |  浏览器 → :4322 admin（独立进程）
改后：  浏览器 → :4321/       站点
              → :4321/admin/  admin（同一进程，同一 origin）
```

### 1.2 具体改动（文件级）

| # | 文件 | 改动 |
|---|---|---|
| A1 | `tools/admin/server/index.ts` | 抽出 `createAdminHandler(options): (req, res) => void`——内部组装 guard / security / wiring 后转调 `handleRequest`。`startAdminServer` 收缩为它的薄封装（`createServer(handler).listen(4322)`），**独立模式行为不变**，`test:admin` 529 项应全绿 |
| A2 | `astro.config.mjs` | 新增 dev-only Vite plugin：`apply: 'serve'`，`configureServer(server)` 内 `server.middlewares.use('/admin', createAdminHandler())`；在 dev 就绪回调里复用 `startupBanner()` 打印令牌。**`build` 不挂载**——admin 仍不进 `dist`（既有验收 `ls dist \| grep -i admin` 保持零命中） |
| A3 | `tools/admin/server/security.ts` | origin 白名单增加 dev 来源（`http://localhost:4321`、`http://127.0.0.1:4321`），或改为从 options 注入「期望源」而非硬编码。环回校验（socket 远端地址）不动——dev server 默认只绑 localhost |
| A4 | `tools/admin/web/` | SPA 用相对路径（`./src/main.ts`、`./admin.css`），挂在 `/admin/` 下天然解析为 `/admin/src/main.ts`，无需改；补一条 `/admin` → `/admin/` 尾斜杠处理（middleware 内 301 或直接渲染） |
| A5 | `docs/admin-使用说明.md` | 启动段改为「`npm run dev` 一把起，令牌在 dev 日志里」；补一条警告：**不要用 `astro dev --host`**（对外开放会突破环回模型） |

### 1.3 为什么不是另外两个选项

| 选项 | 否决理由 |
|---|---|
| Vite proxy 代理到 :4322 | 仍是两个进程两条命令，「融入」只做了一半；且 origin 白名单、尾斜杠、轮询路径全要补丁，收益最小 |
| Astro API 路由（`src/pages/api/`） | `astro build` 会把 API 路由打进 `dist`，直接违反「admin 不进生产构建」的硬验收，且要把 Node 侧代码搬进 Astro 请求上下文，改动面最大 |

### 1.4 安全不变式（改完必须仍成立）

- dev server 只绑 localhost（Astro 默认；`--host` 是显式动作，文档警告）
- 令牌仍只打印到终端，不写文件、不进日志、不回显响应体
- 三层防线复用不变（`defense.py` 子进程，TS 侧零判定逻辑）
- `npm run build` 产物 grep 不到 admin 痕迹

---

## 2. 方案 B：数据填充——两条通路

### 2.1 通路 B1：存量一次性导入（vault → `src/content/`，补上断掉的最后一跳）

新增 `scripts/publish/promote.py`（**只做「落盘映射」，判定/扫描/转换全部复用既有模块，一行不重写**）：

```
publish-manifest.json（人工列清单 + reviewed: true）
   → manifest.load_manifest        （既有）
   → policy.decide                 （既有，deny-by-default）
   → scanner.scan_text             （既有，命中即整体中止）
   → convert.convert_text          （既有，wikilink/图片转换）
   → promote 新增的一步：route → collection 拍平落盘
        /notes/xxx/  → src/content/notes/xxx.md   （对齐 Astro glob id 规则）
        图片          → public/img/<slug>/          （EXIF 剥离复用 exif.py）
```

**必须一起做的前端映射表**（vault frontmatter 四字段 → 站点 schema 六字段，`src/content/README.md` 已定义方向，promote 落地它）：

| vault | 站点 | 说明 |
|---|---|---|
| `created` | `date` | 日期字符串可直接 coerce |
| 文件名/正文 H1 | `title` | |
| `tags` | `tags` | 数组直传 |
| 清单 `type` | `type` | `note/case/life/resume`，由清单决定 |
| — | `summary` | 取正文「摘要」节首段，或清单字段补充 |
| — | `publish` | 恒 `true`（能进 promote 的都已过 policy 放行） |

**执行方式**：先 `--dry-run` 出报告（哪些条目放行/拦截/命中），人工核对后再落盘；落盘后跑 `npm run build` 做 schema 校验兜底。

### 2.2 通路 B2：日常增量（admin 内「从知识库导入」，让后台上传真正可用）

给 admin 加一个导入源，把 `sync.py` 的清单能力装进 admin 的既有队列——**六态状态机、四道校验闸、整批中止语义一张不撤**：

| # | 改动 | 要点 |
|---|---|---|
| B2-1 | server 配置 | 新增 vault 根配置（如环境变量 `ADMIN_VAULT_ROOT`，仅本机读取，不进源码不进日志） |
| B2-2 | `GET /api/vault/candidates` | 扫描 `policy` 公开候选目录（`2_Wiki/概念/个人成长/`、`10_Skill/`）并跑 `decide` 判定，**只返回元数据**（路径/标题/日期/判定原因）——列表阶段不读正文，私有内容连内存都不进 |
| B2-3 | `QueueView` 加「从知识库导入」tab | 勾选候选 → 入队走既有六态（validating→scanning→converting→ready→published）。正文在入队后才读（对齐 `sync.py`「未放行不读源文件」纪律） |
| B2-4 | frontmatter 归一 | 入队时按 §2.1 映射表生成站点 schema frontmatter， EditorView 里可改 |

B2 完成后，日常流程变为：vault 里写 → admin 勾选发布 → 落盘 → `npm run dev` 刷新即见。不再手工拷文件、不再手改 frontmatter。

### 2.3 优先级与预估

| 顺序 | 事项 | 预估 | 价值 |
|---|---|---|---|
| 1 | **B1 promote.py** | 2–3h | 当天把 vault 存量灌进站点，全链路验证 |
| 2 | **方案 A middleware 挂载** | 2–3h | admin 一把启动，消除分离感 |
| 3 | **B2 vault 导入 tab** | 3–4h | 日常新增零手工搬运 |

---

## 3. 验收清单（每步可验证）

**方案 A 改完后：**
```bash
npm run dev                    # 一个进程起两地：:4321/ 站点 + :4321/admin/ 后台，令牌在日志
npm run test:admin             # 529 项不回归
npm run build && ls dist | grep -i admin || echo OK    # 生产无 admin
```

**B1 改完后：**
```bash
C:/Python/Python313/python.exe -m pytest scripts/publish -q          # 126 项不回归
python scripts/publish/promote.py --manifest publish-manifest.json --dry-run   # 先看报告
npm run build                                                          # schema 校验兜底
```

**B2 改完后：** admin 页面出现「从知识库导入」，勾选一篇 `2_Wiki/概念/个人成长/` 下的笔记 → 六态推进 → published → `/notes/<slug>/` 可见。

---

## 4. 一句话总结

**融入**：把 admin server 从独立进程改为 Astro dev 的 middleware（A1–A5），`npm run dev` 一把梭，生产构建零改动。
**数据**：B1 补上 `sync.py` 断掉的「staging → src/content」最后一跳解决存量；B2 给 admin 加 vault 候选列表解决日常增量。两条路都复用既有三层防线，不新增任何绕过通道。
