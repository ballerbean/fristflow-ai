"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { copyText } from "@/lib/clipboard";
import {
  GATE_STORAGE_KEY,
  emptyGates,
  gateCount,
  readGates,
  serializeGates,
  type GateKey,
  type Gates,
} from "@/lib/english-methodology";
import styles from "./methodology.module.css";

interface Drill {
  idx: string;
  title: string;
  items: string[];
}

interface Stage {
  key: GateKey;
  id: string;
  tag: string;
  title: string;
  badge: string;
  drills: Drill[];
  gate: string;
  pair: { href: string; label: string }[];
}

const STAGES: Stage[] = [
  {
    key: "s1",
    id: "stage-1",
    tag: "Stage 01 · 打基础",
    title: "新概念英语 1 册",
    badge: "教材主线",
    drills: [
      { idx: "A", title: "课文精学", items: ["跟读模仿语音语调", "背诵 72 篇对话"] },
      { idx: "B", title: "句型操练", items: ["反复替换练习", "日常场景套用"] },
      { idx: "C", title: "语音强化", items: ["音标系统学习", "录音对比纠音"] },
    ],
    gate: "能脱口而出日常简单对话",
    pair: [
      { href: "#prompt-1", label: "01 词汇" },
      { href: "#prompt-2", label: "02 对话" },
      { href: "#prompt-3", label: "03 语法" },
    ],
  },
  {
    key: "s2",
    id: "stage-2",
    tag: "Stage 02 · 扩展表达",
    title: "新概念英语 2 册",
    badge: "教材主线",
    drills: [
      { idx: "A", title: "课文精读", items: ["复述故事情节", "积累地道表达"] },
      { idx: "B", title: "口头复述", items: ["限时 15 分钟讲故事", "录音后自我评价"] },
      { idx: "C", title: "词汇活用", items: ["造句输出练习", "场景化记忆"] },
    ],
    gate: "能流畅讲述 2 分钟以上的故事",
    pair: [
      { href: "#prompt-4", label: "04 计划" },
      { href: "#prompt-5", label: "05 写作" },
    ],
  },
  {
    key: "s3",
    id: "stage-3",
    tag: "Stage 03 · 生活口语",
    title: "泛看美剧",
    badge: "真实语料",
    drills: [
      { idx: "A", title: "剧情跟读", items: ["影子跟读法", "模仿语气情绪"] },
      { idx: "B", title: "地道表达", items: ["收集口语句型", "情景对话套用"] },
      { idx: "C", title: "场景模拟", items: ["角色扮演对话", "发散 / 拓展场景"] },
    ],
    gate: "能熟练进行日常对话",
    pair: [{ href: "#prompt-6", label: "06 真实口语模式" }],
  },
];

interface Prompt {
  id: string;
  num: string;
  title: string;
  en: string;
  stage: string;
  zh: string;
  text: string;
  note?: ReactNode;
}

