/**
 * X 精选：从 X 抓取、核实原文后整理的方法论与案例。
 *
 * 新增一条：在 X_PICKS 数组末尾追加一个对象即可，字段如下——
 *   id        唯一锚点 id（英文小写连字符，搜索与页内定位用）
 *   group     所属分组，必须是 X_PICK_GROUPS 里的 name 之一
 *   title     中文标题（自己拟，不照抄原帖标题党）
 *   author    作者显示名
 *   handle    作者 handle（不带 @）
 *   date      原帖日期 YYYY-MM-DD
 *   url       原帖完整链接（必须经核实可打开）
 *   tags      中文主题标签 2-3 个
 *   summary   150-300 字要点提炼（自己的话转述，引用原文不超过一句短句）
 *   why       为什么值得看（1-2 句，联系本站主题）
 * 页面、⌘K 搜索索引与 sitemap 会自动收录新条目，无需改其他文件。
 * 后续迁 CMS 时，本文件字段与后端记录一一对应即可。
 */

export type XPickGroupName =
  | "供应链与企业软件"
  | "FDE 与企业落地"
  | "Agent 工程"
  | "独立开发";

export interface XPick {
  id: string;
  group: XPickGroupName;
  title: string;
  author: string;
  handle: string;
  date: string;
  url: string;
  tags: readonly string[];
  summary: string;
  why: string;
}

export const X_PICK_GROUPS: readonly {
  name: XPickGroupName;
  latin: string;
  lede: string;
}[] = [
  {
    name: "供应链与企业软件",
    latin: "SUPPLY CHAIN & ENTERPRISE",
    lede: "采购、库存、ERP 与通用企业软件的护城河——SAP MM 的地形，换个 AI 视角再看一遍。",
  },
  {
    name: "FDE 与企业落地",
    latin: "FORWARD DEPLOYED",
    lede: "驻场交付的真实工作：先证明，再上线；厂商手册之外的盲区与职业定位。",
  },
  {
    name: "Agent 工程",
    latin: "AGENT ENGINEERING",
    lede: "工具设计、上下文与 harness：一线团队怎么把 agent 从演示做成稳定产出。",
  },
  {
    name: "独立开发",
    latin: "INDIE BUILDING",
    lede: "一个人做产品的真实命中率与姿势：小额下注、公开记录、把非核心活整包给 agent。",
  },
];

