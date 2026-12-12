"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { copyText } from "@/lib/clipboard";
import {
  ACCENT_SWATCHES,
  DEFAULT_TOKEN_SETTINGS,
  TEMPERATURE_RAMPS,
  TOKEN_STORAGE_KEY,
  buildTokenCss,
  formatRatio,
  parseTokenSettings,
  tokenSummary,
  type Temperature,
  type TokenSettings,
} from "@/lib/token-console";
import styles from "./console.module.css";

const TELL_ITEMS = [
  { key: "slopGrad", label: "科技渐变 · 铺满一切" },
  { key: "slopBlur", label: "玻璃拟态 · 无高度体系硬加模糊" },
  { key: "slopRail", label: "卡片左侧彩色竖条" },
  { key: "slopTopper", label: "图标方块压在标题上" },
  { key: "slopEqual", label: "等宽三栏 · 行长约束全丢" },
  { key: "slopStat", label: "超大装饰数字填空白" },
] as const;

type TellKey = (typeof TELL_ITEMS)[number]["key"];

const EMPTY_TELLS: Record<TellKey, boolean> = {
  slopGrad: false,
  slopBlur: false,
  slopRail: false,
  slopTopper: false,
  slopEqual: false,
  slopStat: false,
};

const DENSITY_OPTIONS: { value: number; label: string }[] = [
  { value: 0.75, label: "紧凑" },
  { value: 1, label: "舒适" },
  { value: 1.4, label: "宽松" },
];

const TEMPERATURE_OPTIONS: Temperature[] = ["warm", "neutral", "cool"];

const AXES: { name: string; latin: string; terms: string[]; rule: ReactNode }[] = [
  {
    name: "排版",
    latin: "Typography",
    terms: ["字阶 type scale", "字族配对 pairing", "字重 weight", "行高 leading", "行长 measure", "字距 tracking"],
    rule: (
      <>
        字阶用固定比例（<b>1.2 / 1.25</b>）；正文行高 <b>1.5–1.75</b>，标题 <b>1.1–1.25</b>；
        行长 <b>45–75 字符</b>；标题字距收紧（-0.01em），全大写标签字距放宽（0.12em）。
        <b>90% 的廉价感出在这一层。</b>
      </>
    ),
  },
  {
    name: "空间",
    latin: "Space",
    terms: ["间距体系 4/8pt", "留白 whitespace", "邻近 proximity", "密度 density", "栅格 grid", "基线 baseline"],
    rule: (
      <>
        档位取 <b>4-8-12-16-24-32-48-64</b>；<b>组内间距 &lt; 组间间距</b>
        （邻近自动成组，觉得“散”几乎都是两者一样大）；区块之间用大档，不要靠加边框。
      </>
    ),
  },
  {
    name: "色彩",
    latin: "Color",
    terms: ["中性色阶 neutral ramp", "主色 accent", "语义色", "对比度 WCAG", "饱和度纪律"],
    rule: (
      <>
        中性色承担 <b>95%</b> 面积，主色只标可点与当前项；正文对比 <b>≥4.5:1</b>，
        大字与标签 ≥3:1；语义色（成功/警告/危险）只在真有状态时出现。彩虹配色 = 业余。
      </>
    ),
  },
  {
    name: "表面",
    latin: "Surface",
    terms: ["圆角 radius", "描边 border", "高度 elevation", "分割线 divider", "z 轴层级"],
    rule: (
      <>
        圆角全站 <b>2–3 档</b>；分层优先用描边，阴影只表达真实高度且分 3 级、越高扩散越大；
        分割线只用于表格与列表，不用来代替间距。
      </>
    ),
  },
  {
    name: "状态",
    latin: "States",
    terms: [
      "hover",
      "focus-visible",
      "active",
      "disabled",
      "loading",
      "empty",
      "error",
      "success",
      "骨架屏 skeleton",
    ],
    rule: (
      <>
        <b>只画默认态是业余与专业的分水岭。</b>键盘焦点环必须存在（focus-visible，别用
        outline:0 裸删）；空状态要给出下一步动作，不是一句“暂无数据”。
      </>
    ),
  },
  {
    name: "动效",
    latin: "Motion",
    terms: ["时长 duration", "缓动 easing", "位移幅度", "交错 stagger", "减弱动效 reduced-motion"],
    rule: (
      <>
        微交互 <b>120–200ms</b>，页面级 <b>250–400ms</b>；进场 <b>ease-out</b>、退场
        <b>ease-in</b>；位移 2–8px 足够。<b>无限循环动画一律砍掉</b>——动效要服务于状态变化，不是表演。
      </>
    ),
  },
  {
    name: "一致性",
    latin: "System",
    terms: ["设计令牌 design tokens", "组件复用", "约束式 scale", "命名规范"],
    rule: (
      <>
        <b>总开关。</b>颜色/间距/字号/圆角全部写成变量，你调一个数字整站跟着变；直接改某一处就会不一致。
        令牌分三层：原始值（blue-500）→ 语义（--accent）→ 组件（--btn-bg）。
      </>
    ),
  },
];

