# admin 功能设计：内容管理（增量 B01 起）

> 本文是 `docs/admin-架构设计.md` 的**增量设计**，不是从零设计。
> 现状：A01–A17 已交付的管理端（登录、上传、队列、四道校验闸、编辑器草稿、发布落盘、审计日志、CLI 撤回）已覆盖「通过管理员页面上传内容」的全部主干。
> 本文只设计**缺口**：已发布内容的管理视图、撤回入口 UI、审计查看 UI，以及上线前必须核实的遗留项。
> 安全底线不因新增功能改变（架构设计 §1、AGENTS.md 安全铁律）：deny-by-default、私有内容在同步阶段拦截、admin 不得成为绕过防线的通道。

## 0. 现状盘点（新增功能以此为基线，不重复实现）

| 能力 | 状态 | 载体 |
|---|---|---|
| 登录（环回 127.0.0.1:4322、随机 token、CSRF、三级限流） | ✅ 已建成 | `tools/admin/server/` |
| 文件上传（multipart，≤5 文件/请求，UUID 重命名，.staging 隔离） | ✅ 已建成 | `/api/upload` |
| 队列状态机（pending→…→published，六态主干，容量 20，崩溃恢复） | ✅ 已建成 | `shared/types.ts`、`server/pipeline.ts` |
| 校验四闸（扩展名白名单、魔数、分段大小限、EXIF 处理） | ✅ 已建成（EXIF 状态待核实，见 B06） | 复用 `scripts/publish/`，无第二份实现 |
| frontmatter 编辑器草稿（deny-by-default，reviewed 唯一放行） | ✅ 已建成 | `/editor`、`/api/editor/save` |
| 发布落盘（ready→published，E_CONFLICT 防覆盖） | ✅ 已建成 | `/api/publish` |
| 审计日志（7 字段封闭结构、结构性脱敏、JSONL 落盘） | ✅ 已建成 | `server/audit.ts`、`data/audit/admin-audit.jsonl` |
| 撤回（移除文件 + canary 验证） | ⚠️ 仅 CLI，无 UI | `tools/admin/scripts/rollback.ts` |
| 已发布内容列表/查看 | ❌ 缺失 | — |
| 审计日志页面查看 | ❌ 缺失（仅终端/文件） | — |

## 1. 增量功能总览

| ID | 功能 | 依赖 | 优先级 |
|---|---|---|---|
| B01 | 内容列表 API `GET /api/entries` | 无 | P0 |
| B02 | 内容管理页 `/entries`（列表 + 操作入口） | B01 | P0 |
| B03 | 撤回 API `POST /api/rollback`（复用 rollback 模块） | B02 | P0 |
| B04 | 审计日志 API + 页面 `/audit` | B02 | P1 |
| B05 | 上线遗留项核实（EXIF、robots.txt、仓库公私） | 无 | P0 |

不新增依赖、不新增构建步骤、不改队列状态机主干、不动 deny-by-default 判定引擎。

## 2. B01 内容列表 API

### 2.1 目的

用户在管理页能看到「已发布了什么」——否则撤回（B03）没有操作对象，发布结果不可见。
架构设计 §6.4 的复用边界不涉及只读列表，本功能为最小新增。

### 2.2 API 契约

- 路由：`GET /api/entries`，登记进 `API_ROUTES` 与 `API_ROUTE_TABLE`（顺带把表注释「5 条」更正为实际条数）。
- 鉴权：Bearer token；CSRF 不需要（GET）。限流归入 `read` 级（240 次/分钟，与 `admin-A12-审计与撤回.md` §2 既有约定一致——该文档早已预留 `GET /api/entries`）。
- 响应体（shared/protocol.ts 新增类型）：

