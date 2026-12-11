import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import EmptyState from "@/components/EmptyState";
import PrintButton from "./PrintButton";
import Prose from "@/components/Prose";
import { apiGet, type Article, type Paginated } from "@/lib/api";
import { pageMetadata } from "@/lib/metadata";
import {
  fetchResume,
  type ResumeData,
  type ResumeEducation,
  type ResumeExperience,
  type ResumeProfile,
  type ResumeSkill,
} from "@/lib/resume-api";
import styles from "./page.module.css";

export const metadata: Metadata = pageMetadata({
  title: "个人简历",
  description: "个人经历、能力结构与职业线索的公开整理。",
  path: "/resume",
});

const FULL_LEVEL = 5;

function isBlank(value: string | null | undefined): boolean {
  return value === null || value === undefined || value.trim() === "";
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/** 头像字段存媒体相对路径（如 media/avatar.webp），统一落到后端 /media 路由。 */
function avatarSrc(path: string): string {
  const value = path.trim();
  if (isHttpUrl(value) || value.startsWith("/")) return value;
  return `/media/${value.replace(/^media\//, "")}`;
}

/** YYYY-MM → YYYY.MM；end 为空表示仍在进行。 */
function formatPeriod(start: string, end: string): string {
  const from = start.replace("-", ".");
  const to = end ? end.replace("-", ".") : "至今";
  return `${from} – ${to}`;
}

function isEmptyResume(data: ResumeData): boolean {
  return (
    data.profile === null &&
    data.experiences.length === 0 &&
    data.skills.length === 0 &&
    data.educations.length === 0
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="page resume-page">
      <div className="container">
        <div className={`${styles.shell} resume-sheet`}>{children}</div>
      </div>
    </div>
  );
}

function ProfileHeader({ profile }: { profile: ResumeProfile }) {
  const hasAvatar = !isBlank(profile.avatar);
  const name = isBlank(profile.name) ? "个人简历" : profile.name;
  const hasContacts = !isBlank(profile.email) || !isBlank(profile.github) || !isBlank(profile.location);

  return (
    <header className={hasAvatar ? styles.header : `${styles.header} ${styles.headerNoAvatar}`}>
      {hasAvatar && (
        // 头像走后端 /media 动态路由，不接 next/image 优化器。
        // eslint-disable-next-line @next/next/no-img-element
        <img
          alt={isBlank(profile.name) ? "头像" : `${profile.name}的头像`}
          className={styles.avatar}
          decoding="async"
          height={120}
          src={avatarSrc(profile.avatar)}
          width={120}
        />
      )}
      <div className={styles.profileMain}>
        <p className="eyebrow u-enter-item" style={{ "--i": 0 } as CSSProperties}>
          RESUME / PROFILE
        </p>
        <h1
          className={`${styles.name} u-enter-item`}
          style={{ "--i": 1 } as CSSProperties}
        >
          {name}
        </h1>
        {!isBlank(profile.headline) && (
          <p
            className={`${styles.headline} u-enter-item`}
            style={{ "--i": 2 } as CSSProperties}
          >
            {profile.headline}
          </p>
        )}
        {!isBlank(profile.summary) && <p className={styles.summary}>{profile.summary}</p>}
        {hasContacts && (
          <div className={styles.contacts}>
            {!isBlank(profile.email) && (
              <a className={styles.contactLink} href={`mailto:${profile.email}`}>
                {profile.email}
              </a>
            )}
            {!isBlank(profile.github) &&
              (isHttpUrl(profile.github) ? (
                <a
                  className={styles.contactLink}
                  href={profile.github}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  GitHub
                </a>
              ) : (
                <span className={styles.contact}>{profile.github}</span>
              ))}
            {!isBlank(profile.location) && (
              <span className={styles.contact}>{profile.location}</span>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

function ExperienceSection({ items }: { items: ResumeExperience[] }) {
  return (
    <section aria-labelledby="resume-experience-title" className={styles.section}>
      <h2 className={styles.sectionTitle} id="resume-experience-title">
        工作经历
      </h2>
      <ol className={styles.timeline}>
        {items.map((item, index) => (
          <li
            className={`${styles.item} resume-entry u-reveal-item`}
            key={item.id}
            style={{ "--i": index % 8 } as CSSProperties}
          >
            <p className={styles.period}>{formatPeriod(item.start, item.end)}</p>
            <div className={styles.entry}>
              <div className={styles.entryHead}>
                <h3 className={styles.company}>{item.company}</h3>
                <p className={styles.role}>{item.role}</p>
              </div>
              {item.highlights.length > 0 && (
                <ul className={styles.highlights}>
                  {item.highlights.map((highlight, index) => (
                    <li key={`${item.id}-highlight-${index}`}>{highlight}</li>
                  ))}
                </ul>
              )}
              {item.tech.length > 0 && (
                <ul aria-label="技术栈" className={styles.techList}>
                  {item.tech.map((tech) => (
                    <li className={styles.tech} key={tech}>
                      {tech}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function SkillsSection({ skills }: { skills: ResumeSkill[] }) {
  const groups = new Map<string, ResumeSkill[]>();
  for (const skill of skills) {
    const group = groups.get(skill.group) ?? [];
    group.push(skill);
    groups.set(skill.group, group);
  }

  return (
    <section aria-labelledby="resume-skills-title" className={styles.section}>
      <h2 className={styles.sectionTitle} id="resume-skills-title">
        技能矩阵
      </h2>
      <div className={`${styles.skillGroups} resume-skill-groups`}>
        {[...groups.entries()].map(([group, items], index) => (
          <div
            className={`${styles.skillGroup} resume-skill-group u-reveal-item`}
            key={group}
            style={{ "--i": index % 8 } as CSSProperties}
          >
            <h3 className={styles.groupTitle}>{group}</h3>
            <ul className={styles.skillList}>
              {items.map((skill) => {
                // 脏数据兜底：level 视觉上始终落在 1–5。
                const level = Math.min(FULL_LEVEL, Math.max(1, Math.round(skill.level)));
                return (
                  <li className={styles.skillRow} key={skill.id}>
                    <span className={styles.skillName}>{skill.name}</span>
                    <span className={styles.skillMeta}>
                      <span
                        aria-label={`熟练度 ${level} / ${FULL_LEVEL}`}
                        className={styles.meter}
                        role="img"
                      >
                        {Array.from({ length: FULL_LEVEL }, (_, index) => (
                          <span
                            aria-hidden="true"
                            className={
                              index < level
                                ? `${styles.segment} ${styles.segmentOn}`
                                : styles.segment
                            }
                            key={index}
                          />
                        ))}
                      </span>
                      {isHttpUrl(skill.evidence_url) && (
                        <a
                          aria-label={`${skill.name} 证据`}
                          className={styles.evidence}
                          href={skill.evidence_url}
                          rel="noopener noreferrer"
                          target="_blank"
                        >
                          证据
                        </a>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function EducationSection({ items }: { items: ResumeEducation[] }) {
  return (
    <section aria-labelledby="resume-education-title" className={styles.section}>
      <h2 className={styles.sectionTitle} id="resume-education-title">
        教育背景
      </h2>
      <ol className={styles.eduList}>
        {items.map((item, index) => (
          <li
            className={`${styles.eduItem} resume-edu-item u-reveal-item`}
            key={item.id}
            style={{ "--i": index % 8 } as CSSProperties}
          >
            <div className={styles.eduMain}>
              <p className={styles.eduSchool}>{item.school}</p>
              <p className={styles.eduDetail}>{[item.degree, item.major].filter(Boolean).join(" · ")}</p>
            </div>
            <p className={styles.eduPeriod}>{formatPeriod(item.start, item.end)}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** 结构化简历未填时，回落到「简历」分类下最新一篇已发布文章（Markdown 简历）。
 *  没有这条回落，用户通过批量导入上传的简历会发布成功却无处可看。 */
async function fetchResumeArticle(): Promise<Article | null> {
  try {
    const data = await apiGet<Paginated<Article>>("/articles?category=resume&page_size=1");
    return data.items[0] ?? null;
  } catch {
    return null;
  }
}

export default async function Page() {
  let resume: ResumeData | null = null;
  try {
    resume = await fetchResume();
  } catch {
    resume = null;
  }

  if (resume === null) {
    return (
      <Shell>
        <EmptyState
          description="接口暂时没有响应，请稍后刷新页面重试。"
          title="简历内容暂时无法读取"
        />
      </Shell>
    );
  }

  if (isEmptyResume(resume)) {
    const fallback = await fetchResumeArticle();
    if (fallback) {
      return (
        <Shell>
          <header className="page-header">
            <p className="eyebrow">RESUME / PROFILE</p>
            <h1 className="page-title">{fallback.title}</h1>
            {fallback.summary && <p className="page-description">{fallback.summary}</p>}
          </header>
          <article className="resume-document">
            <Prose content={fallback.content_md} />
          </article>
        </Shell>
      );
    }
    return (
      <Shell>
        <EmptyState
          actionHref="/about"
          actionLabel="了解更多"
          description="简历内容整理完成后会在这里公开。"
          title="暂无公开简历"
        />
      </Shell>
    );
  }

  const { profile, experiences, skills, educations } = resume;
  // 浏览器以 document.title 作为「另存为 PDF」的默认文件名。
  const resumeName = profile && !isBlank(profile.name) ? profile.name.trim() : "个人简历";

  return (
    <Shell>
      <div className={`${styles.printBar} resume-print-bar`}>
        <PrintButton name={resumeName} />
      </div>
      {profile ? (
        <ProfileHeader profile={profile} />
      ) : (
        <header className="page-header">
          <p className="eyebrow">RESUME / PROFILE</p>
          <h1 className="page-title">个人简历</h1>
        </header>
      )}

      {experiences.length > 0 && <ExperienceSection items={experiences} />}
      {skills.length > 0 && <SkillsSection skills={skills} />}
      {educations.length > 0 && <EducationSection items={educations} />}
    </Shell>
  );
}