const SAYS: { key: string; text: ReactNode }[] = [
  {
    key: "改令牌",
    text: (
      <>
        间距档位改成 <b>4/8/16/24/48</b>，字阶用 <b>1.25</b> 比例，圆角只留 <b>6 和 12</b> 两档。
      </>
    ),
  },
  {
    key: "改层级",
    text: (
      <>
        标题与正文拉开到 <b>2 倍字号差</b>，卡片内边距 16→<b>24</b>，卡片之间留 <b>32</b>。
      </>
    ),
  },
  {
    key: "补状态",
    text: (
      <>
        给所有可点元素加 <b>hover 和 focus-visible</b>，再补 <b>空状态</b>和<b>错误态</b>。
      </>
    ),
  },
  {
    key: "借体系",
    text: (
      <>
        按 <b>shadcn/ui</b> 的中性灰阶 + 单主色重做配色；或参考 <b>Stripe 的密度</b>、
        <b>Carbon 的表格</b>、<b>瑞士风格</b>的栅格与留白。
      </>
    ),
  },
  {
    key: "做减法",
    text: (
      <>
        这一屏只保留<b>一个视觉重点</b>，其余降一级字重和明度；去掉所有<b>渐变、模糊、左侧竖条</b>。
      </>
    ),
  },
  {
    key: "验收",
    text: (
      <>
        正文对比度不低于 <b>4.5:1</b>；移动端点击区不小于 <b>44px</b>；
        <b>prefers-reduced-motion</b> 时关掉非必要动画。
      </>
    ),
  },
];

function Slider({
  id,
  label,
  value,
  display,
  min,
  max,
  step,
  onChange,
  why,
}: {
  id: string;
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  why: string;
}) {
  return (
    <div className={styles.ctrl}>
      <div className={styles.ctrlRow}>
        <label className={styles.ctrlLabel} htmlFor={id}>
          {label}
        </label>
        <span className={styles.value}>{display}</span>
      </div>
      <input
        className={styles.slider}
        id={id}
        max={max}
        min={min}
        onChange={(event) => onChange(Number(event.target.value))}
        step={step}
        type="range"
        value={value}
      />
      <p className={styles.why}>{why}</p>
    </div>
  );
}

