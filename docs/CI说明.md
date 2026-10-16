# CI 说明

本文件说明 `.github/workflows/ci.yml` 与 `.github/workflows/lighthouse.yml`
两个工作流的结构、权限模型与失败排查方法。

设计依据：`docs/设计文档.md` 第 12 节（CI/CD 与回滚）、第 9.3 节（建议缓解措施）、
第 7.2 节（隔离控制）；`docs/需求文档.md` NFR-09（构建失败可感知）。
Lighthouse 门禁另对应 NFR-01 / NFR-03 / NFR-04（性能 / 无障碍 / SEO ≥ 90）。

## 一、触发条件

| 事件 | 条件 | 说明 |
|---|---|---|
| `pull_request` | 任意分支向任意分支发起 PR | PR 必须全绿才可合并 |
| `push` | 仅 `main` 分支 | 合并后的兜底验证，同时是部署 job 的入口 |

两个工作流（`CI` 与 `Lighthouse CI`）使用**同一套触发条件**：均监听
`pull_request` 与 `push(main)`，均不使用任何会在「目标分支上下文」中执行
PR 代码的触发器（如 `pull_request_target`）。原因见下文第五节。

`concurrency` 设置 `cancel-in-progress: true`：同一分支连续推送时取消旧运行，
节省 CI 额度（对应 NFR-08 零现金成本目标）。

## 二、Job 结构

三个验证 job **并行**执行，任一失败即整体失败、PR 标红：

```
pull_request / push(main)
  ├─ web            （Node 侧）
  │    ├─ checkout
  │    ├─ setup-node（版本读 .nvmrc，当前 22）
  │    ├─ npm ci                 ← lockfile 严格一致
  │    ├─ npm run check          ← lint + format + typecheck（T06 提供）
  │    ├─ npm run build          ← astro build + pagefind 索引
  │    └─ upload-artifact: dist  ← 保留 7 天
  │
  ├─ publish-tests  （Python 侧）
  │    ├─ checkout
  │    ├─ setup-python（3.13，缓存 pip）
  │    ├─ pip install -r requirements-dev.txt
  │    └─ pytest scripts/publish/ -v
  │
  └─ lighthouse     （Lighthouse CI，独立工作流 lighthouse.yml）
       ├─ checkout
       ├─ setup-node（版本读 .nvmrc，当前 22）
       ├─ npm ci                 ← lockfile 严格一致
       ├─ npm run build          ← 审计的是构建产物 dist/
       └─ treosh/lighthouse-ci-action@v12
            ├─ configPath: ./lighthouserc.json（staticDistDir: ./dist）
            ├─ uploadArtifacts: true        ← 报告存为 Actions artifact
            └─ temporaryPublicStorage: true ← PR 页面可点开报告链接
```

### job: `web`

| 步骤 | 做什么 | 失败含义 |
|---|---|---|
| `npm ci` | 按 `package-lock.json` 精确安装 | lockfile 与 `package.json` 不一致，或依赖被篡改 |
| `npm run check` | lint + 格式 + `astro check` 类型检查 | 代码规范或类型错误 |
| `npm run build` | 生产构建并生成搜索索引 | 内容 schema 非法、组件报错、构建中断 |
| `upload-artifact` | 上传 `dist/`，保留 7 天 | 构建未产出 `dist/`（`if-no-files-found: error`） |

> **依赖提醒**：`npm run check` 由 T06（质量门工具链）提供。若该脚本尚未落地，
> `web` job 会以 `Missing script: "check"` 失败。这是**预期内的前置依赖**，
> 不是本 workflow 的缺陷——T06 合入后即自动转绿。

### job: `publish-tests`

| 步骤 | 做什么 | 失败含义 |
|---|---|---|
| `pip install -r requirements-dev.txt` | 安装锁定版本的 pytest | 版本文件或网络问题 |
| `pytest scripts/publish/ -v` | 跑发布流水线测试 | 三层防线被破坏（见下） |

覆盖 `docs/三层防线验证.md` 所述的集成测试：私有内容不落 staging、
私有 canary 标记不出现在产物与日志、敏感词命中即非零退出、报告记录全部条目判定。
fixture 全为合成数据，不含真实工作内容（AGENTS.md 安全铁律第 4 条）。

