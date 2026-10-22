---
type: project
created: 2026-10-13
status: draft
source: "[[需求文档]]、[[设计文档]]、[[三层防线验证]]"
priority: P1
tags: [项目, my-site, admin, 架构设计, 本地工具, 威胁模型]
related: ["[[设计文档]]", "[[三层防线验证]]", "[[上线检查清单]]", "[[敏感词规则]]", "[[代码规范]]"]
---

# admin 数据上传管理端 架构设计

> **文档定位**：本文是 admin 上传管理端（M2 里程碑）的**唯一设计依据**。A02–A13 全部任务的类型、协议、状态机、安全落点、复用边界均以本文为准；实现若与本文冲突，先改本文再改代码。
> **文档状态**：方案草案，待技术评审
> **依据**：`AGENTS.md` 安全铁律（不可协商）、`docs/设计文档.md`（威胁模型 TM-001~TM-012）、`docs/三层防线验证.md`（既有管线复用契约）
> **本版范围**：**纯设计文档，不含任何代码**。不新增 npm 依赖，不改写 `AGENTS.md`。

## 0. 一句话定位

admin 是一个**只在本机运行、只绑环回地址、不进入生产构建**的本地内容上传管理端：把「往站点仓库塞内容」这件事从手工 CLI 变成有队列、有进度、有校验、有审计的可视化工具——但**发布判定权仍在既有 `scripts/publish/` 三层防线手里**，admin 只是它的一个受控前端。

## 1. 设计约束（不可协商，源自 AGENTS.md 与设计文档）

| # | 约束 | 落点 | 依据 |
|---|---|---|---|
| C1 | 私有内容必须在同步阶段被拦下，**不落盘站点仓库** | pipeline 复用 `policy`/`scanner`，临时区 `.staging/` 被 gitignore | AGENTS.md 铁律 1 |
| C2 | deny-by-default：只有显式列入清单且 `reviewed: true` 才可发布 | 复用 `manifest.ALLOWED_TYPES` + `policy.decide` | 铁律 2 |
| C3 | 工作/项目内容默认私有，逐篇人工放行 | `policy` 目录默认值表 | 铁律 3 |
| C4 | 测试一律合成数据，禁止真实工作内容进 fixture | A08/A13 fixture 全合成 + canary | 铁律 4 |
| C5 | token 只进密钥库/终端，不进源码、不进日志 | `auth.ts` 启动打印、`audit.ts` 脱敏 | 铁律 5 |
| C6 | 图片按文章过滤复制，未发布文章的图片不得进站点 | `convert` 的 `image_map` 只收已放行引用 | 铁律 6 |
| C7 | admin **不得成为绕过 deny-by-default 的通道** | 上传≠发布：落 staging ≠ 落 `src/content/` | 铁律 7 |

**核心安全立场**：admin 把「私有内容泄露」这一 TM-001（critical）风险的唯一防线，从「同步脚本」**前移**到「浏览器 → 本机服务」这一段，但**不新增任何绕过同步层的路径**。admin 接收的文件先落 `.staging/incoming/`（已 gitignore），只有走完 pipeline 的项才写 `src/content/`。

## 2. 架构总览

### 2.1 形态

- **本地优先**：`tools/admin/` 是站点仓库内的**独立子应用**，与 Astro 站点（`src/`）物理隔离。
- **仅环回**：server 只绑 `127.0.0.1:4322`，非环回来源一律拒绝（校验 socket 远端地址，不只校验 `Host` 头）。
- **零生产引用**：`src/pages/` 与 `astro.config.mjs` **不引用** `tools/admin/`，`npm run build` 产物（`dist/`）中不含 admin。验收命令：`ls dist | grep -i admin || echo OK`。
- **不进公网**：admin 是本地工具，**不得部署到公网**；公网部署属另一次设计变更，须重新威胁建模。

### 2.2 三层模块划分

