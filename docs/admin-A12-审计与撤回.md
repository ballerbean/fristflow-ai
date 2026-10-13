# A12 审计日志与一键撤回通道

> 本文记录 A12 三个交付物的落地形态、字段清单与验证方式。
> 设计依据：`docs/admin-架构设计.md` §3.3（published 终态，撤回是独立通道）、§5 防护 7（日志脱敏）。
> 威胁定位：TM-001（critical，私有内容不可撤回）、TM-005（凭据滥用）、TM-007（撤稿不彻底）。

## 1. 审计日志 `tools/admin/server/audit.ts`

### 1.1 脱敏是结构性的，不是过滤出来的

脱敏没有采用「先记录、再正则擦除」，因为那意味着日志一度持有过敏感内容——
擦除的正则一旦漏一种形态（编码变体、新字段、相邻字段），明文就已经落盘了。
本模块从结构上取消了记录内容的能力：

1. **事件结构封闭**：`AuditEvent` 只有 `seq` / `ts` / `operation` / `outcome` /
   `route` / `errorCode` / `count` 七个字段，**没有任何自由文本字段**
   （没有 `message`、`detail`、`snippet`、`context`）。调用方想写「这篇讲了什么」
   在类型层面就写不进来。
2. **运行期白名单校验**：`record()` 只接受五个入参键，遇到白名单之外的键
   **抛错**而非静默丢弃。静默丢弃会让调用方误以为「已经记下来了」——
   审计日志漏记比报错更危险。
3. **路由虽是元数据，仍校验形态**：必须以 `/` 开头、不含空白/引号/反斜杠/
   控制字符、长度 ≤ 200。防止把正文或客户名当「路由」塞进日志，也防止用
   换行伪造第二条日志行。
4. **落盘一律单行 JSONL**：`JSON.stringify` 会把控制字符转义，一次记录
   永远只占一行，日志行无法被伪造或截断。

因此本模块**不可能**记录 token、文件内容、敏感原文、命中片段——
这不是靠自觉，而是没有可用的字段。同理，扫描命中片段也不进审计，只进 `count`。

### 1.2 字段清单

| 字段 | 类型 | 说明 | 脱敏要求 |
|---|---|---|---|
| `seq` | number | 单调递增序号；跨进程续写从日志末行恢复 | 元数据 |
| `ts` | string | ISO 8601 UTC 时间戳 | 元数据 |
| `operation` | 枚举 | `login` / `upload` / `validate` / `scan` / `publish` / `rollback` | 元数据 |
| `outcome` | 枚举 | `success` / `failure` / `denied` | 元数据 |
| `route` | string \| null | 条目路由（如 `/notes/sample-note/`）；与条目无关的操作（登录）为 null | 形态受限 |
| `errorCode` | string \| null | 错误码，须匹配 `^E_[A-Z0-9_]{1,31}$`（E_AUTH / E_CSRF / E_SCAN …）；成功为 null | 只放枚举值，不放可读原因 |
| `count` | number \| null | 该操作的条目 / 文件 / 命中数量 | 0..1,000,000 的整数 |

`outcome` 把 `failure`（系统出错）与 `denied`（被安全闸拦下）分开，
因为前者要查系统、后者说明防线在工作，排查方向完全不同。

各操作下 `count` 的约定：

| 操作 | count 含义 |
|---|---|
| `login` | 恒为 null（登录没有可计数的条目） |
| `upload` | 本次接收的文件数 |
| `validate` | 校验失败数（`outcome=failure` 时） |
| `scan` | 敏感扫描命中数（`outcome=denied` 时；零命中不写事件） |
| `publish` | 本次落盘的条目数 |
| `rollback` | 本次移除的文件数 |

**绝不记录**：token、密码、Authorization 头、文件内容、正文、front matter、
源文件路径（源路径可能含客户名或项目号）、敏感原文、扫描命中片段。
这些字段名在测试里作为 `FORBIDDEN_FIELDS` 逐一断言会被拒绝。

### 1.3 落盘位置与保留

默认落 `data/audit/admin-audit.jsonl`（`data/` 已被 `.gitignore` 覆盖）。
审计日志本身也不进 git——它记录了本机所有操作的时间线，入库等于把操作历史
公开。保留周期由本地运维决定，本模块不提供自动清理（清理策略属运维配置）。

## 2. 限流分级 `tools/admin/server/ratelimit.ts`

分级不是「多一个数字」，而是**按操作的可逆性定价**：

| 分级 | 端点 | 配额 | 理由 |
|---|---|---|---|
| `login` | `POST /api/login` | **5 次 / 分钟** | 令牌是单用户本地工具的入口。密码喷射 5 次/分钟下需 12 小时才试 3600 次，而本地工具一天最多登录几十次，误伤为零 |
| `write` | `POST /api/upload`、`POST /api/publish`、retry、cancel | **60 次 / 分钟** | 对齐 A06 默认值。人工上传远够，脚本爆破很快撞墙 |
| `read` | `GET /api/queue`、`GET /api/entries` | **240 次 / 分钟** | 读只读，重复调用最坏是多打几次日志。一次刷新页面会并发拉十几条，留足余量 |

实现取向与两个关键决定：

- **滑动窗口**（每 IP 每级一个时间戳队列），不用固定窗口。固定窗口
  「每分钟清零」会让边界处塞进两倍流量（第 59 秒 60 次 + 第 61 秒 60 次，
  实际 2 秒内 120 次）——那正是爆破最理想的形状。
- **被拒的请求也计入配额**。若拒绝不计入，攻击者可用「被拒的请求不占配额」
  无限重试，限流形同虚设。代价是合法用户在超限期间继续被拒（正确行为）。