### job: `lighthouse`（Lighthouse CI，E21）

| 步骤 | 做什么 | 失败含义 |
|---|---|---|
| `npm ci` | 按 `package-lock.json` 精确安装 | lockfile 与 `package.json` 不一致 |
| `npm run build` | 生产构建（astro build + pagefind 索引） | 同 `web` job 的构建失败 |
| `lighthouse-ci-action@v12` | 本地起静态服务扫 `dist/` 下全部 HTML，按 `lighthouserc.json` 断言 | **任一页面** performance / accessibility / seo 低于 0.9 |

要点：

- **断言阈值即 NFR**：三个类目均 `["error", {"minScore": 0.9}]`。**不允许**为让
  CI 转绿而调低阈值——首跑若有不达标项，把失分明细记入结论的 issue 清单，
  逐项修页面或修内容，而不是改门禁（E21 任务卡约束）。
- **依赖只在 action 层**：`treosh/lighthouse-ci-action` 是 GitHub Action，
  不进 `package.json`，符合 AGENTS.md「零新增 npm 运行时依赖」纪律；
  仓库的运行时依赖零变化。
- **不写死域名**：`staticDistDir: ./dist` 让 action 自己在 localhost 起静态
  服务，CI 与本地口径一致；`url` 列表不维护（新增页面自动进入审计范围）。
- **报告双通道**：`uploadArtifacts` 存 Actions artifact（可下载），
  `temporaryPublicStorage` 生成 PR 内可点开的报告链接。
- 权限与触发器同 `ci.yml`：顶层 `contents: read`，只用 `pull_request` 与
  `push(main)`（见第三、五节）。

### job: `deploy`（占位，未启用）

- `if: github.ref == 'refs/heads/main'` 守卫，**仅 main 通过全部门禁后才进入**，
  PR 分支永不触发。
- 当前**只打印说明文字，不连接任何凭据**。
- 托管平台为待确认项（设计文档 18.2 开放问题 3：Cloudflare Pages / Vercel）。
- 启用前须先完成 `docs/上线检查清单.md` 的「上线前必须」项。
- 凭据引用在本文件中一律以**注释示例**形式存在，不含任何真实 secret。

## 三、权限模型

### 顶层最小权限

```yaml
permissions:
  contents: read
```

`GITHUB_TOKEN` 在本工作流中**仅可读取仓库内容**，不具备写权限。即使有代码
被注入到 CI 中执行，也无法借该 token 推送提交、修改 release 或改动产物。

### 为什么是「显式最小集」

GitHub Actions 的默认 `permissions` 由仓库/组织设置决定，历史上默认较为宽松。
显式声明 `contents: read` 的作用是：**不依赖仓库设置的当前值**——即便将来
仓库默认权限被调宽，本工作流仍只拿只读权限（设计文档 9.3 节，对应 TM-009）。

### 为什么不需要更多权限

- 构建与测试只需要检出代码、读取依赖。
- 产物上传用 `actions/upload-artifact`，走的是 Actions 自己的存储，
  **不需要** `contents: write`。
- 部署 job 未来若需写权限，应在**该 job 内部**单独声明（job 级 `permissions`），
  而不是放宽顶层——保持「默认最小、按需提权」。

## 四、失败排查

### `web` job 失败

| 现象 | 排查方向 |
|---|---|
| `npm ci` 报 lockfile 不一致 | 本地跑 `npm install` 更新 `package-lock.json` 并提交；确认没用 pnpm/yarn 生成过 lockfile |
| `Missing script: "check"` | T06 尚未合入，属前置依赖未满足 |
| `npm run check` 报 lint 错误 | 本地 `npm run format` 后复查 diff；不要靠改配置关规则过关 |
| `npm run check` 报类型错误 | 本地 `npm run typecheck` 复现，按 `astro check` 提示修 |
| `npm run build` 失败 | 本地 `npm run build` 复现；常见原因是内容 frontmatter 缺字段或非法（T03 schema） |
| `upload-artifact` 报无文件 | 构建脚本没产出 `dist/`；检查 `build` 是否被改动 |

### `publish-tests` job 失败