const PROMPTS: Prompt[] = [
  {
    id: "prompt-1",
    num: "01",
    title: "每日词汇构建",
    en: "Daily Vocabulary Builder",
    stage: "阶段 01",
    zh: "按主题分类批量吃下高频词，每个词带发音、使用场合、例句和记忆点。",
    text: "Teach me the 200 most commonly used English words in everyday conversations. Organize them into categories: greetings, food, asking for directions, questions, time, emotions. For each one, include pronunciation, when to use it, an example sentence, and memorable tips.",
  },
  {
    id: "prompt-2",
    num: "02",
    title: "以说带学",
    en: "Learning by Speaking",
    stage: "阶段 01",
    zh: "与 AI 全英文对话，即时纠错、简单解释、给出更地道的说法——对应「句型操练 / 日常场景套用」。",
    text: "Have an English conversation with me about something like (ordering food / asking for directions / meeting someone). I'll write in English. You reply in English, correct my mistakes right away, explain them simply, and suggest more natural alternatives.",
    note: "括号内可替换为任意场景：点餐 / 问路 / 初见某人……",
  },
  {
    id: "prompt-3",
    num: "03",
    title: "简明语法",
    en: "Simple and Clear Grammar",
    stage: "阶段 01",
    zh: "只学口语真正用得上的语法，拒绝复杂规则。",
    text: "Teach me the English grammar I'll need for conversation. I don't want complicated rules. Focus on everyday expressions, simple explanations, practical conjugations, and the most common mistakes.",
  },
  {
    id: "prompt-4",
    num: "04",
    title: "30 天在家学习计划",
    en: "30-Day Home Study Plan",
    stage: "阶段 02",
    zh: "让 AI 排一份可执行的家庭学习日程：影视、频道、播客、每日口语、跟读全覆盖。",
    text: "Create a 30-day English study plan I can follow at home. Include movie/TV show recommendations, beginner YouTube channels, podcasts, daily speaking practice, shadowing exercises, and…",
    note: (
      <>
        原推此条被「Show more」折叠截断，末尾省略号为原文状态；使用时自行补完，如接{" "}
        <code>a weekly review routine</code>。
      </>
    ),
  },
  {
    id: "prompt-5",
    num: "05",
    title: "提升写作",
    en: "Improving Writing Skills",
    stage: "阶段 02",
    zh: "30 天写作计划：每日任务、造句练习、常见错误、短写作、小测闭环——对应「造句输出练习」。",
    text: "Create a plan to improve my English writing skills within 30 days. Include daily tasks, sentence-building exercises, common mistakes, short writing tasks, and mini tests.",
  },
  {
    id: "prompt-6",
    num: "06",
    title: "真实口语模式",
    en: "Real Speech Patterns",
    stage: "阶段 03",
    zh: "100 个生活化表达：寒暄、连接词、语气填充词、俚语、正式与随意语体对比——对应「收集口语句型」。",
    text: "Give me 100 English expressions used in everyday life. Include casual greetings, conjunctions, filler words, slang expressions, the difference between formal and casual language, and answers to frequently asked questions.",
  },
];

const GATES: { key: GateKey; stage: string; title: string; how: string }[] = [
  {
    key: "s1",
    stage: "Stage 01",
    title: "能脱口而出日常简单对话",
    how: "问候、点餐、问路、时间、情绪，不卡壳、不需要先在脑中翻译",
  },
  {
    key: "s2",
    stage: "Stage 02",
    title: "能流畅讲述 2 分钟以上的完整故事",
    how: "录音回听：无明显停顿、无中式直译、时态基本正确",
  },
  {
    key: "s3",
    stage: "Stage 03",
    title: "能熟练进行日常对话",
    how: "跟得上美剧场景，并完成角色扮演与拓展场景输出",
  },
];

const RULES: { title: string; body: ReactNode }[] = [
  {
    title: "先口语后语法。",
    body: "语法只学到「够用」（提示词 03），省下的时间全部还给对话与跟读。",
  },
  {
    title: "一切练习都录音。",
    body: "音标纠音、口头复述、影子跟读全靠回听发现问题——不录音等于白练。",
  },
  {
    title: "纠错闭环当天完成。",
    body: "对话练习要求 AI 即时改错并给更自然的说法（提示词 02），错误过夜就固化。",
  },
  {
    title: "30 天一个周期。",
    body: "用提示词 04 / 05 生成计划，周期末对照过关清单自评；未达标原地再跑一周期，不跳级。",
  },
];

const TOC = [
  { href: "#roadmap", label: "Ⅰ 三阶段路线" },
  { href: "#prompts", label: "Ⅱ 六段提示词" },
  { href: "#gates", label: "Ⅲ 过关清单" },
  { href: "#rules", label: "Ⅳ 执行纪律" },
];

