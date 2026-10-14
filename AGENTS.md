# my-site 个人门户站

> 一句话定位：为已有的 Obsidian 知识库开一扇「对外的窗」——简历 / 工作项目 / 学习记录 / 生活记录四大板块的静态门户。

## 项目性质

- 默认形态为纯静态公开站点；**登录、服务端与数据库均为可选能力，按需启用**，不作为默认部署前提。
- 内容在 Obsidian 主库（`C:\Obsidian_知识库`）撰写，经发布脚本单向同步到本站，零二次录入。
- **最高风险不是被攻击，而是私有工作内容经发布流程意外泄露且不可撤回。**

## 技术栈

| 层 | 选型 |
|---|---|
| 框架 | Astro + TypeScript（strict） |
| 搜索 | Pagefind（构建期静态索引） |
| 发布同步 | Python 3.13（`C:/Python/Python313/python.exe`），标准库优先 |
| 托管 | Cloudflare Pages（候选） |
| CI | GitHub Actions |
| 测试 | Vitest + pytest |

Node 版本：`.nvmrc` 固定 22 LTS（本机实测 v26.7.0 可运行，CI 用 22）。

## 目录结构

```
Fristflow_ai/
├── docs/          需求文档、设计文档、任务拆解
├── src/           Astro 源码（pages / components / layouts / content / lib）
├── public/        静态资源
├── scripts/       发布同步脚本（Python，计划中）
├── tests/         测试（Vitest + pytest）
├── data/          本地数据（不纳入 git）
└── dist/          构建产物（不纳入 git）
```

## 常用命令

```bash
npm run dev        # 本地开发服务器
npm run build      # 生产构建 → dist/
npm run preview    # 预览构建产物
npm run check      # lint + typecheck（待 T06 落地）
```

## 代码规范

- 注释与提交信息用中文；提交格式 `<类型>: <描述>`，类型取 骨架/工程基线/功能/修复/文档/测试/安全。
- TypeScript strict，不用 `any`；公共函数写清返回类型。
- Python 用 `pathlib`，不用 `os.path`；优先标准库。
- 依赖只增不减需说明理由；`package-lock.json` 必须入库，CI 用 `npm ci`。

## 安全铁律（不可协商）

1. **私有内容必须在同步阶段就被拦下，不落盘站点仓库**——一旦进 git 历史即不可撤回。
2. deny-by-default：只有显式列入发布清单（`publish-manifest.json`）且 `reviewed: true` 的条目才可发布。
3. 工作/项目内容（`SAP知识/`、`项目运维/`、`7_项目/`）默认私有，逐篇人工放行。
4. 测试一律用合成数据，禁止把真实工作内容写进 fixture。
5. 部署 token 只进 GitHub 密钥库，不进源码、不进日志。
6. 图片按文章过滤复制；未发布文章的图片不得进入站点。
7. **登录与数据库若启用，不得削弱上述防线**：数据库只作派生状态层，笔记正文仍以 git 内的 Markdown 为唯一真相源，私有内容仍在同步阶段拦截；登录态不得成为绕过 deny-by-default 的通道，其鉴权与凭据管理遵循与部署 token 同级的保密要求。

## 本阶段范围

只搭框架、工程规范、隐私防线与 CI 骨架；**业务页面代码（简历/工作/学习/生活的具体内容与组件）后续单独开发**。