| 现象 | 排查方向 |
|---|---|
| 私有 canary 出现在 staging | **严重**：deny-by-default 判定被破坏，按安全事件处理 |
| 敏感词文章未导致非零退出 | 扫描层失效，检查 `scanner.py` 与 `rules.json` |
| 报告条目缺失 | `sync.py` 报告生成逻辑被改动 |
| fixture 相关断言失败 | 确认改动没有把真实工作内容写进 fixture |

本地复现命令：

```bash
# Node 侧
npm ci && npm run check && npm run build

# Python 侧
C:/Python/Python313/python.exe -m pytest scripts/publish/ -v
```

### `lighthouse` job 失败

| 现象 | 排查方向 |
|---|---|
| 某页面 accessibility < 0.9 | 下载 artifact 里的报告，看「Accessibility」失分项（对比度/aria/标签）；本地 `npx lighthouse http://localhost:<port>/<path> --only-categories=accessibility` 复现 |
| 某页面 performance < 0.9 | 看报告的 Opportunities 与 Diagnostics；本站为纯静态 Astro，常见失分是大图未压缩/未懒加载 |
| 某页面 seo < 0.9 | 常见原因：缺 meta description、canonical 指向占位域名（未配 `SITE_URL` Variables 时） |
| action 报 `staticDistDir` 无文件 | `npm run build` 没产出 `dist/`；确认 build 步骤在审计步骤之前 |
| 想临时跳过门禁 | **不要**删断言。用 PR 描述记录原因，由维护者决定是否合并；阈值调整须走单独变更并说明 NFR 依据 |

> 阈值即需求：NFR-01/03/04 写死 ≥ 90。CI 红是**信号**不是噪音——
> 调低阈值等于删除该 NFR 的自动验证。

### NFR-09「构建失败可感知」

CI 失败会在 PR 页面显示红色状态；如需额外通知，可在仓库 Settings 中开启
Actions 邮件/通知。当前未引入任何第三方通知服务（避免新增信任边界，TM-012）。

## 五、为什么禁用 `pull_request_target`

`pull_request_target` 触发器在**目标分支（通常是 main）的上下文**中运行，
它会拿到**仓库的 secrets 与可写 token**。若工作流在此触发器下检出并执行了
PR 分支的代码，外部贡献者就能通过一个 PR 在 CI 中执行任意代码，从而窃取
部署凭据或篡改构建产物——这正是 TM-009 描述的路径。

本项目的对策：

1. **只用 `pull_request`**：该触发器在 PR 合并前的上下文中运行，来自 fork 的
   PR **拿不到仓库 secrets**，token 也受限。
2. **顶层只给 `contents: read`**：即便触发器选错，也只读不写，缩小爆炸半径。
3. **生产部署权限不交给 PR**：`deploy` job 以 `if: github.ref == 'refs/heads/main'`
   守卫，PR 分支永远进不去。

若将来确有「需要在 main 上下文运行 PR 相关工作流」的需求，应改用
`pull_request` + `workflow_run` 的组合，并确保 `workflow_run` 侧不执行
未经审查的 PR 代码。**不要**为图省事改回在目标分支上下文执行 PR 代码的触发器。

> 相关威胁：TM-004（供应链）、TM-009（外部贡献者经 CI 窃取凭据）。

## 六、验证方式

本仓库尚未推送到 GitHub（是否公开/托管平台选型见设计文档第 18 节开放问题），
因此两个 workflow **仅做过静态审查**，未在真实 Actions 环境跑过：

- YAML 语法：
  `python -c "import yaml; yaml.safe_load(open('.github/workflows/ci.yml'))"`
  与对 `.github/workflows/lighthouse.yml` 同样执行
- 禁用触发器自查：`grep -c "pull_request_target" .github/workflows/*.yml` 必须全为 `0`
- `lighthouserc.json` 为合法 JSON 且断言阈值符合 NFR（0.9）
- 各 job 的实际命令（`npm ci` / `npm run check` / `npm run build` /
  `pytest scripts/publish/`）已在本地逐条验证可执行；`npm run build` 产物
  即 Lighthouse 的审计对象（`staticDistDir` 指向的 `dist/`）。

首次推送到 GitHub 后，应在第一个 PR 上确认：两个 job 均被触发、artifact 可下载、
`deploy` job 在 PR 上**不出现**（因 `if` 守卫）。
