/**
 * Claude Forward Deployed Engineer（FDE）学习路径专题数据。
 *
 * 来源：Anthropic Partner Academy 公开路径页与各课程公开大纲（2026-12-11 抓取），
 * 精髓要点为转述重组，并以 Anthropic 官方公开资料补齐框架细节。
 * 课时正文、视频与练习需登录 Partner Academy，本站不转载原文。
 * 后续可迁入 CMS：结构与文章 meta 对齐，迁移时把本文件换成 API 读取即可。
 */

export const FDE_PATH_URL =
  "https://anthropic-partners.skilljar.com/path/claude-fde";

export interface FdeCourse {
  no: number;
  title: string;
  minutes: number;
  group: "核心" | "构建" | "交付";
  framework: string;
  essence: readonly string[];
  url: string;
  note?: string;
}

export const FDE_COURSES: readonly FdeCourse[] = [
  {
    no: 1,
    title: "AI Capabilities and Limitations",
    minutes: 60,
    group: "核心",
    framework: "四种机器属性光谱诊断法：先分类，再修复",
    essence: [
      "模型行为由四种属性决定：下一 token 预测（答案从哪来）、知识（知道什么）、工作记忆（此刻在注意什么）、可操控性（指令能控制多少）。每种都是光谱而非开关，任务越靠局限端，越需要外部证据、结构约束与人工验证。",
      "幻觉不只是知识不够：真实模式稀疏时，模型仍会补出最像答案的文本。编造引用、API、法规是高风险形态，修复靠给来源、要求引用、生成与验证分离。",
      "上下文窗口是工作记忆不是长期记忆，有悬崖效应与中间遗失：超长材料中部细节最容易被忽略，长文档要分块、建索引、引用原文位置。",
      "意外输出五步诊断：描述症状 → 按症状归类（编造是预测问题、过时是知识问题、遗忘是记忆问题、不听话是操控问题）→ 定位光谱 → 只改一个主要变量 → 同任务复测。不要笼统说「请准确一点」。",
    ],
    url: "https://anthropic-partners.skilljar.com/path/claude-fde/ai-capabilities-and-limitations",
  },
  {
    no: 2,
    title: "AI Fluency for Builders",
    minutes: 45,
    group: "核心",
    framework: "4D 框架双循环：委派实现安全，委派判断不安全",
    essence: [
      "Delegation 委派、Description 描述、Discernment 辨别、Diligence 担责。内循环「描述 ↔ 辨别」是日常交互，外循环「委派 ↔ 担责」是责任边界：事前定委派范围，事后验证担责，再调整边界。",
      "关键判断：委派实现通常安全，委派判断通常不安全。AI 可以写代码、整理访谈、给选项；客户真正的问题、取舍与上线决定必须由人负责。",
      "描述链：用户声音 → 需求 → 技术规格 → AI 指令 → 测试，prompt 只是其中一环。代码能跑但产品没用，通常是描述链上游断了；测试是最精确的描述。",
      "辨别要同时问两句：Does it work 与 Is it the right thing。能运行的代码仍可能在并发、安全、规模化上有可预测盲区。原型可以大胆，上线必须挑剔。",
    ],
    url: "https://anthropic-partners.skilljar.com/path/claude-fde/ai-fluency-for-builders",
  },
  {
    no: 3,
    title: "Claude Platform and Model Foundations",
    minutes: 60,
    group: "核心",
    framework: "写 prompt 前的四个决策决定会话质量上限",
    essence: [
      "四个决策：入口（Chat / Cowork / Claude Code / API / 嵌入式）、能力功能（搜索、连接器、Skills、代码执行）、模型、上下文。做对了后续站在已有工作上继续，做错了每次重新上传、解释、纠正。",
      "功能改变模型能看到什么、能做什么、承担什么风险，不是越多越好：缺事实补搜索与连接器，缺方法用 Skill 固化，缺计算可靠性用代码执行，缺判断深度再考虑模型与 effort。",
      "上下文分层：全局偏好、跨会话记忆、项目资料、代码库 CLAUDE.md、当前任务、按需加载、压缩交接。先定信息寿命，核心约束常驻、长参考按需；过期客户信息比没有更危险。",
      "接任务先过十分钟检查单：产物形态、入口、数据与权限、模型起点与升降级条件、验收与审批、失败回滚、是否沉淀为资产。常见误区是所有事从 Chat 开始、prompt-first、用升模型掩盖缺数据。",
    ],
    url: "https://anthropic-partners.skilljar.com/path/claude-fde/claude-platform-model-foundations",
  },
  {
    no: 4,
    title: "Choosing the right Claude model",
    minutes: 10,
    group: "核心",
    framework: "模型与 effort 是两个变量，按每成功任务成本选型",
    essence: [
      "四档定位：Fable 最高能力、Opus 复杂工作主力、Sonnet 能力速度成本平衡、Haiku 最快高吞吐。可用性受计划与管理员设置影响，现场先确认客户租户实际开放什么。",
      "模型决定能力上限与单价层级，effort 决定思考、工具调用与自检投入。真正比较的是 cost per completed task：强模型单价高但一次做对少返工，总成本可能更低。",
      "省额度原则：先降 effort，再降模型。结果不达标时先查 prompt 与文件是否给够信息，一次只改一个变量，先提 effort，仍不行再升模型。",
      "交互式工作从 Opus 起步建质量基线；生产 API 用 eval，20–30 个真实样本、预定义可上线标准、从 Haiku 起跑达标即停。新模型发布后重跑任务集，选型是可复测的运营决策。",
    ],
    url: "https://academy.claude.com/tutorials/choosing-the-right-claude-model",
    note: "Claude Academy 外站教程",
  },
  {
    no: 5,
    title: "Claude Platform 101",
    minutes: 90,
    group: "构建",
    framework: "六层框架：请求 / 模型 / 循环 / 工具 / 上下文 / 托管",
    essence: [
      "Messages API 无状态：服务端不记历史，每次重发所需内容，长任务成本近似平方增长，prompt caching 是第一杠杆。课程刻意先手写 agent loop 再用 Tool Runner 折叠样板，否则出问题不知道抽象层做了什么。",
      "Tool use 的本质是模型出意图、应用出执行。三条纪律：工具描述就是给模型的 API 文档；执行端校验授权，写操作幂等加审计；工具结果是上下文，聚合过滤分页先在工具侧做。",
      "上下文四件套：caching（稳定前缀打断点）、compaction（近阈值压成摘要）、context editing（清过期结果）、memory 外置（跨会话按需读回）。",
      "复杂度用 eval 证明：先单次调用加检索，不够再 workflow，最后 autonomous。误区是把聊天经验当 API 经验、一上来多 agent、只看单价不看总账、无停止条件。",
    ],
    url: "https://anthropic-partners.skilljar.com/path/claude-fde/claude-platform-101",
  },
  {
    no: 6,
    title: "Claude Code 101",
    minutes: 60,
    group: "构建",
    framework: "四要素（loop / context / tools / permissions）加一条工作流",
    essence: [
      "工作流 Explore → Plan → Code → Commit：只读探索找文件与模式，出方案人工确认，小步实现边写边测，审 diff 提交。跳过前两步是新手最常见翻车——在错误假设上高速产出。",
      "权限模式从严到宽：default 首次询问、acceptEdits 自动接受编辑、plan 只读出计划、auto 后台审查、bypass 仅隔离沙箱。原则是从严起步、按信任放宽，deny 是硬边界。",
      "CLAUDE.md 是项目持久记忆：构建测试命令、风格、架构约定、禁区。要瘦——每轮都占上下文，长流程拆成 skills 按需加载，不写能从代码看出的事实。",
      "分工口诀：希望尽量做到写 CLAUDE.md，绝不能违反用 hook 或权限强制。聊天产出文本，coding agent 产出可验证变更，评价看 diff 与测试。",
    ],
    url: "https://anthropic-partners.skilljar.com/path/claude-fde/claude-code-101",
  },
  {
    no: 7,
    title: "Claude Code in Action",
    minutes: 60,
    group: "构建",
    framework: "信任四级放大，验证与监督成反比",
    essence: [
      "暗线是逐步放大自主权而不失控：L1 交互单任务逐步批准 → L2 长会话 steering 定界纠偏 → L3 无人值守 goal/loop 与 routines → L4 团队 plugin 与 PR 自动化。每级配等量验证。",
      "Steering 三件套：plan mode 钉死范围与验收、定向 compaction 明确指示保留决策与待办、rewind 回检查点比在错误上下文里纠缠便宜。",
      "配置分工：事实进 CLAUDE.md，流程进 skill，红线进 hook。自动化三路径按需求选：routines 定时巡检、headless 嵌自有流水线、GitHub action 贴 PR 流程。",
      "验证与监督成反比：机器门禁强制测试与 lint，diff 逐文件审（盯配置、依赖、删除），要求报告跑了什么命令、结果如何，小步可回滚提交。Plugin 以你的权限运行，安装前按软件审查。",
    ],
    url: "https://anthropic-partners.skilljar.com/path/claude-fde/claude-code-in-action",
  },
  {
    no: 8,
    title: "Introduction to Model Context Protocol",
    minutes: 60,
    group: "构建",
    framework: "三大原语按控制方分：tools 模型、resources 应用、prompts 用户",
    essence: [
      "参与者三方：Host（AI 应用协调）、Client（host 内一对一连接）、Server（提供能力）。data layer 是 JSON-RPC 语义，transport layer 是搬运（stdio 或 Streamable HTTP），解耦即传输无关。",
      "原语口诀：做事用 tool、给背景用 resource、给用户现成入口用 prompt。只读数据做成 tool 让模型多绕圈，写操作伪装 resource 绕过审批，都是原语错位。",
      "工具描述质量决定选准率，参数要写语义约束；server 不信任 client 参数，做幂等与权限校验。第三方 server 的描述与返回可能含注入，host 侧要审批隔离。",
      "传输选型：stdio 本地进程，日志只能走 stderr（stdout 是协议通道）；Streamable HTTP 远程多租户，需鉴权、防 DNS rebinding、校验 Origin。讲清为什么做 resource 不是 tool，是专业度。",
    ],
    url: "https://anthropic-partners.skilljar.com/path/claude-fde/introduction-to-model-context-protocol",
  },
  {
    no: 9,
    title: "Introduction to agent skills",
    minutes: 30,
    group: "构建",
    framework: "渐进披露三级加载，description 是触发器不是简介",
    essence: [
      "命题：停止重复交代，把方法教一次。Skill 是目录资源，核心 SKILL.md 可附参考、模板与脚本。三级加载：元数据启动常驻、正文匹配触发时加载、资源引用才读——可装很多 skill 不撑爆上下文，前提是 description 写准。",
      "Description 同时回答做什么与何时用，含触发词与场景。太泛乱触发或不触发，太窄漏触发，重叠难区分。正文写给能干但不懂团队规矩的新同事：步骤、判断标准、输出格式、坑、验证。",
      "机制分工：CLAUDE.md 常驻事实、Skill 按需流程、Hook 确定性强制、Subagent 隔离委派、MCP 外部接入、Plugin 打包分发。同一说明粘第三次，就该 skill 化。",
      "安全：skill 是指令加可执行代码，只装可信来源并审查全部文件。客户工单规范、报表口径、发布流程做成 skill 后，Claude 立刻懂行——增值在识别什么值得 skill 化。",
    ],
    url: "https://anthropic-partners.skilljar.com/path/claude-fde/introduction-to-agent-skills",
  },
  {
    no: 10,
    title: "Delivery Methodology",
    minutes: 40,
    group: "交付",
    framework: "边际 vs 结构性收益，基线先行，30 天给答案",
    essence: [
      "技术部署只是入场券。边际收益是同流程做得更快，真实但难在 30 天形成高管级商业案例；结构性收益是工作单元被重构——原来四人六周变两人两周，30 天内可测。开发者喜欢是采用信号，不是商业结果。",
      "用例资格审查四标准：量级、复杂度、可测量性、就绪度，每项 1–5 分必须附证据。可测量性 1 分不进首批先补测量；就绪度 1 分先激活不承诺 ROI。首个试点选足够复杂证明结构收益、又足够可控 30 天闭环的问题。",
      "ROI 测量先有分母：基线在 Day 1 前采集并冻结口径，指标三层——业务结果、工作流效率、采用资产——形成可信链。只报采用是使用报告，只报业务结果归因存疑；把审查验证返工纳入总人时，否则收益高估。",
      "Champion 不是粉丝是基础设施：选有信用、愿分享失败、能写文档演示、负责人给时间的人，交付物定量。失败预防：没有基线不启动计时，没有负责人不扩范围，没有质量护栏不谈速度。",
    ],
    url: "https://anthropic-partners.skilljar.com/path/claude-fde/delivery-methodology",
    note: "FDE 专属，另有练习",
  },
  {
    no: 11,
    title: "Driving enterprise adoption of Claude",
    minutes: 60,
    group: "交付",
    framework: "Activation / Acceleration / Expansion 三阶段加 J 曲线",
    essence: [
      "买了企业版不等于业务结果。Activation 让组织能用敢用知道为什么用，成功标准不是全员开通，而是首批完成真实任务、出现可复述小胜利；Acceleration 用治理与 CoE 把试点变系统；Expansion 从提效走向转型。",
      "CoE 三职能：Enable 让团队更容易成功、Standardize 把有效做法变默认、Guard 守安全质量成本。只审批采用变慢，只布道不治理规模化失控。",
      "生产力 J 曲线：引入初期先变慢（学新交互、新旧并行、审查标准未定），随后技能资产信任积累加速超基线。启动就说清前几周可能慢，学习期看完成数与摩擦，成熟期看周期与吞吐，并设止损点。",
      "Champions 是毛细血管，Train the Trainer 复制培训能力。采用漏斗逐层干预：开通 → 激活 → 周活 → 深度使用 → 资产复用 → 业务结果。采用率是中间变量，业务结果是最终变量。",
    ],
    url: "https://anthropic-partners.skilljar.com/path/claude-fde/driving-enterprise-adoption-of-claude",
    note: "FDE 专属",
  },
] as const;