- `clientIp()` **只信任 socket 远端地址，不读 `X-Forwarded-For` / `X-Real-IP`**：
  这两个头可被客户端任意伪造，读了就等于允许任意 IP 绕过单 IP 限流。
- `prune()` 清理窗口外的时间戳与空 IP 桶，防止 `Map` 无限增长。
- 被拒时返回 `retryAfterMs`，换算为 HTTP `Retry-After` 头（秒，向上取整，至少 1）。

A06 已提供单 IP 60 次/分钟的基础限流；本模块把它细化为三级，
`write` 级阈值与 A06 对齐，因此两者叠加不改变写操作的实际约束。

## 3. 一键撤回 `tools/admin/scripts/rollback.ts`

### 3.1 为什么撤回是独立通道，不是状态迁移

`docs/admin-架构设计.md` §3.3 规定 `published` 是**终态、无任何合法出边**。
已发布内容已经写进 git 可见目录，回退必须走「移除文件 + git 提交 + 重新部署」，
而不是把队列状态改回 `ready`——后者只会让状态机撒谎（文件还在磁盘上）。

### 3.2 撤回做什么 / 不做什么

| 做 | 不做 |
|---|---|
| 移除 `src/content/<collection>/<slug>.md` | 不改写 git 历史（内容一旦提交过就留在历史里；`git filter-repo` 属另一次需重新建模的操作） |
| 移除 `public/img/<slug>/`（该条目专属图片目录） | 不删 staging 里别人的产物、不删 `dist/`（构建产物，重建即更新） |
| 报告受影响路径的 `git status --porcelain`（只查这两个路径，不跑全仓库） | 不替代部署平台的版本回滚 |
| 可选：用 canary 合成标记检索 `dist/` 与 `staging/` | 不替代搜索引擎移除请求（TM-007 的另一半在站点外） |

### 3.3 撤回如何用 canary 验证

撤回只保证「源目录里没有了」，**不保证「已部署的产物里没有了」**——
`dist/` 还是撤回前那次构建的产物。因此提供 `--canary` 时，撤回后立刻
检索 `dist/`、`staging/`、`.staging/`、`dist-staging/`：

```
检索未命中 → 退出码 0，报告「产物已不含该内容」
检索命中   → 退出码 2，列出仍含 canary 的产物文件，
             并提示「请重新构建并部署后再检索一次」
```

这正面回应上线检查清单最后一条：**已公开过的内容，撤下只能控制未来部署。**
退出码 2 而非 0 是刻意的——「撤了源文件」不等于「撤干净了」，
工具不能对这个区别撒谎。

canary 是**合成标记**（如 `CANARY-7f3a-合成验证-不可外泄`），不是真实内容，
因此检索结果不含任何私有信息，可以安全地写进报告与日志。

### 3.4 路径安全

撤回工具自己绝不能成为删错文件的路径：

- `collection` 走白名单：`notes` / `work` / `life` / `resume`
  （与 `src/lib/content-types.ts` 的 `COLLECTIONS` 一一对应）。
- `slug` 走字符白名单：`^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$`，
  拒绝 `..`、路径分隔符、盘符、空名、超长名（>100）、以点开头（隐藏文件）。
- 两者任一不符即拒绝执行，退出码 1，且**不删任何文件**
  （单测断言仓库完好）。

### 3.5 用法

```bash
# 基本撤回
node tools/admin/scripts/rollback.ts -c notes -s sample-note-a

# 撤回并验证产物（推荐：撤稿应急流程必须带 --canary）
node tools/admin/scripts/rollback.ts -c notes -s sample-note-a \
  --canary "CANARY-<随机后缀>-合成验证"
```

退出码：`0` 撤回干净；`2` 撤回完成但产物仍含 canary（需重建部署）；
`1` 用法 / 目标错误（未知集合、非法 slug）。

## 4. 测试

```bash
npm run test:admin                                    # 全部 admin 单测（node --test）
node --test tools/admin/server/audit.test.ts           # 14 条
node --test tools/admin/server/ratelimit.test.ts      # 13 条
node --test tools/admin/scripts/rollback.test.ts      # 19 条
```

fixture 一律合成数据（AGENTS.md 铁律 4）：canary 字符串是合成的，
撤回测试在 `mkdtempSync` 的临时目录里造假仓库，不碰真实 `src/content/`。

关键断言：

| 断言 | 锁死什么性质 |
|---|---|
| `FORBIDDEN_FIELDS` 逐字段传入都被 `AuditValidationError` 拒绝 | 脱敏是结构性的 |
| JSONL 一次记录只占一行（含控制字符的输入也无法伪造行） | 日志不可伪造 |
| 被拒的请求 `used` 继续增长 | 爆破无法靠重试绕开限流 |
| 窗口边界 1 毫秒后仍被拒 | 滑动窗口而非固定窗口 |
| 撤回后 `sample-note-b.md` 与 `public/img/sample-note-b/` 仍存在 | 只删指定条目 |
| `--slug '../etc/passwd'` 退出码 1 且仓库完好 | 撤回工具自己不能删错文件 |
| canary 命中时退出码 2 且报告含「重新构建并部署」 | 撤下只控制未来部署 |

## 5. 与既有防线的关系

本任务**未修改** `scripts/publish/` 三层防线的任何一行（架构设计 §11 非目标）。
撤回是 admin 侧的独立通道，读取的是 git 内 Markdown 这一唯一真相源
（AGENTS.md 铁律 7），不新增绕过 deny-by-default 的路径：
撤回只删内容，不放行内容。

回归约束（架构设计 §6.5）：`C:/Python/Python313/python.exe -m pytest scripts/publish -q`
必须仍是 126 passed。