export default function TokenConsole() {
  const [settings, setSettings] = useState<TokenSettings>(DEFAULT_TOKEN_SETTINGS);
  const [ready, setReady] = useState(false);
  const [tells, setTells] = useState<Record<TellKey, boolean>>(EMPTY_TELLS);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    try {
      setSettings(parseTokenSettings(window.localStorage.getItem(TOKEN_STORAGE_KEY)));
    } catch {
      // 读取被禁用时沿用默认参数。
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // 写入失败不影响本次交互。
    }
  }, [ready, settings]);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const score = TELL_ITEMS.reduce((total, item) => total + (tells[item.key] ? 1 : 0), 0);
  const canvasCss = buildTokenCss(settings);

  const canvasStyle = {
    "--unit": `${settings.unit}px`,
    "--ratio": settings.ratio,
    "--measure": `${settings.measure}ch`,
    "--r": `${settings.radius}px`,
    "--pad": settings.pad,
    "--elev": settings.elev,
    "--acc": settings.acc,
  } as CSSProperties;

  const canvasClass = [
    styles.canvas,
    ...TELL_ITEMS.filter((item) => tells[item.key]).map((item) => styles[item.key]),
  ].join(" ");

  function update<K extends keyof TokenSettings>(key: K, value: TokenSettings[K]) {
    setSettings((previous) => ({ ...previous, [key]: value }));
  }

  async function handleCopyOutput() {
    await copyText(canvasCss);
    setCopied(true);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className={styles.page}>
      <div className="container">
        <header className={styles.masthead}>
          <p className={`u-label-latin ${styles.kicker}`}>Token Console · 设计令牌工作台</p>
          <h1 className={`u-chapter ${styles.title}`}>
            把「美观」拆成<span className={styles.titleAccent}>可改的数字</span>
          </h1>
          <p className={styles.lede}>
            左侧每拖一个滑块，右侧画布立刻按新令牌重绘。改完把底部的 <code>:root</code>{" "}
            复制走，贴进任何页面就能复用这套判断。
          </p>
        </header>

        <div className={styles.stage}>
          <aside aria-label="令牌控制台" className={styles.console}>
            <div className={styles.panel}>
              <h2 className={styles.panelTitle}>
                排版轴 <span className={styles.panelHint}>最值钱的一层</span>
              </h2>
              <Slider
                display={formatRatio(settings.ratio)}
                id="ratio"
                label="字阶比例 ratio"
                max={1.6}
                min={1.05}
                onChange={(value) => update("ratio", value)}
                step={0.025}
                value={settings.ratio}
                why="标题 = 正文 × ratioⁿ。1.2 稳、1.25 清楚、1.4+ 有编辑感。乱设字号是廉价感第一来源。"
              />
              <Slider
                display={`${settings.measure}ch`}
                id="measure"
                label="正文行长 measure"
                max={95}
                min={40}
                onChange={(value) => update("measure", value)}
                step={1}
                value={settings.measure}
                why="45–75 字符最易读。拉宽到 90+ 眼睛追不回行首，像报纸分类广告。"
              />
            </div>

            <div className={styles.panel}>
              <h2 className={styles.panelTitle}>空间轴</h2>
              <Slider
                display={`${settings.unit}px`}
                id="unit"
                label="间距基数 unit"
                max={14}
                min={4}
                onChange={(value) => update("unit", value)}
                step={1}
                value={settings.unit}
                why="所有间距都取自 unit 的整数倍（4/8/12/16/24/32/48）。13px、19px 这类野数字是“歪歪扭扭”的根因。"
              />
              <div className={styles.ctrl}>
                <div className={styles.ctrlRow}>
                  <span className={styles.ctrlLabel}>密度 density</span>
                  <span className={styles.value}>
                    {DENSITY_OPTIONS.find((option) => option.value === settings.pad)?.label ?? "舒适"}
                  </span>
                </div>
                <div className={styles.seg}>
                  {DENSITY_OPTIONS.map((option) => (
                    <button
                      aria-pressed={settings.pad === option.value}
                      className={settings.pad === option.value ? styles.segPressed : undefined}
                      key={option.value}
                      onClick={() => update("pad", option.value)}
                      type="button"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <p className={styles.why}>
                  同一套令牌，只换内边距倍率，就能从数据后台切到品牌页。
                </p>
              </div>
            </div>

            <div className={styles.panel}>
              <h2 className={styles.panelTitle}>表面轴</h2>
              <Slider
                display={`${settings.radius}px`}
                id="rad"
                label="圆角 radius"
                max={22}
                min={0}
                onChange={(value) => update("radius", value)}
                step={1}
                value={settings.radius}
                why="全站只留 2–3 个档位。0 锐利专业，12+ 亲和，混用则像没设计过。"
              />
              <Slider
                display={`${settings.elev}×`}
                id="elev"
                label="阴影层级 elevation"
                max={2.5}
                min={0}
                onChange={(value) => update("elev", value)}
                step={0.25}
                value={settings.elev}
                why="阴影只表达 z 轴高度，0 表示靠描边分层。层级越多越脏。"
              />
            </div>

            <div className={styles.panel}>
              <h2 className={styles.panelTitle}>色彩轴</h2>
              <div className={styles.ctrl}>
                <div className={styles.ctrlRow}>
                  <span className={styles.ctrlLabel}>主色 accent</span>
                  <span className={styles.value}>{settings.accName}</span>
                </div>
                <div className={styles.swatches}>
                  {ACCENT_SWATCHES.map((swatch) => (
                    <button
                      aria-label={`主色：${swatch.name}`}
                      aria-pressed={settings.acc === swatch.value}
                      className={styles.swatch}
                      key={swatch.value}
                      onClick={() => {
                        update("acc", swatch.value);
                        update("accName", swatch.name);
                      }}
                      style={{ background: swatch.value }}
                      title={swatch.name}
                      type="button"
                    />
                  ))}
                </div>
                <p className={styles.why}>主色只用于「可点」与「当前项」，其余面积交给中性色阶。</p>
              </div>
              <div className={styles.ctrl}>
                <div className={styles.ctrlRow}>
                  <span className={styles.ctrlLabel}>中性色温 ramp</span>
                  <span className={styles.value}>{TEMPERATURE_RAMPS[settings.temp].label}</span>
                </div>
                <div className={styles.seg}>
                  {TEMPERATURE_OPTIONS.map((temperature) => (
                    <button
                      aria-pressed={settings.temp === temperature}
                      className={settings.temp === temperature ? styles.segPressed : undefined}
                      key={temperature}
                      onClick={() => update("temp", temperature)}
                      type="button"
                    >
                      {TEMPERATURE_RAMPS[temperature].label}
                    </button>
                  ))}
                </div>
                <p className={styles.why}>
                  色温决定气质：暖=纸/编辑部，冷=软件/控制台。混用会显得不干净。
                </p>
              </div>
            </div>

            <div className={styles.panel}>
              <h2 className={styles.panelTitle}>
                AI 味 tell <span className={styles.panelHint}>勾选即注入，看它怎么毁掉页面</span>
              </h2>
              <div className={styles.tells}>
                {TELL_ITEMS.map((item) => (
                  <label className={styles.tell} key={item.key}>
                    <input
                      checked={tells[item.key]}
                      onChange={(event) =>
                        setTells((previous) => ({ ...previous, [item.key]: event.target.checked }))
                      }
                      type="checkbox"
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
              <div className={styles.score}>
                <span>当前 AI 味评分</span>
                <span className={score >= 3 ? `${styles.scoreValue} ${styles.scoreBad}` : styles.scoreValue}>
                  {score} / 10
                </span>
              </div>
              <div className={styles.btnRow}>
                <button
                  className={styles.btn}
                  onClick={() => setTells(EMPTY_TELLS)}
                  type="button"
                >
                  关掉全部
                </button>
                <button
                  className={styles.btn}
                  onClick={() => setSettings(DEFAULT_TOKEN_SETTINGS)}
                  type="button"
                >
                  令牌回默认
                </button>
              </div>
            </div>
          </aside>

          <div className={styles.canvasWrap}>
            <div className={styles.canvasBar}>
              <span>实时画布 · 只吃令牌</span>
              <span>{tokenSummary(settings)}</span>
            </div>

            <div className={canvasClass} data-temp={settings.temp} style={canvasStyle}>
              <div className={styles.cvKick}>Methodology · Sample Content</div>
              <h2 className={styles.cvH}>三阶段路线，每阶段三个练习项</h2>
              <p className={styles.cvLead}>顺序不可跳：每阶段以过关标准为准，达标才进下一阶段。</p>
              <p className={styles.cvBody}>
                同一段内容，令牌不同就会读起来像两个产品。注意标题与正文的字号差、卡片内边距与卡片间距的比值、
                以及段落最大宽度——这三件事决定了你 80% 的观感，而不是配色或装饰。
              </p>

              <div className={styles.cvGrid}>
                {[
                  { title: "课文精学", sub: "Stage 01", items: ["跟读模仿语音语调", "背诵 72 篇对话"] },
                  { title: "口头复述", sub: "Stage 02", items: ["限时 15 分钟讲故事", "录音后自我评价"] },
                  { title: "场景模拟", sub: "Stage 03", items: ["角色扮演对话", "发散 / 拓展场景"] },
                ].map((card) => (
                  <div className={styles.cvCard} key={card.title}>
                    <h3>{card.title}</h3>
                    <div className={styles.cvSub}>{card.sub}</div>
                    <ul>
                      {card.items.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              <div className={styles.cvCode}>
                <span className={styles.cvLang}>Prompt · EN</span>
                Create a 30-day English study plan I can follow at home. Include movie/TV show
                recommendations, beginner YouTube channels, podcasts, daily speaking practice,
                shadowing exercises.
              </div>

              <div className={styles.cvForm}>
                <div className={styles.cvField}>
                  <label htmlFor="demo-duration">每日学习时长</label>
                  <input defaultValue="45 分钟" id="demo-duration" placeholder="如 30 分钟" type="text" />
                  <p className={styles.cvMsg}>帮助文字：写在字段下方，用次要色</p>
                </div>
                <div className={`${styles.cvField} ${styles.cvFieldErr}`}>
                  <label htmlFor="demo-start">起始日期</label>
                  <input defaultValue="2026-13-40" id="demo-start" type="text" />
                  <p className={styles.cvMsg}>错误态：日期无效，请用 YYYY-MM-DD</p>
                </div>
              </div>

              <div className={styles.cvActions}>
                <button className={styles.cvB} type="button">
                  主操作
                </button>
                <button className={`${styles.cvB} ${styles.cvGhost}`} type="button">
                  次操作
                </button>
                <button className={styles.cvB} disabled type="button">
                  禁用态
                </button>
                <span className={styles.cvBadge}>阶段 02</span>
              </div>

              <div className={styles.cvEmpty}>
                <b>还没有学习计划</b>用提示词 04 生成一份 30 天计划
              </div>
            </div>

            <div className={styles.out}>
              <h3 className={styles.outTitle}>当前令牌 · 复制这段贴进任何页面的 :root</h3>
              <button
                className={copied ? `${styles.outCopy} ${styles.outCopyDone}` : styles.outCopy}
                onClick={handleCopyOutput}
                type="button"
              >
                {copied ? "已复制" : "复制"}
              </button>
              <span aria-live="polite" className="visually-hidden">
                {copied ? "令牌已复制到剪贴板" : ""}
              </span>
              <pre className={styles.outPre}>{canvasCss}</pre>
            </div>
          </div>
        </div>

        <section className={styles.ref}>
          <h2 className={`u-section ${styles.refTitle}`}>七条轴的术语速查</h2>
          <p className={styles.refNote}>
            这些词的共同点：每一个都能落到具体数值或一条可执行的禁令。形容词换成它们，返工次数会断崖式下降。
          </p>
          {AXES.map((axis) => (
            <div className={styles.axis} key={axis.name}>
              <div>
                <div className={styles.axisName}>{axis.name}</div>
                <i className={styles.axisLatin}>{axis.latin}</i>
              </div>
              <div>
                <div className={styles.axisTerms}>
                  {axis.terms.map((term) => (
                    <span className={styles.axisTerm} key={term}>
                      {term}
                    </span>
                  ))}
                </div>
                <p className={styles.axisRule}>{axis.rule}</p>
              </div>
            </div>
          ))}
        </section>

        <section className={styles.say}>
          <h2 className={`u-section ${styles.refTitle}`}>把形容词换成这三类指令</h2>
          <p className={styles.refNote}>
            「再美观一点」AI 只能猜；下面每句都落在数值或禁令上，可以直接抄。
          </p>
          <ul className={styles.sayList}>
            {SAYS.map((item) => (
              <li key={item.key}>
                <span className={styles.sayKey}>{item.key}</span>
                <span className={styles.sayText}>{item.text}</span>
              </li>
            ))}
          </ul>
        </section>

        <p className={styles.foot}>
          体系名速记：<b>shadcn/ui</b> 极简克制 · <b>Ant Design / Fluent / Carbon</b> 企业后台 ·
          <b>Material 3</b> 高度体系+涟漪 · <b>瑞士风格</b> 栅格至上零装饰 ·
          <b>Editorial</b> 衬线标题强字阶 · <b>Bento Grid</b> 不等宽拼贴 ·
          <b>Dense Console</b> 等宽高密度 · <b>Monochrome + one accent</b> 最不容易翻车。
        </p>

        <p className={styles.back}>
          <Link href="/ai/works">← 全部作品</Link>
        </p>
      </div>
    </div>
  );
}