export interface FdeStage {
  stage: string;
  title: string;
  points: string;
  output: string;
}

export const FDE_STAGES: readonly FdeStage[] = [
  { stage: "0", title: "进入对齐", points: "访谈 sponsor、业务、工程、IT 安全、财务；确认 30 天后要做扩 / 改 / 停哪个决策；定时间、人数、预算与数据边界。", output: "一页目标与决策框架" },
  { stage: "1", title: "资格审查", points: "候选用例按量级、复杂度、可测量性、就绪度四标准打分附证据，分边际与结构性收益，选 2–3 个团队验证可复制。", output: "评分表与落选去向" },
  { stage: "2", title: "基线指标", points: "拉历史数据选可比样本，定主指标、护栏、采用与成本，定数据源、取数人、频率与成功 / 停止阈值。", output: "ROI 计分卡 v0" },
  { stage: "3", title: "试点切分", points: "定工作流、样本量、完成定义与不做清单；备任务包模板、CLAUDE.md、命令插件与测试护栏，安全权限预检。", output: "试点设计一页纸" },
  { stage: "4", title: "首批激活", points: "Champion 先行、普通用户跟进，预配置入口造首胜，每日收摩擦、每周 office hour，公开小胜利与失败修正。", output: "激活与摩擦清单" },
  { stage: "5", title: "资产沉淀", points: "Champion 产出 CLAUDE.md、命令、技能、插件与 FAQ，非作者复用验证，Train the Trainer 陪跑，CoE 收录分发。", output: "可复用资产包" },
  { stage: "6", title: "采用质量管理", points: "周看采用漏斗、质量返工、缺陷审查、成本用量与支持，落后团队靠同伴导师与经理对齐。", output: "周看板" },
  { stage: "7", title: "Day 30 决策", points: "同口径前后对比、真实演示、诚实呈现失败样本，给出扩 / 改 / 停建议与资源需求。", output: "决策汇报" },
  { stage: "8", title: "分阶段推广", points: "每波复用资产并记录效果，分层培训认证，CoE 治理；新用例重新资格审查，不免检。", output: "推广波次计划" },
] as const;