export const X_PICKS: readonly XPick[] = [
  {
    id: "ai-discovery-distributor",
    group: "供应链与企业软件",
    title: "先算账再写代码：给一家 3.5 亿美元分销商做 AI 发现的 17 步",
    author: "Josh",
    handle: "joshcons0",
    date: "2026-12-04",
    url: "https://x.com/joshcons0/status/2128652575113134575",
    tags: ["供应链", "采购", "企业 AI 发现"],
    summary:
      "作者用一家假设的工业分销商（1.4 万 SKU、180 家供应商、6500 万美元库存、跑了 18 年的 ERP）演示企业 AI 的 discovery 全流程：先向管理层要财务、组织、技术、运营、战略五类材料再访谈；高管定经济授权，员工给运营现实；跟着真实交易走而不是听岗位描述，用历史交易重建流程。采购场景拆得最细：团队每周五手动看库存下 PO，表面机会是自动化周五报表，真问题可能是能否每天按需求、库存与供应商交期评估每个 SKU。决策被分成四类——确定性规则用普通软件、非结构化处理用 AI 加验证、有界判断用模型组合、自由裁量留给人；机会价值要「承销」，省下的工时不等于 EBITDA。注意：公司与数字均为假设示例，非真实案例。",
    why: "与 SAP MM 最贴的一条：采购、库存、PO、供应商交期、ERP 周边表格全是熟悉的地形，只是换成了 AI 实施视角的算账方法。",
  },
  {
    id: "innovators-dillma",
    group: "供应链与企业软件",
    title: "创新者的 DiLLMa：LLM 是低端颠覆者，还是会被颠覆的那一个？",
    author: "Alex Danco",
    handle: "Alex_Danco",
    date: "2026-12-07",
    url: "https://x.com/Alex_Danco/status/2129957451847864729",
    tags: ["企业软件", "颠覆理论", "AI 成本结构"],
    summary:
      "a16z 的 Alex Danco 借《创新者的窘境》30 周年重提原版颠覆理论——它讲的是成本结构而非泛泛的「变革」：在位者不断过度服务客户，新进入者用更便宜、够用的方案从低端切入。LLM 两头都占：一方面，企业内部用 LLM 现做专用软件，跳过了通用软件最贵的部分——为适配百万客户而打磨的设计品味，这是经典低端颠覆；另一方面，LLM 本身爱「过度思考」、推理成本高、估值又要求高毛利，反而可能被更便宜的 System One 决策模型加写得克制的传统软件从低端反颠覆。判断一家 AI 应用长期是颠覆者还是被颠覆者，要看这两种效应哪个更强。",
    why: "直接关系到 SAP 这类通用企业软件的护城河还剩多少，值得对照 SAP 的 Joule 路线读。",
  },
  {
    id: "enterprise-ai-engineering",
    group: "供应链与企业软件",
    title: "企业 AI 进入工程化：从「买最强模型」到「围绕私有数据与流程部署」",
    author: "qinbafrank",
    handle: "qinbafrank",
    date: "2026-07-14",
    url: "https://x.com/qinbafrank/status/2076839550119444702",
    tags: ["企业 AI 工程化", "垂直 SaaS", "多模型"],
    summary:
      "中文长文，论点是企业选模型的目标函数已变成任务净价值（成功概率×业务价值−推理成本−风险损失），于是形成多模型、多模块的复合系统：中央建有限的合规模型池与统一治理面，业务部门按场景调用。价值沉淀在能控制上下文、权限、工作流、行动与结果反馈的层；垂直 SaaS 掌握工作入口、业务对象、行业规则和最终执行，因此能把便宜模型包装成高价值业务结果，而薄封装应用会被模型厂商或云厂商替代。作者还对比了传统 SaaS 实施（fit-gap→配置→迁移→UAT→上线）与 AI 实施（场景筛选→权限→评测集→路由→人工复核→持续监控）的根本差异。文末有赞助商信息，阅读时需打折。",
    why: "「垂直 SaaS 控制业务执行层」正是 SAP 的位置，这篇帮你把 SAP MM 知识放进企业 AI 的价值链里定位。",
  },
  {
    id: "fde-evals-first",
    group: "FDE 与企业落地",
    title: "FDE 第一课：为什么先学 evals，再学别的",
    author: "Nicolò Tognoni",
    handle: "Nicolo_Tognoni",
    date: "2026-12-07",
    url: "https://x.com/Nicolo_Tognoni/status/2129944278956650498",
    tags: ["FDE", "企业 AI 落地", "评测"],
    summary:
      "一位在职 FDE 把工作拆成 understand / prove / ship 三段，指出多数人学第一和第三段，而项目成败在中间的「证明」段。核心主张是演示给人感觉、评测给人证据。方法上：从业务结果出发，用 20–50 个真实失败案例起步；先读约 100 条真实轨迹做错误分析、按频次和影响排序，再决定评什么；评分器分代码、模型、人工三类，能写成 if-else 的用代码、需要判断的才用 LLM；LLM 裁判要用 pass/fail 并同时看两个数（放行好结果的比例、抓住坏结果的比例），否则 90% 准确率可能什么都抓不住；能力集与回归集分开，非确定性系统要看 pass^k 而非单次通过。文末附 30 天学习计划。",
    why: "把 Anthropic 官方 evals 方法翻译成 FDE 日常动作的实操版，可直接对照站内的 FDE 学习路径笔记。",
  },
  {
    id: "anthropic-enterprise-playbook",
    group: "FDE 与企业落地",
    title: "Anthropic 企业 Agent 实战手册为什么是好教材——以及它的盲区",
    author: "Roland.W",
    handle: "rwayne",
    date: "2026-12-08",
    url: "https://x.com/rwayne/status/2130165464181645464",
    tags: ["FDE", "企业 Agent 交付", "Anthropic"],
    summary:
      "作者评论并全文翻译了 Anthropic 企业部署团队公开的 13 步流程（筛场景、调研设计、开发评测、生产并行试运行、上线签字、持续维护），肯定它克制、贴近一线：先排除普通代码能解决的问题、开发前书面定验收标准、用真实生产数据建评测集、权限与合规申请要在第一天就提交。同时指出厂商立场带来的两个盲区：一是真实部署多为混合模型，设计阶段可用云端大模型，运行阶段受数据安全和投入产出比约束，常要本地或开源模型；二是手册默认用通用大模型加提示词学业务，忽略了后训练的专业领域小模型在规则密集场景可能更准、更便宜。评论与译文在同一帖内，注意区分。",
    why: "与 FDE 学习直接相关，中文评论部分提供了「不全盘照搬厂商手册」的批判视角，适合与官方路径对照读。",
  },
  {
    id: "andrew-ng-fde",
    group: "FDE 与企业落地",
    title: "FDE 很热，但 AI Engineer 的岗位会多得多——吴恩达的冷静判断",
    author: "Andrew Ng",
    handle: "AndrewYNg",
    date: "2026-06-01",
    url: "https://x.com/AndrewYNg/status/2061477558693384395",
    tags: ["FDE", "职业路径"],
    summary:
      "吴恩达指出 FDE（前线部署工程师）源于约二十年前的 Palantir，如今因「把现成 LLM 改造成贴合企业业务的 agentic workflow」工作量巨大而复兴，OpenAI 和 Anthropic 都在组建 FDE 团队；FDE 除了技术还要沟通与业务能力，能帮客户定优先级，也能对不切实际的需求说不。但他判断 AI Engineer 岗位总量会远超 FDE：企业只会接受少数外部 FDE 驻场，却想让大量自有员工做项目；且 FDE 天然绑定单一厂商、牺牲客户的选择权。他预测 AI Engineer 会像当年的软件工程师一样分化出 Evals、Harness、LLMOps、AI FDE 等细分角色，眼下通才型 AI 工程师需求最旺。",
    why: "校准 FDE 路径的定位：FDE 是切入点，通才 AI 工程能力才是更宽的护城河。",
  },
  {
    id: "automation-is-a-lie",
    group: "FDE 与企业落地",
    title: "「自动化是个谎言」：Dan Shipper 谈企业 super-agent 与 FDE",
    author: "Lenny Rachitsky",
    handle: "lennysan",
    date: "2026-05-25",
    url: "https://x.com/lennysan/status/2058914803360600238",
    tags: ["FDE", "企业 Agent 落地"],
    summary:
      "Lenny 总结 Every 的 Dan Shipper 的十条判断，最锋利的几条：未来工作发生在 Codex / Claude Code 内部，是把 SaaS 工具搬进 agent，而不是把 AI 塞进 SaaS；「自动化是个谎言」——每套自动化都需要人维护，Every 极度 AI 化却仍在扩招；企业不会人手一个个人 agent（没人维护就废掉），胜出模式是全公司一个 super-agent，由一位 FDE 或懂 AI 的人专职维护，再逐步分化出团队 agent；SaaS 不会死，agent 需要自己的席位、token 成本由用户承担，反而给 SaaS 带来新需求；软件要为「人和 agent 一起用」而设计，需要审批流、日志与回滚。",
    why: "其中几条几乎就是 FDE 岗位说明书：驻场维护企业 agent 并让它持续可用，正是这条路径要练的活。",
  },
  {
    id: "boris-claude-code-workflow",
    group: "Agent 工程",
    title: "Claude Code 创造者本人怎么用 Claude Code：原味配置 + 验证闭环",
    author: "Boris Cherny",
    handle: "bcherny",
    date: "2026-01-02",
    url: "https://x.com/bcherny/status/2007179832300581177",
    tags: ["Claude Code", "工作流"],
    summary:
      "Boris 说自己的配置「出乎意料地原味」，重点不在花哨定制，而在工作习惯：终端里并行跑 5 个 Claude（编号标签加系统通知），网页端再跑 5–10 个，本地、网页、手机之间交接会话；多数会话先用 Plan mode 来回打磨计划，计划定稿后切自动接受编辑、通常一次成型；团队共用一份入 git 的 CLAUDE.md，Claude 一犯错就把教训写进去，PR 里 @claude 自动沉淀；高频内循环做成 slash command 和 subagent；权限上不用跳过权限的危险开关，而是预授权已知安全的命令。他认为最重要的一条是给 Claude 验证自己工作的手段——能自测的反馈闭环能把产出质量提升 2–3 倍。",
    why: "主智能体派子智能体、规则文件沉淀教训——这套编排方式的官方源头版本，可直接对照本站的开发流程。",
  },
  {
    id: "see-like-an-agent",
    group: "Agent 工程",
    title: "像 Agent 一样看世界：Claude Code 团队的工具设计教训",
    author: "Thariq Shihipar",
    handle: "trq212",
    date: "2026-02-27",
    url: "https://x.com/trq212/status/2027463795355095314",
    tags: ["Agent 工程", "Harness 设计"],
    summary:
      "Claude Code 团队工程师长文，核心论点是 agent harness 最难的是设计它的「行动空间」——工具要按模型自身的能力来塑形，而不是按人的直觉。文中复盘了三个真实迭代：提问工具试了三种方案（塞进计划工具、约定输出格式、最终独立成 AskUserQuestion 工具），前两种分别败于语义混淆和格式不可靠；TodoWrite 在模型变强后从助力变成束缚（提醒反而让模型不敢改计划），于是换成支持依赖与子智能体协作的 Task 工具；搜索接口放弃 RAG 向量库，改让 Claude 自己用 grep 找上下文。结论是：工具设计要靠观察模型输出、不断实验，且模型升级后旧工具可能需要推翻重来。",
    why: "给客户设计 agent 工具集时，这套「观察—实验—随模型能力更新工具」的方法论比任何框架选型都值钱。",
  },
  {
    id: "harness-engineering",
    group: "Agent 工程",
    title: "Harness Engineering：给现成 Agent 做「集成点工程」",
    author: "Dex Horthy",
    handle: "dexhorthy",
    date: "2025-11-04",
    url: "https://x.com/dexhorthy/status/1985699548153467120",
    tags: ["Agent 工程", "上下文工程"],
    summary:
      "12-Factor Agents 作者 Dex 提出新概念 harness engineering：context engineering 是「如何把上下文喂给 LLM 拿到最好结果」，而当你用的是 Claude Code 这类现成 agent 时，你真正能工程化的是它的集成点——commands、hooks、skills、subagents、MCP 配置等消费者侧的插件层。他强调三层递进：不懂 LLM 的直觉就做不好 context engineering，不懂 context engineering 就做不好 harness engineering。也就是说，用好 agent 的能力不是写一句好 prompt，而是系统地设计 agent 周围的那圈配置与工具，让它在你的项目里稳定产出。",
    why: "规则文件、自定义技能、子智能体编排正是 harness engineering，这条帖子给了它一个名字和理论框架。",
  },
  {
    id: "marc-lou-36-products",
    group: "独立开发",
    title: "36 个产品、$3M、一个人：Marc Lou 的十年复盘（自述数字）",
    author: "Marc Lou",
    handle: "marclou",
    date: "2026-09-07",
    url: "https://x.com/marclou/status/2096911867516252385",
    tags: ["独立开发", "Build in Public"],
    summary:
      "Marc Lou 自述 solo 做 36 个 startup 累计收入 $3M、85% 毛利、无融资。路径并不光鲜：先失败 5 年、2021 年回去上班，看到 Pieter Levels 的路子后重新开始做小产品并公开记录；2021–2022 两年平淡，2023 年 ShipFast 才做出第一个百万。他总结的教训是别对项目产生情感依恋——一切终将归零，所以持续 ship；36 个产品里 50% 从未赚过钱，只有 11% 赚到像样的钱。他的心法是「不按年想、不做大梦，按周想」：小项目快速做、更快放弃，用高频小额下注换命中率，并保持乐观与过程愉快。",
    why: "对个人产品是最现实的预期管理：命中率本就低，关键是把单个项目的投入压到「输得起」，并公开记录攒分发。",
  },
  {
    id: "levelsio-claude-code-vlog",
    group: "独立开发",
    title: "一句话让 Claude Code 剪完 10 分钟 vlog：它自己搭了整条流水线",
    author: "Pieter Levels",
    handle: "levelsio",
    date: "2026-11-01",
    url: "https://x.com/levelsio/status/2116959423117857026",
    tags: ["独立开发", "Claude Code 实战"],
    summary:
      "Pieter Levels 把 DJI 拍的素材拷进文件夹，只对 Claude Code 说了一句「剪成 10 分钟 vlog」，它自行组装了完整工作流：用 mlx-whisper 在本地转写带时间戳的文本，把视频帧抽成网格图让模型「看」画面，用 SpeechBrain 声纹模型区分谁在说话，用 OpenCV 人脸检测做封面，剪辑决策落成一份 JSON 切点清单，最后用 Pillow 加字幕。他强调这些步骤他一个都没要求、事前也不知道，是事后被问起才去查的；只做了少量微调，并说没有 AI 剪辑他根本不会坚持拍 vlog——雇人更麻烦。",
    why: "「agent 自主选工具链」的活样本，也示范了独立开发者把非核心活整包外包给 agent 的姿势。",
  },
];