```mermaid
flowchart TD
    subgraph WEB["web/ 浏览器前端（无 Node 权限）"]
        W1["LoginView 登录页"]
        W2["UploadQueueView 拖拽区+队列"]
        W3["EditorView frontmatter 编辑+预览"]
        W4["ProgressBar / 状态投影"]
    end

    subgraph SRV["server/ 本机服务（127.0.0.1:4322）"]
        S0["index.ts 入口+中间件链"]
        S1["auth.ts 令牌鉴权"]
        S2["security.ts CSRF/同源/限流"]
        S3["upload.ts 接收+净化+落盘"]
        S4["validate.ts 四道校验闸"]
        S5["queue.ts 六态状态机"]
        S6["pipeline.ts 复用三层防线"]
        S7["audit.ts 审计日志（脱敏）"]
    end

    subgraph SH["shared/ 共享契约（纯类型，零运行时）"]
        H1["types.ts 领域类型+枚举"]
        H2["protocol.ts API 路由与请求/响应契约"]
    end

    subgraph EXT["外部（只读/被复用）"]
        E1["scripts/publish/ 三层防线（Python）"]
        E2["src/content.config.ts schema"]
        E3["src/components/ContentCard.astro"]
    end

    WEB -->|"HTTP JSON（唯一通道）"| SRV
    WEB -.->|"import 类型"| SH
    SRV -.->|"import 类型"| SH
    SRV -->|"import 复用"| E1
    SRV -.->|"对齐字段"| E2
    WEB -.->|"预览复用"| E3
```

### 2.3 各层职责

