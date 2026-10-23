// 简历公开接口：/api/v1/resume 是独立的 Ninja 实例，不在 /api/v1/public 前缀下，
// 因此不能复用 lib/api.ts 的 apiGet，这里单独拼 URL。
const API_BASE = process.env.DJANGO_API_BASE_URL ?? "http://localhost:8000";

export interface ResumeProfile {
  name: string;
  headline: string;
  summary: string;
  email: string;
  github: string;
  location: string;
  avatar: string;
}

export interface ResumeExperience {
  id: number;
  company: string;
  role: string;
  start: string;
  end: string;
  highlights: string[];
  tech: string[];
  order: number;
}

export interface ResumeSkill {
  id: number;
  group: string;
  name: string;
  level: number;
  evidence_url: string;
}

export interface ResumeEducation {
  id: number;
  school: string;
  degree: string;
  major: string;
  start: string;
  end: string;
}

export interface ResumeData {
  profile: ResumeProfile | null;
  experiences: ResumeExperience[];
  skills: ResumeSkill[];
  educations: ResumeEducation[];
}

/** 公开只读；空库时后端返回 profile=null 与三个空数组，不抛错。 */
export async function fetchResume(): Promise<ResumeData> {
  const res = await fetch(`${API_BASE}/api/v1/resume`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`API /resume -> ${res.status}`);
  }
  return res.json() as Promise<ResumeData>;
}