/** 可直接复制填写的试点计划模板（综合推演，非课程模板原件）。 */
export const FDE_PILOT_TEMPLATE = `# 客户试点计划模板

## A 基本信息
| 字段 | 填写 |
|---|---|
| 客户 / 部门 / 试点名 | |
| Sponsor / Pilot Lead / FDE / Champion / IT 安全接口 | |
| 起止与汇报决策日期 | |
| 类型（30 天激活 / 8–12 周试点） | |
| 决策问题（扩 / 改 / 停各需什么证据） | |

## B 用例资格审查（每项 1–5 分，必须附证据）
| 标准 | 证据 | 评分 |
|---|---|---|
| 量级（频次 / 人时 / 积压 / 关键路径） | | |
| 复杂度（拆解 / 上下文 / 验证） | | |
| 可测量性（指标 / 数据源 / 取数人） | | |
| 就绪度（团队 / 负责人 / 权限 / 时间） | | |
| 收益类型（边际 / 结构性）与理由、风险等级 | | |
| 入选结论与落选去向 | | |

## C 范围样本
包含的工作流 / 团队 / 系统；样本清单与量；完成定义；不做清单；范围变更规则与 backlog 位置。

## D 基线指标（Day 1 前采集，冻结口径）
| 指标 | 基线 | 定义公式 | 数据源 / 取数人 | 频率 | 成功阈值 | 停止阈值 |
|---|---|---|---|---|---|---|
| 主指标 | | | | | | |
| 护栏（返工 / 缺陷 / 审查） | | | | | | |
| 采用（激活 / 周活 / 深度） | | | | | | |
| 满意度 | | | | | | |
| 成本 | | | | | | |

## E 参与者角色
Cohort 名单与分组（power users / 普通用户 / 怀疑者构成）；每人时间配额；Champion 职责与产出；经理支持方式。

## F 资产环境
CLAUDE.md 位置与负责人；命令 / 技能 / 插件清单；连接器与 MCP 审批状态；账号权限、数据边界与审计；用量上限与看板；支持渠道与响应人。

## G 执行节奏
Pre-kickoff 清单；每周目标与出口标准；周会 / office hour / CoE 时间；中期复盘；Day 30 showcase 议程与演示人。

## H 培训沟通
分层对象、目标、形式与日期；讲师名单；领导沟通要点；Showcase 机制；FAQ 与反对意见处理。

## I 风险预防
主要风险、早期信号、预防与负责人；数据集成风险；安全合规与成本；J 曲线口径；止损与转向条件。

## J ROI 计分卡
| 项目 | 试点前 | 试点后 | 口径说明 |
|---|---|---|---|
| 周期 / 人时 / 吞吐 | | | |
| 质量返工缺陷 | | | |
| 全部成本（license / 用量 / 内部时间 / 辅导 / 审查） | | | |
| 已实现收益与领先指标 | | | |
| 未计入收益与敏感假设 | | | |

## K 交接推广
资产交接清单；Champion 后续职责与时间；CoE 接管；下一波团队、用例、培训与治理；复盘结论与遗留问题。
`;
