import type { Metadata } from "next";
import type { CSSProperties } from "react";
import {
  FDE_COURSES,
  FDE_PATH_URL,
  FDE_STAGES,
  type FdeCourse,
} from "@/lib/claude-fde";
import { pageMetadata } from "@/lib/metadata";
import PilotTemplate from "./pilot-template";
import styles from "./fde.module.css";

export const metadata: Metadata = pageMetadata({
  title: "Claude FDE 学习路径",
  description:
    "Anthropic Forward Deployed Engineer 学习路径精读：11 门课、约 9.5 小时，从模型边界到客户试点交付的完整链条，附综合打法与可复制的试点计划模板。",
  path: "/ai/works/claude-fde",
});

const GROUPS: readonly { name: FdeCourse["group"]; latin: string; lede: string }[] = [
  { name: "核心", latin: "CORE", lede: "先懂机器边界与人机分工，这是驻场时天天要向客户解释的东西。" },
  { name: "构建", latin: "BUILD", lede: "平台原理、编码工具、接客户系统、沉淀流程——把原型做成可验收的系统。" },
  { name: "交付", latin: "DELIVER", lede: "FDE 专属两门：选对用例证明结构性收益，再把试点扩散成组织能力。" },
];

function CourseRow({ course }: { course: FdeCourse }) {
  return (
    <article className={styles.course}>
      <p className={styles.courseNo} aria-hidden="true">
        {String(course.no).padStart(2, "0")}
      </p>
      <div className={styles.courseBody}>
        <h3 className={styles.courseTitle}>
          <a href={course.url} target="_blank" rel="noreferrer">
            {course.title}
          </a>
          <span className={styles.courseMeta}>
            约 {course.minutes} 分钟{course.note ? ` · ${course.note}` : ""}
          </span>
        </h3>
        <p className={styles.framework}>{course.framework}</p>
        {course.essence.map((paragraph) => (
          <p key={paragraph.slice(0, 24)} className={styles.essence}>
            {paragraph}
          </p>
        ))}
      </div>
    </article>
  );
}

export default function Page() {
  return (
    <div className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <p className={`u-label-latin ${styles.label}`}>
            CLAUDE FDE · LEARNING PATH
          </p>
          <h1 className={`u-section ${styles.title}`}>
            <span className="u-line-mask">
              <span
                className="u-line-mask__inner"
                style={{ "--i": 0 } as CSSProperties}
              >
                Claude FDE 学习路径
              </span>
            </span>
          </h1>
          <p className={styles.lede}>
            Anthropic 的 Forward Deployed Engineer（驻场交付工程师）学习路径精读：
            带客户从第一个用例走到可运行的试点。11 门课、约 9.5 小时，
            逻辑不是知识点堆叠，而是一条交付链——先诊断机器边界，再划分人机责任，
            搭好工作环境，选对模型投入，用平台与工具构建，接客户系统，沉淀流程，
            最后用试点证明结构性收益并扩散到组织。
          </p>
          <dl className={styles.facts}>
            <div>
              <dt>课程</dt>
              <dd>11 门（核心 4 · 构建 5 · 交付 2）</dd>
            </div>
            <div>
              <dt>总时长</dt>
              <dd>约 9.5 小时（575 分钟）</dd>
            </div>
            <div>
              <dt>结业产出</dt>
              <dd>一份客户试点计划：基线、成功指标、先交付部分、首批用户</dd>
            </div>
            <div>
              <dt>前置要求</dt>
              <dd>会写软件，且有直接与客户团队协作的经验</dd>
            </div>
          </dl>
          <p className={styles.sourceNote}>
            本页为公开大纲的转述精读，课时正文、视频与练习需登录 Partner Academy。
            与 Claude Developer 路径共享 9 门课，已完成者只剩最后两门交付课、约 100 分钟。
            <a href={FDE_PATH_URL} target="_blank" rel="noreferrer">
              官方路径页 ↗
            </a>
          </p>
        </header>

        {GROUPS.map((group) => (
          <section key={group.name} className={styles.group}>
            <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
            <p className={`u-label-latin ${styles.groupLabel}`}>{group.latin}</p>
            <h2 className={styles.groupTitle}>{group.name}</h2>
            <p className={styles.groupLede}>{group.lede}</p>
            <div>
              {FDE_COURSES.filter((course) => course.group === group.name).map(
                (course) => (
                  <CourseRow key={course.no} course={course} />
                ),
              )}
            </div>
          </section>
        ))}

        <section className={styles.group}>
          <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
          <p className={`u-label-latin ${styles.groupLabel}`}>PLAYBOOK</p>
          <h2 className={styles.groupTitle}>FDE 综合打法</h2>
          <p className={styles.groupLede}>
            把 11 门课串成一条线：从用例到组织能力，阶段 0–8。
            总原则——没有基线不启动计时，没有负责人不扩范围，没有质量护栏不谈速度，
            没有 Champion 时间不承诺推广，没有资产沉淀不算试点完成。
          </p>
          <ol className={styles.stages}>
            {FDE_STAGES.map((stage) => (
              <li key={stage.stage} className={styles.stage}>
                <p className={styles.stageNo} aria-hidden="true">
                  {stage.stage}
                </p>
                <div>
                  <h3 className={styles.stageTitle}>{stage.title}</h3>
                  <p className={styles.essence}>{stage.points}</p>
                  <p className={styles.stageOutput}>产出：{stage.output}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className={styles.group}>
          <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
          <p className={`u-label-latin ${styles.groupLabel}`}>TEMPLATE</p>
          <h2 className={styles.groupTitle}>试点计划模板</h2>
          <p className={styles.groupLede}>
            按交付方法论综合推演的可填写模板（非课程模板原件）：
            资格审查、基线指标、执行节奏、ROI 计分卡与交接推广一应俱全。
            复制后粘贴到你的文档里逐项填。
          </p>
          <PilotTemplate />
        </section>

        <section className={styles.group}>
          <span aria-hidden="true" className={`hairline-draw ${styles.rule}`} />
          <p className={`u-label-latin ${styles.groupLabel}`}>NEXT</p>
          <h2 className={styles.groupTitle}>下一步：认证</h2>
          <p className={styles.essence}>
            路径本身不是认证。官方推荐下一步备考 Claude Certified Developer -
            Foundations：先上备考课（提示工程、agents 与 tool use、评估、安全，
            约 13 小时），再到认证页看考试指南并报名；该证书计入 Claude Partner
            Network 的伙伴等级。考试报名与费用以认证页为准，需登录查看。
          </p>
          <p className={styles.essence}>
            建议顺序按官方走：第一周核心四门（约 3 小时），第二周构建五门（约 5 小时），
            最后交付两门（约 100 分钟加练习），学完立刻用试点计划模板给一个真实或模拟
            客户用例写计划——这正是路径的结业产出。
          </p>
          <p className={styles.sourceNote}>
            来源：Anthropic Partner Academy 公开路径与课程大纲（2026-12-11），
            框架细节以 Anthropic 官方公开资料补齐；模型名单、effort 层级与协议版本
            更新快，交付以官方当前文档与客户租户实际开放为准。
            <a href={FDE_PATH_URL} target="_blank" rel="noreferrer">
              去官方路径页学习 ↗
            </a>
          </p>
        </section>
      </div>
    </div>
  );
}