function SectionHead({
  no,
  title,
  desc,
}: {
  no: string;
  title: string;
  desc: string;
}) {
  return (
    <div className={styles.secHead}>
      <span aria-hidden="true" className={styles.secNum}>
        {no}
      </span>
      <h2 className={`u-section ${styles.secTitle}`}>{title}</h2>
      <p className={styles.secSub}>{desc}</p>
    </div>
  );
}

function CopyPromptButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  async function handleCopy() {
    await copyText(text);
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  }

  return (
    <>
      <button
        className={copied ? `${styles.copy} ${styles.copyDone}` : styles.copy}
        onClick={handleCopy}
        type="button"
      >
        {copied ? "已复制" : "复制"}
      </button>
      <span aria-live="polite" className="visually-hidden">
        {copied ? "已复制到剪贴板" : ""}
      </span>
    </>
  );
}

export default function Methodology() {
  const [gates, setGates] = useState<Gates>(emptyGates);

  useEffect(() => {
    try {
      setGates(readGates(window.localStorage.getItem(GATE_STORAGE_KEY)));
    } catch {
      // localStorage 被禁用时保持全未勾选，页面其他功能不受影响。
    }
  }, []);

  const done = gateCount(gates);

  function toggleGate(key: GateKey) {
    setGates((previous) => {
      const next = { ...previous, [key]: !previous[key] };
      try {
        window.localStorage.setItem(GATE_STORAGE_KEY, serializeGates(next));
      } catch {
        // 存不进去就只在本次会话生效，不回滚 UI。
      }
      return next;
    });
  }

  return (
    <div className={styles.page}>
      <div className="container">
        <header className={styles.masthead}>
          <p className={`u-label-latin ${styles.kicker}`}>
            Methodology · Fluent English Speaking
          </p>
          <h1 className={`u-chapter ${styles.title}`}>
            目标：流利英语口语<span className={styles.dot}>。</span>
          </h1>
          <p className={styles.lede}>
            一条三阶段主线——教材打底、表达扩展、真实语料，每阶段拆成三个练习项与具体练法；
            配六段可直接粘贴给 ChatGPT 的提示词，把路线落成每天的输出。
          </p>
          <p className={styles.source}>
            <b>来源 A</b> · X @benselinsu「6 个 ChatGPT 学英语提示词」串（2026-11-14，土耳其语原文经
            Grok 翻译，本页照录英文译文）
            <br />
            <b>来源 B</b> · 「流利英语口语」三阶段思维导图 · 整理 2026-11-15
          </p>
        </header>

        <nav aria-label="本页目录" className={styles.toc}>
          {TOC.map((item) => (
            <a href={item.href} key={item.href}>
              {item.label}
            </a>
          ))}
        </nav>

        <section className={styles.section} id="roadmap">
          <SectionHead
            desc="顺序不可跳：每阶段以过关标准为准，达标才进下一阶段。提示词按阶段搭配使用。"
            no="Ⅰ"
            title="三阶段路线"
          />
          <div className={`${styles.secBody} ${styles.stages}`}>
            {STAGES.map((stage) => (
              <article className={styles.stage} id={stage.id} key={stage.key}>
                <span
                  aria-hidden="true"
                  className={
                    gates[stage.key] ? `${styles.node} ${styles.nodePass}` : styles.node
                  }
                />
                <p className={styles.stageTag}>{stage.tag}</p>
                <h3 className={styles.stageTitle}>
                  {stage.title}
                  <span className={styles.stageBadge}>{stage.badge}</span>
                </h3>
                <div className={styles.drills}>
                  {stage.drills.map((drill) => (
                    <div className={styles.drill} key={drill.idx}>
                      <h4>
                        {drill.title}
                        <span className={styles.drillIdx}>{drill.idx}</span>
                      </h4>
                      <ul>
                        {drill.items.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
                <p className={styles.stageGate}>
                  <span className={styles.stageGateLabel}>过关标准</span>
                  <b>{stage.gate}</b>
                </p>
                <p className={styles.pair}>
                  → 搭配{" "}
                  {stage.pair.map((link, index) => (
                    <span key={link.href}>
                      {index > 0 && " · "}
                      <a href={link.href}>{link.label}</a>
                    </span>
                  ))}
                </p>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.section} id="prompts">
          <SectionHead
            desc="英文原文照录，粘贴给 ChatGPT 即可使用；圆括号处换成你自己的场景。"
            no="Ⅱ"
            title="六段 ChatGPT 提示词"
          />
          <div className={`${styles.secBody} ${styles.promptList}`}>
            {PROMPTS.map((prompt) => (
              <article className={styles.prompt} id={prompt.id} key={prompt.id}>
                <span aria-hidden="true" className={styles.promptNum}>
                  {prompt.num}
                </span>
                <div>
                  <div className={styles.promptHead}>
                    <h3 className={styles.promptTitle}>{prompt.title}</h3>
                    <span className={styles.promptEn}>{prompt.en}</span>
                    <span className={styles.promptStage}>{prompt.stage}</span>
                  </div>
                  <p className={styles.promptZh}>{prompt.zh}</p>
                  <div className={styles.promptBody}>
                    <span className={styles.promptLabel}>Prompt · EN</span>
                    <CopyPromptButton text={prompt.text} />
                    <p className={styles.promptText}>{prompt.text}</p>
                  </div>
                  {prompt.note && <p className={styles.promptNote}>{prompt.note}</p>}
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.section} id="gates">
          <SectionHead
            desc="三条全部过关即达目标。勾选进度只存在本机浏览器，路线图上同步点亮。"
            no="Ⅲ"
            title="过关清单"
          />
          <div className={styles.secBody}>
            <div className={styles.gates}>
              {GATES.map((gate) => (
                <label
                  className={
                    gates[gate.key] ? `${styles.gateRow} ${styles.gateRowDone}` : styles.gateRow
                  }
                  key={gate.key}
                >
                  <span className={styles.gateStage}>{gate.stage}</span>
                  <input
                    checked={gates[gate.key]}
                    className={styles.gateCheck}
                    onChange={() => toggleGate(gate.key)}
                    type="checkbox"
                  />
                  <span className={styles.gateText}>
                    <b>{gate.title}</b>
                    <span className={styles.gateHow}>{gate.how}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className={styles.progressWrap}>
              <div
                aria-valuemax={3}
                aria-valuemin={0}
                aria-valuenow={done}
                className={styles.progressTrack}
                role="progressbar"
              >
                <div
                  className={styles.progressFill}
                  style={{ width: `${(done / 3) * 100}%` }}
                />
              </div>
              <span
                aria-live="polite"
                className={
                  done === 3 ? `${styles.progressText} ${styles.progressDone}` : styles.progressText
                }
              >
                {done === 3 ? "3 / 3 · 目标达成" : `${done} / 3 过关`}
              </span>
            </div>
          </div>
        </section>

        <section className={styles.section} id="rules">
          <SectionHead
            desc="路线谁都会抄，拉开差距的是这四条有没有真的执行。"
            no="Ⅳ"
            title="四条执行纪律"
          />
          <ol className={`${styles.secBody} ${styles.rules}`}>
            {RULES.map((rule, index) => (
              <li key={rule.title}>
                <span aria-hidden="true" className={styles.rulesNum}>
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span>
                  <b>{rule.title}</b>
                  {rule.body}
                </span>
              </li>
            ))}
          </ol>
        </section>

        <p className={styles.footnote}>
          提示词英文原文逐字照录自截图；思维导图三级结构（阶段 → 练习项 → 具体练法）完整保留。
          本页已并入站内，勾选进度只保存在你的浏览器。
        </p>

        <p className={styles.back}>
          <Link href="/ai/works">← 全部作品</Link>
        </p>
      </div>
    </div>
  );
}