```ts
export interface EntrySummary {
	readonly collection: CollectionName;   // notes | work | life | resume
	readonly slug: string;                 // 文件名去扩展名
	readonly route: string;                // 由 ROUTE_PREFIX_BY_COLLECTION 拼出
	readonly title: string;
	readonly date: string;                 // front matter date
	readonly type: ContentType;
	readonly publish: boolean;             // front matter publish 字段
	readonly updatedAt: string;            // 文件 mtime ISO 8601
}
export interface EntriesResponseBody {
	readonly entries: readonly EntrySummary[];
}
```

- 实现：扫描 `src/content/<collection>/*.md`，仅解析 front matter 头部字段；复用 `shared/types.ts` 的 `ROUTE_PREFIX_BY_COLLECTION` 拼路由，不手写前缀。解析失败或字段缺失的文件出现在响应中但标记校验失败（见 2.3）。
- 校验失败文件不阻塞列表（列表是只读诊断视图），但每条带 `issues: readonly string[]`（字段名级提示，不含正文）。

### 2.3 安全约束

- 只读 `src/content/`，不写、不删；不读 `.staging/`（未发布内容不进该视图）。
- title/date 等字段直接来自已被 T03 schema 校验过的 front matter，响应不携带正文，无泄露增量。
- 私有内容根本不会出现在 `src/content/`（同步阶段已拦截），因此列表 API 天然不含私有条目；本功能不做新的权限判定，也不得引入「绕过 publish:false 的显示开关」。

### 2.4 验收

- Vitest：空目录/正常文件/缺字段文件三种 fixture（合成数据）→ 快照断言；
- 请求未带 token → 401；限流第 241 次 → 429。

## 3. B02 内容管理页 `/entries`

### 3.1 目的与形态

- 新增 hash 路由 `/entries`（`router.ts` 注册，authed），左侧或顶部导航加「内容」入口。
- 表格列：collection / slug / 标题 / 日期 / type / publish 状态 / 更新时间 / 操作（撤回）。
- 撤回按钮点击后进入**二次确认弹层**：要求手动输入 slug 才能确认（防误触；撤回是不可逆的文件删除）。

### 3.2 状态与错误处理

- 页面加载即 `GET /api/entries`，失败按既有错误码信封展示脱敏文案（E_AUTH→跳登录，429→提示稍后）。
- 撤回成功 → 刷新列表 + 显示移除文件数；canary 命中残留 → 红色提示「重新构建并部署后再检索一次」（对齐 rollback 的 EXIT_STALE_ARTIFACT 语义）。

## 4. B03 撤回 API `POST /api/rollback`

### 4.1 复用，不复制

- 服务端 import `tools/admin/scripts/rollback.ts` 的 `rollback()` / `formatReport()`（该文件已导出纯函数，属于 admin 工具层内部复用，不违反 §2.4 的 server↔src 隔离——rollback 不 import src/）。
- TS 侧不得出现第二份文件删除/canary 检索实现；测试断言 server 实际调用 rollback 模块（可用依赖注入的 test double）。

### 4.2 API 契约

```ts
// 请求体
export interface RollbackRequestBody {
	readonly collection: CollectionName;
	readonly slug: string;          // ≤100 字符，normalizeSlug 校验
	readonly canary?: string;       // 可选合成验证标记
}
// 响应体（200）
export interface RollbackResponseBody {
	readonly removed: readonly string[];   // 实际移除的相对路径
	readonly gitStatus: readonly string[]; // rollback 的 git status 输出行
	readonly staleArtifacts: readonly string[]; // canary 检索命中且未重建的文件
}
```

- 请求中 canary 命中残留 → HTTP 仍 200，但 `staleArtifacts` 非空，前端按 3.2 展示警示；这是 rollback 模块既有的「报告而非报错」语义，不改。

### 4.3 安全约束

- 鉴权 + CSRF（写操作）必须；限流归入 `write` 级。
- 审计：复用既有 `AuditOperation` 的 `rollback`（operation/outcome/count 已在 audit.ts 枚举内，无 schema 变更）。`route` 字段填 `/<collection>/<slug>/`（形态已受 MAX_ROUTE_LENGTH 与字符白名单约束）。
- canary 参数长度限制 ≤ 200 且禁止换行/引号（防注入式日志与路径混乱）。
- 路径合法性完全依赖 rollback.ts 既有的 normalizeCollection/normalizeSlug/resolveTargets（含越界拒绝），服务端不自行拼接文件路径。