| 层 | 目录 | 职责 | 运行环境 | 可依赖 |
|---|---|---|---|---|
| **shared/** | `tools/admin/shared/` | 领域类型（`UploadTask`/`QueueState`/`ProgressEvent`/`Stage`/`ErrorCode`）、API 协议契约 | 无（纯类型，编译期擦除） | 无（最底层） |
| **server/** | `tools/admin/server/` | 鉴权、安全中间件、上传接收、文件校验、队列状态机、pipeline 编排、审计 | Node（本机） | `shared/` + `scripts/publish/`（复用） |
| **web/** | `tools/admin/web/` | 登录、上传队列 UI、进度投影、frontmatter 编辑与预览 | 浏览器 | `shared/` + `src/components/ContentCard.astro`（仅预览） |

### 2.4 禁止跨层 import（铁律）

依赖方向**单向向下**：`web → shared ← server`，且 `web ⊥ server`。

| 源 → 目标 | 允许？ | 说明 |
|---|---|---|
| `web/` → `shared/` | ✅ | 共享类型/协议，唯一合法方向 |
| `server/` → `shared/` | ✅ | 共享类型/协议，唯一合法方向 |
| `web/` → `server/` | ❌ **禁止** | 前端**不得** import 任何服务端模块；二者**只通过 HTTP JSON 通信** |
| `server/` → `web/` | ❌ **禁止** | 服务端不得 import 前端代码 |
| `shared/` → `server/` 或 `web/` | ❌ **禁止** | shared 是最底层，只被依赖、不依赖任何层；否则形成环 |
| `server/` → `src/`（站点） | ❌ **禁止** | 服务端不得 import 站点业务模块（A03/A05/A07 硬约束） |
| `web/` → `src/`（站点） | ⚠️ **单一例外** | 仅允许复用 `src/components/ContentCard.astro` 做预览（A11），**不得** import 其它站点业务组件 |
| `server/` → `scripts/publish/` | ✅ **必须** | 这是核心复用关系（见 §6），import 复用而非复制重写 |

**为什么 web ⊥ server**：若前端能直接 import 服务端代码，就等于把「鉴权/校验/状态机」搬到浏览器里——那是**可被用户篡改的**。状态机与鉴权必须是服务端唯一真相源（A07），前端只做投影（A10）。跨层 import 会让这条边界名存实亡。

## 3. 上传队列状态机（六态）

### 3.1 状态定义

| 状态 | 含义 | 服务端动作 |
|---|---|---|
| `pending` | 已入队，等待处理 | 占用队列槽位 |
| `validating` | 执行 A08 四道校验闸 | 扩展名/魔数/大小/EXIF |
| `scanning` | 执行 `scanner.scan_text` 敏感扫描 | 命中即整批中止 |
| `converting` | 执行 `convert.convert_text` 语法转换 | 未放行 wikilink 报错 |
| `ready` | 全部通过，可发布 | 等待人工确认落盘 |
| `published` | 已落盘 `src/content/` + `public/img/` | **终态** |

**状态图**：

```mermaid
stateDiagram-v2
    [*] --> pending: 入队
    pending --> validating: 开始校验
    validating --> scanning: 校验通过
    scanning --> converting: 扫描无命中
    converting --> ready: 转换无错误
    ready --> published: 落盘 src/content
    pending --> failed
    validating --> failed
    scanning --> failed
    converting --> failed
    ready --> failed: 落盘失败
    failed --> pending: 重试
    published --> [*]
    failed --> [*]: 丢弃
```

### 3.2 全部合法迁移（11 条）

| # | 迁移 | 触发条件 |
|---|---|---|
| 1 | `pending → validating` | 调度器取出队列项 |
| 2 | `validating → scanning` | 四道闸全过（扩展名/魔数/大小/EXIF） |
| 3 | `scanning → converting` | `scanner` 零命中 |
| 4 | `converting → ready` | `convert` 无 errors |
| 5 | `ready → published` | 人工确认，落盘 `src/content/` + `public/img/` |
| 6 | `pending → failed` | 取消（入队后立即取消） |
| 7 | `validating → failed` | `E_TYPE`/`E_SIZE`/`E_MAGIC` |
| 8 | `scanning → failed` | `E_SCAN`（命中，整批中止） |
| 9 | `converting → failed` | `E_CONVERT`（未放行 wikilink） |
| 10 | `ready → failed` | 落盘 IO 失败 |
| 11 | `failed → pending` | 重试（reset） |

> **整批中止语义**：`scanning` 阶段命中敏感词时，**不是**把命中篇标 `failed`、其余继续——而是**整个队列批次中止**（对齐 `sync.py` 的「命中即整体中止」，退出码 2）。这是为了防止「部分发布」产出残缺但看似正常的站点。

### 3.3 全部非法迁移（25 条，显式拒绝）

6 状态两两组合共 **36 格**；合法 11 条，**非法 25 条**。非法迁移**必须显式拒绝**（`E_STATE`），不允许静默接受（A07 硬约束）。

| 类别 | 非法迁移 | 数量 |
|---|---|---|
| **A. 自环** | `X → X`（pending/validating/scanning/converting/ready/published 各 1） | 6 |
| **B. 跳步（skip）** | `pending→scanning`、`pending→converting`、`pending→ready`、`pending→published`、`validating→converting`、`validating→ready`、`validating→published`、`scanning→ready`、`scanning→published`、`converting→published` | 10 |
| **C. 逆流/回退（reverse）** | `validating→pending`、`scanning→validating`、`converting→scanning`、`ready→converting`、`published→ready` | 5 |
| **D. 终态越界（published 无出边）** | `published→pending`、`published→validating`、`published→scanning`、`published→converting`、`published→ready`、`published→failed` | 6 |
| | **合计** | **25** |

**关键判定**：

- **`published` 是终态**，**无任何合法出边**。已发布内容的撤销**不是状态迁移**，而是 A12 的**独立撤回通道**（从 `src/content/` 与 `public/img/` 移除文件）——因为发布已把内容写进 git 可见目录，回退必须走 git + 撤回流程，而不是改队列状态。
- **`failed` 只有一条合法出边**：`failed → pending`（重试）。`failed → validating/scanning/converting/ready/published` 全部非法。
- **回退只能经 `failed` 中转**：想从 `converting` 退回 `scanning` 不合法；合法路径是 `converting → failed → pending → validating → scanning`。

### 3.4 队列操作合法性（状态迁移之外的两种操作）

| 操作 | 允许的状态 | 效果 | 禁止 |
|---|---|---|---|
| **取消（cancel）** | `pending`/`validating`/`scanning`/`converting`（即 `ready` 之前） | 出队删除 + **临时文件零残留**（A07 单测断言目录为空） | `ready`/`published` 取消（内容已就绪，改用 A12 撤回）；`failed` 取消（应走重试或丢弃） |
| **重试（retry）** | 仅 `failed` | 重置为 `pending` | 非 `failed` 状态重试 |

> **取消不是第七个状态**：取消是「出队删除」操作，不在六态图内。六态严格保持 `pending/validating/scanning/converting/ready/published` + `failed`。

### 3.5 有界与崩溃恢复

- **有界**：默认并发 2、队列总量上限 20；超限拒绝入队（`E_QUEUE_FULL`）。
- **单次请求**：文件数 ≤ 5（A05 请求级限制）。
- **服务端为唯一真相源**：内存 Map + 可选 `.staging/queue.json` 持久化用于崩溃恢复；前端只做投影，不维护第二份状态。

## 4. 核心功能拆解

> 四类功能域（身份认证 / 上传队列 / 进度反馈 / 文件校验）+ 错误处理（横切关注点）。

### 4.1 身份认证

| 项 | 设计 |
|---|---|
| 模型 | 本地单用户令牌（`auth.ts`） |
| 令牌来源 | 服务启动时**生成随机 token 并打印到终端**；**不写任何文件**、**不进日志** |
| 传输 | 前端存 `sessionStorage`（**禁止 localStorage**，缩小泄露窗口），每次请求带 `Authorization` |
| 失败 | 无 token / 错 token → `401`（`E_AUTH`），**响应体不回显 token** |
| 锁定 | 连续 5 次失败锁定 15 分钟（单测用**注入时钟**验证，不用 sleep） |
| 环回 | 非环回来源一律拒绝（校验 socket 远端地址） |

### 4.2 上传队列

| 项 | 设计 |
|---|---|
| 入队 | `POST /api/upload` → 净化文件名 → UUID 重命名 → 落 `.staging/incoming/` → 入队 `pending` |
| 状态机 | 见 §3；服务端唯一真相源，前端投影 |
| 并发 | 默认 2，可配 |
| 上限 | 队列 ≤ 20（`E_QUEUE_FULL`），单请求 ≤ 5 文件 |
| 崩溃恢复 | `.staging/queue.json` 快照；重启后按快照恢复（`published` 不回滚） |
| 取消/重试 | 见 §3.4 |

### 4.3 进度反馈

| 项 | 设计 |
|---|---|
| 契约 | `ProgressEvent = { id, stage, percent, message }`（A02 定义） |
| `message` 约束 | **必须是脱敏文本，绝不含敏感原文**（扫描命中只出规则 id + 行号 + 计数） |
| 通道 | 服务端轮询 `GET /api/queue` 或推送；前端**只做投影**，不本地维护第二份状态 |
| UI | 每个 stage 一个进度段；`prefers-reduced-motion` 受尊重 |

### 4.4 文件校验（A08 四道闸，对应 TM-008）

| 闸 | 规则 | 失败码 |
|---|---|---|
| 闸一 扩展名白名单 | 仅 `png`/`jpg`/`webp`/`pdf`/`md` | `E_TYPE` |
| 闸二 魔数校验 | 读文件头字节比对真实类型；**伪造魔数必拦**（`.png` 实为 ZIP/ELF） | `E_MAGIC` |
| 闸三 大小限制 | 图 ≤2MB、PDF ≤10MB、MD ≤512KB，分段生效 | `E_SIZE` |
| 闸四 EXIF 剥离 | 含 GPS 的合成图必须剥离定位元数据；**剥离前原图不得进 `public/`** | —（剥离失败即 `failed`） |

> 校验失败**只返回错误码 + 分类，不返回文件内容**。

### 4.5 错误处理（横切）

| 项 | 设计 |
|---|---|
| 错误码 | `E_AUTH`/`E_CSRF`/`E_TYPE`/`E_SIZE`/`E_MAGIC`/`E_POLICY`/`E_SCAN`/`E_CONVERT`（+`E_QUEUE_FULL`/`E_STATE`） |
| 传播 | 服务端 `ApiError{ code, category, message }`；`message` **脱敏** |
| 前端 | 失败项**只显示脱敏原因**（错误码 + 分类），**绝不显示敏感原文** |
| 整批中止 | `E_SCAN` 命中 → 整批中止，非单条失败（见 §3.2 注） |
| 审计 | 每次失败写 `audit.ts`：时间/操作类型/路由/错误码/计数，**脱敏** |

## 5. 七项安全防护的具体落点

| # | 防护 | 具体落点 | 实现文件 | 关联威胁 |
|---|---|---|---|---|
| 1 | **CSRF** | 登录成功后下发一次性 token；所有写操作（POST/PUT/DELETE）必须携带，缺失/复用/过期 → `403`（`E_CSRF`） | `server/security.ts` | TM-009 |
| 2 | **类型白名单 + 魔数** | 扩展名白名单（闸一）+ 文件头字节魔数比对（闸二），**不接受「扩展名匹配即通过」** | `server/validate.ts` | TM-001 |
| 3 | **大小限制** | 请求体 ≤32MB（超限拒绝而非写一半）；分段：图 ≤2MB、PDF ≤10MB、MD ≤512KB | `server/upload.ts` + `server/validate.ts` | TM-001 |
| 4 | **访问鉴权** | 仅绑 `127.0.0.1`；非环回来源拒绝（校验 socket 远端地址）；无 token → `401` | `server/auth.ts` + `server/index.ts` | TM-005 |
| 5 | **路径穿越** | 文件名净化拒绝 `..`/盘符（`C:`）/控制字符/超长名（>100）/空名；**UUID 重命名落盘**，原名只存元数据 | `server/upload.ts` | TM-001 |
| 6 | **私有内容** | pipeline 复用 `policy.decide`（目录默认私有）+ `scanner.scan_text`（命中即中止）；临时区 `.staging/` 被 gitignore | `server/pipeline.ts` → `scripts/publish/` | TM-001、TM-003 |
| 7 | **日志脱敏** | 审计日志只记录 时间/操作类型/条目路由/错误码/计数；**绝不记录** token、文件内容、敏感原文、命中片段 | `server/audit.ts` | TM-001、TM-010 |

**同源强校验**（配合 #1）：`Origin`/`Referer` 必须是 `http://127.0.0.1:4322`（或 `localhost:4322`），缺失或跨源 → `403`。

**限流**（配合 #1/#4）：单 IP 超频 → `429`；按端点分级（读宽、写严、登录最严），默认写操作 60 次/分钟。

## 6. 与既有三层防线的复用关系（核心）

### 6.1 复用原则：import 复用，禁止复制重写

> **铁律**：三层防线已有 **126 项 pytest 覆盖**。复制逻辑会立刻造成两份实现漂移——一份修了、另一份没修，就是下一次泄露的种子。**必须 import 复用**。

### 6.2 复用契约（对齐既有模块签名）

| 防线 | 既有模块 | 复用入口 | admin 侧调用点 |
|---|---|---|---|
| ① 同步层 | `scripts/publish/policy.py` | `decide(source_rel_path, front_matter) -> Decision(allowed, reason)` | `pipeline.ts` 判定放行 |
| ② 扫描层 | `scripts/publish/scanner.py` | `load_rules()` + `scan_text(text, rules) -> list[Finding]`；退出码 `EXIT_FINDINGS=2` | `pipeline.ts` 敏感扫描 |
| ③ 转换层 | `scripts/publish/convert.py` | `convert_text(text, route_map, image_map) -> ConvertResult(text, errors)` | `pipeline.ts` 语法转换 |
| 清单 | `scripts/publish/manifest.py` | `load_manifest(path) -> list[ManifestItem]`；`ALLOWED_TYPES={note,case,life,resume}` | `pipeline.ts` 读清单 |
| 编排 | `scripts/publish/sync.py` | 读清单→放行判定→读源+扫描→转换→落盘 staging；退出码 `0`/`2`/`1` | `pipeline.ts` 参照编排 |

### 6.3 复用方式：import vs 子进程

| 方式 | 优点 | 缺点 | 结论 |
|---|---|---|---|
| **Python import**（`from scripts.publish import policy`） | 零序列化开销；可直接断言中间对象 | 要求 admin 与管线**同进程同解释器**——但 admin 是 Node 服务，跨语言无法直接 import | ❌ 跨语言不可行 |
| **子进程调用**（`python scripts/publish/sync.py …` 或按步调用单模块 CLI） | 语言无关；**复用同一份已验证的代码与测试**；管线升级自动生效 | 需解析 stdout/退出码；有进程启动开销 | ✅ **采用** |

**选择与理由**：admin server 是 Node（TypeScript），三层防线是 Python——**跨语言**。因此「import 复用」的落地形态是**子进程调用既有 Python 模块**（复用同一份源码，不是重写一份 TS 版）。这满足 A09 的核心铁律：**复用的是既有 Python 文件本身**，而非复制其逻辑到 TS。

- `policy`/`scanner`/`convert` 各自的 CLI 入口（`scanner.py` 已有 `main()`）或 `sync.py` 整链编排二选一。
- **退出码契约**：`0`=成功、`2`=敏感命中（整批中止）、`1`=用法/清单/源文件错误——admin 据此映射 `ErrorCode`（`2 → E_SCAN`，`1 → E_POLICY`/`E_CONVERT`）。
- **禁止**：在 TS 里重写 `decide`/`scan_text`/`convert_text` 的任何一行逻辑。

### 6.4 复用边界（admin 做什么 / 不做什么）

| admin **做** | admin **不做**（交给既有管线） |
|---|---|
| 接收文件、净化文件名、落 staging | 判定放行（`policy` 的职责） |
| 校验扩展名/魔数/大小/EXIF（A08，**新增能力**） | 敏感词扫描（`scanner` 的职责） |
| 编排调用顺序、映射退出码、投影进度 | wikilink/图片转换（`convert` 的职责） |
| 落盘 `src/content/` + `public/img/`（仅 `published`） | 决定「哪些目录默认私有」（`policy` 的职责） |

> **A08 的 EXIF 剥离是 admin 新增能力**（既有管线无此逻辑，见上线检查清单第 4 条「当前状态：未实现」）。这是唯一一处 admin 承担的新安全逻辑，且必须在**写 `public/` 之前**完成。

### 6.5 回归约束

任何 admin 任务完成后，必须验证既有管线未被改坏：

```bash
C:/Python/Python313/python.exe -m pytest scripts/publish -q    # 必须仍是 126 passed
```

## 7. 数据流图

```mermaid
flowchart LR
    B["浏览器<br/>web/"] -->|"HTTP JSON + token + CSRF"| S["server<br/>127.0.0.1:4322"]
    S -->|"① 接收+净化+UUID重命名"| INC[".staging/incoming/<br/>（gitignore，私有内容不落盘）"]
    INC -->|"② validating"| V["validate.ts<br/>扩展名/魔数/大小/EXIF"]
    V -->|"③ scanning"| P["pipeline.ts<br/>子进程调用 scripts/publish/"]
    P -->|"policy.decide 放行判定"| PY1["policy.py"]
    P -->|"scanner.scan_text 敏感扫描"| PY2["scanner.py"]
    P -->|"convert.convert_text 语法转换"| PY3["convert.py"]
    V -->|"通过"| READY["ready"]
    P -->|"零命中+无错误"| READY
    READY -->|"④ published 落盘"| OUT1["src/content/&lt;collection&gt;/<br/>（唯一真相源）"]
    READY -->|"④ published 落盘"| OUT2["public/img/&lt;slug&gt;/<br/>（EXIF 已剥离）"]
    INC -.->|"取消/failed"| GC["临时文件清理<br/>零残留"]
    PY2 -.->|"命中(退出码2)"| ABORT["整批中止<br/>不写任何内容文件"]

    style INC fill:#fff3cd
    style ABORT fill:#f8d7da
    style OUT1 fill:#d4edda
    style OUT2 fill:#d4edda
```

**数据流五步**：

1. **浏览器 → server :4322**：`multipart` 上传 + `Authorization` token + CSRF token；同源校验。
2. **server → `.staging/incoming/`**：文件名净化 + UUID 重命名落盘；**此目录被 `.gitignore` 覆盖**（验收：`git check-ignore -v .staging/incoming/test.bin` 必须命中）。
3. **staging → pipeline**：依次 `validating`（A08 四闸）→ `scanning`（`scanner`）→ `converting`（`convert`）；**任一步失败即该批中止**。
4. **ready → `src/content/` + `public/img/`**：仅 `published` 才落盘；图片**按已放行文章过滤复制**（铁律 6），EXIF 已剥离。
5. **异常路径**：取消/`failed` → 清理 `.staging/incoming/` 临时文件（零残留）；`scanner` 命中 → 整批中止，**不写任何内容文件**。

## 8. 错误码表（对齐 A02 契约）

| 错误码 | 含义 | 触发点 | HTTP |
|---|---|---|---|
| `E_AUTH` | 无/错 token | `auth.ts` | 401 |
| `E_CSRF` | CSRF/同源校验失败 | `security.ts` | 403 |
| `E_TYPE` | 扩展名不在白名单 | `validate.ts` 闸一 | 400 |
| `E_SIZE` | 超大小限制 | `validate.ts` 闸三 | 413 |
| `E_MAGIC` | 魔数与扩展名不符 | `validate.ts` 闸二 | 400 |
| `E_POLICY` | `policy.decide` 拒绝（私有目录） | `pipeline.ts` | 403 |
| `E_SCAN` | `scanner` 命中（整批中止） | `pipeline.ts` | 422 |
| `E_CONVERT` | `convert` 未放行 wikilink | `pipeline.ts` | 422 |
| `E_QUEUE_FULL` | 队列超 20 项 | `queue.ts` | 429 |
| `E_STATE` | 非法状态迁移 | `queue.ts` | 409 |

> 错误码枚举必须与 A02 `shared/types.ts` 一致；本文为权威来源，A02 从其对齐。

## 9. 与后续任务（A02–A13）的映射

| 任务 | 消费本文的哪一节 |
|---|---|
| A02 类型与协议 | §3 状态机、§8 错误码、§4.3 `ProgressEvent` |
| A03 服务骨架+鉴权 | §2.4 禁止跨层 import、§4.1 认证、§5 防护 4 |
| A04 前端骨架+登录 | §2.4（web⊥server）、§4.1 token 存 `sessionStorage` |
| A05 上传接收 | §5 防护 3/5、§7 数据流 2、`.staging/incoming/` gitignore |
| A06 CSRF/同源/限流 | §5 防护 1、§5 同源强校验、限流分级 |
| A07 队列状态机 | §3 全节（11 合法 + 25 非法 + 取消/重试 + 有界） |
| A08 文件校验四闸 | §4.4、§6.4（EXIF 是 admin 新增能力） |
| A09 复用三层防线 | §6 全节（子进程复用 + 退出码映射） |
| A10 队列 UI | §3.4（按钮置灰规则）、§4.3（只做投影） |
| A11 frontmatter 编辑器 | §2.4 单一例外（复用 ContentCard）、`ALLOWED_TYPES` |
| A12 审计+撤回 | §3.3（published 终态，撤回是独立通道）、§5 防护 7 |
| A13 E2E+使用文档 | §3（成功+失败路径）、§1 约束、§9 安全边界声明 |

## 10. 开放问题

| # | 问题 | 影响 | 待定 |
|---|---|---|---|
| ~~Q1~~ | ~~pipeline 用 `sync.py` 整链子进程，还是逐步调用 `policy`/`scanner`/`convert` 单模块 CLI？~~ | ~~进度粒度~~ | **A09 已决定：逐步调用**（见 §6.3.1） |
| Q2 | 进度反馈用轮询还是 SSE/WebSocket？ | 前端复杂度与实时性 | A10 决定 |
| ~~Q3~~ | ~~`.staging/queue.json` 崩溃恢复的原子写策略~~ | ~~恢复一致性~~ | **A07 已决定：临时文件 + rename 原子替换** |
| Q4 | EXIF 剥离是否引入第三方库（需评估是否违反「不新增依赖」） | 依赖策略 | A08 决定 |

### 6.3.1 Q1 的答案：逐步调用，不用 `sync.py` 整链（A09 落地）

**结论**：pipeline 逐步调用三个防线模块，**不**跑 `sync.py` 整链。

**理由**（按权重排序）：

1. **进度粒度**。`sync.py` 是「读清单 → 判定 → 扫描 → 转换 → 落盘」的**一条命令**，
   对 admin 而言只有「开始 / 结束」两个可观测点。而队列状态机
   （§3）要求每项在 `scanning`、`converting` 之间有真实的状态驻留与投影——
   用整链就等于把三个阶段压成一个黑盒，`ProgressEvent` 只能造假。
2. **清单语义不匹配**。`sync.py` 的第一步是 `load_manifest()`，
   即「只发布清单里列明且 `reviewed: true` 的条目」。admin 的队列项
   是刚上传的文件，**天然不在清单里**（清单是发布门，不是上传门）。
   让 `sync.py` 去读一份不含当前条目的清单，要么报错、要么需要临时造清单——
   两者都是在复用边界上打补丁。
3. **落盘职责冲突**。`sync.py` 的第 ⑤ 步是「全部通过后才写 staging」。
   admin 的落盘时机是 `published`（A12），且目标目录是 `src/content/`
   而非 staging。复用整链就要把它的落盘步骤整体绕开，剩下的只有前三步。

**落地形态**（A09 已实现，见 `tools/admin/server/pipeline.ts` 与
`tools/admin/server/defense.py`）：

```
web/  →  server/pipeline.ts  ──spawn──▶  defense.py --step <policy|scan|convert>
                                          │  import policy / scanner / convert / sync
                                          ▼
                                   scripts/publish/（既有源码，未改动）
```

- **TS 侧（pipeline.ts）**：语言桥 + 参数装配 + 结果翻译 + 脱敏出口 + 整批中止。
- **Python 侧（defense.py）**：`import` 既有模块并调用其既有函数，
  只做 unpack/pack，**不含任何判定、扫描或转换逻辑**。
- **入参一律走 stdin JSON**，不经命令行参数——命令行参数在 Windows 上会进
  进程列表（`tasklist` / `wmic` 可读），front matter 与正文都可能含敏感键值。
- **退出码契约**：`0` 步骤执行完毕（结果在 body 里，含 `allowed=false` /
  `findings` 非空）；`2` 仅 scan——有命中（与 `scanner.py` 的
  `EXIT_FINDINGS` 一致）；`1` 无法执行（入参非法、文件读不到、模块异常）。

**代价与接受理由**：每次调用有一次约 30–80ms 的解释器启动开销
（实测 policy 约 90ms/次）。对「本地单人、每批 ≤ 20 项」的量级，
一次发布多花不到 2 秒，换来的是：改 `rules.json` 立即生效、改
`policy.py` 的目录默认值表立即生效，且**不需要在两处之间同步逻辑**。

**回归约束（A09 新增）**：`pipeline.test.ts` 与 `defense.test.py` 里各有
「复用边界」用例，直接读源码断言：

- TS 侧不得出现 `DEFAULT_PRIVATE_PREFIXES` / `SAP知识` / `WIKILINK_PATTERN`
  （即不得有第二份实现）；
- Python 适配层不得出现 `re.compile` / `import re` / `WIKILINK`
  （即不得自己编译正则、自己解析 wikilink）；
- front matter 解析必须复用 `sync._parse_front_matter`——两个解析器对
  `"true"` 字符串、缩进、注释的处理只要差一点，deny-by-default 就会出现
  「Python 判私有、admin 判公开」的漂移。

## 11. 明确不做（非目标）

- ❌ 不部署到公网（公网部署属另一次设计变更，须重新威胁建模）。
- ❌ 不新增 npm 依赖（本文为纯文档；后续如需依赖须说明理由）。
- ❌ admin 不成为绕过 deny-by-default 的通道（上传 ≠ 发布）。
- ❌ 不在 TS 中重写 `policy`/`scanner`/`convert` 任何逻辑。
- ❌ 不把 `tools/admin/` 打进 `dist/` 生产产物。
- ❌ 不修改既有 `scripts/publish/` 三层防线（只复用）。