### 4.4 验收

- Vitest：合法 collection+slug → 返回移除清单；非法 slug → 400（E_POLICY 或新增 E_INPUT，倾向复用 E_POLICY，不扩错误码表除非测试证明必须）；未授权 → 401。
- pytest 侧不涉及（纯 TS）。

## 5. B04 审计日志查看

### 5.1 目的

审计日志已有落盘但不可见，等于「记了但没人看」。提供最小只读视图即可。

### 5.2 API + 页面

- `GET /api/audit?limit=<1..500>`（默认 100，倒序），登记路由表，read 级限流。
- 响应体即 `AuditEvent[]`——该结构 7 字段封闭、结构性脱敏，直接透出**不引入新的脱敏风险**（这一点与 A12 §1.1 的设计互为前提，页面不新增任何字段拼接）。
- 前端 `/audit` 路由（authed）：表格列 seq/ts/operation/outcome/route/errorCode/count，outcome=denied 红色标示。

### 5.3 安全约束

- 只读 JSONL 尾部（limit 行），不读全文件避免无限内存；行解析失败跳过并在响应 `truncated` 标记，不中断整个响应。
- 页面仅展示字段，不提供搜索/导出（导出会复制日志，扩大泄露面，非目标）。

### 5.4 验收

- Vitest：空日志/正常/夹带损坏行三种 fixture；limit 边界 0/1/501。

## 6. B05 上线遗留项核实

来自 `docs/上线检查清单.md`，全部为核查型任务，不属 admin 增量但同属本阶段收尾：

| 项 | 动作 | 验收 |
|---|---|---|
| EXIF 剥离 | 核实 `scripts/publish/` 转换链是否真的剥离 EXIF（A08 与上线清单表述矛盾）；若未剥离，先在 Python 转换器内落地，不改 admin | pytest：含 EXIF 的合成 jpg 转换后无 GPS/相机字段 |
| robots.txt | 若仓库转公开，补 `public/robots.txt`（allow all 或按需求）；私有决策前不动 | 构建产物含该文件 |
| 仓库公私 / 托管 | 需用户拍板，见 §8 开放问题 | 上线清单勾选 |

## 7. 明确不做（非目标）

1. **在线编辑已发布文章**：published 是终态（架构 §3.3），在线改稿要重新过一遍校验+扫描+发布语义，复杂度显著高于「撤回→修改→重新上传」，且用户需求未明确要求。先提供撤回+重传路径，若确需在线编辑再立专项。
2. 公网部署管理端：架构 §11 明确非目标，须重新威胁建模后另行设计。
3. 审计导出/搜索、队列项草稿回改、发布文章 front matter 批量工具。
4. 新增 npm/python 依赖；改 API_ROUTE_TABLE 之外的任何既有路由语义。

## 8. 开放问题（需用户拍板）

| # | 问题 | 建议 |
|---|---|---|
| Q1 | 是否需要「在线编辑已发布文章」？还是接受「撤回→改→重传」？ | 先接受后者（简洁优先） |
| Q2 | 仓库/站点是否计划公开托管（Cloudflare Pages）？ | 公开前必须完成 B05 的 EXIF 与 robots.txt |
| Q3 | 审计日志是否需要更长保留/轮转？ | 暂不做，本地运维决定 |
| Q4 | EXIF 若确认未剥离，是否视为上线阻断（建议是） | 视核实结果定优先级 |

## 9. 实施顺序建议

B05(EXIF 核实) → B01 → B02 → B03 → B04。
理由：EXIF 是公开托管前的安全阻断项，独立于 UI；B02 依赖 B01；B03/B04 都以 B02 的页面骨架为入口。
