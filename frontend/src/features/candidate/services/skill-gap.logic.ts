/**
 * features/candidate/services/skill-gap.logic.ts
 *
 * Pure helpers for AI Skill Gap Analysis (no React, no network): requests for the gateway, strict validation of the
 * analysis (fixed whitelist, clamped numbers), editing the candidate's skill list (what-if updates), and messages.
 * The analysis is guidance, never a promise: nothing here states or implies that finishing the roadmap leads to a job.
 */

export const SKILL_GAP_FEATURE = "skill_gap"
export const MAX_SKILLS = 60
export const SKILL_CHARS = 40

export type Importance = "essential" | "important" | "nice"
export const IMPORTANCE_ORDER: Importance[] = ["essential", "important", "nice"]

export type GapTarget = { type: "career"; key: string } | { type: "vacancy"; jobId: number }

export interface CareerOption {
  key: string
  label: string
  summary: string
  skillCount: number
}

export interface MatchedSkill {
  key: string
  label: string
  importance: Importance
  via: string[]
}

export interface Gap {
  key: string
  label: string
  importance: Importance
  why: string
  partial: boolean
  learn: string[]
  practice: string
  weeks: [number, number]
  buildsOn: string[]
  note: string
  suggestedSkill: string
}

export interface RoadmapStep {
  order: number
  key: string
  skill: string
  suggestedSkill: string
  importance: Importance
  why: string
  learn: string[]
  practice: string
  weeks: [number, number]
  buildsOn: string[]
  after: string[]
  note: string
  partial: boolean
}

export interface RoadmapPhase {
  number: number
  importance: Importance
  title: string
  goal: string
  steps: RoadmapStep[]
  weeks: [number, number]
  milestone: string
}

export interface SkillGapAnalysis {
  target: { type: "career" | "vacancy"; label: string; summary: string; company: string; town: string; experience: string; jobId: number | null; key: string }
  currentSkills: string[]
  profileSkills: string[]
  usedOverride: boolean
  summary: {
    matchPercent: number
    label: string
    totalRequirements: number
    counts: Record<Importance, { have: number; partial: number; total: number }>
  }
  matched: MatchedSkill[]
  partial: Gap[]
  gaps: Record<Importance, Gap[]>
  importanceLabels: Record<Importance, string>
  roadmap: { phases: RoadmapPhase[]; totalWeeks: [number, number]; capstone: string; disclaimer: string; note: string }
  explanation: string
  disclaimer: string
  estimateNote: string
}

export type GapStatus = "ok" | "vacancy_not_found" | "vacancy_no_skills" | "invalid_request" | "error"

export interface GapResponse {
  status: GapStatus
  analysis: SkillGapAnalysis | null
}

const str = (v: unknown): string => (typeof v === "string" ? v : "")
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const strList = (v: unknown, max = 20): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : [])
const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n))
const isImportance = (v: unknown): v is Importance => v === "essential" || v === "important" || v === "nice"
const weeks = (v: unknown): [number, number] => {
  const a = Array.isArray(v) ? v : []
  const lo = clamp(Math.round(num(a[0]) ?? 1), 1, 60)
  return [lo, Math.max(lo, clamp(Math.round(num(a[1]) ?? lo), 1, 60))]
}

// ---------------------------------------------------------------- requests
export const buildCareers = (): string => JSON.stringify({ action: "careers" })

export function buildAnalyze(target: GapTarget, skills?: string[] | null): string {
  if (target.type === "vacancy" && !(Number.isFinite(target.jobId) && target.jobId > 0)) throw new Error("A vacancy must be selected")
  if (target.type === "career" && !target.key) throw new Error("A career must be selected")
  return JSON.stringify({ action: "analyze", target, skills: skills ? cleanSkills(skills) : undefined })
}

// ---------------------------------------------------------------- editing the skill list (what-if updates)
export function cleanSkills(list: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    if (typeof raw !== "string") continue
    const s = raw.replace(/<[^>]*>/g, " ").replace(/[<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, SKILL_CHARS)
    if (s && !seen.has(s.toLowerCase())) {
      seen.add(s.toLowerCase())
      out.push(s)
    }
    if (out.length >= MAX_SKILLS) break
  }
  return out
}

export const addSkill = (list: string[], skill: string): string[] => cleanSkills([...list, skill])
export const removeSkill = (list: string[], skill: string): string[] => list.filter((s) => s.toLowerCase() !== skill.toLowerCase())
export function sameSkills(a: string[], b: string[]): boolean {
  const norm = (l: string[]) => cleanSkills(l).map((s) => s.toLowerCase()).sort().join("|")
  return norm(a) === norm(b)
}

// ---------------------------------------------------------------- responses
function parseGap(raw: unknown): Gap | null {
  if (!isObj(raw) || !str(raw.key) || !str(raw.label) || !isImportance(raw.importance)) return null
  return {
    key: str(raw.key),
    label: str(raw.label),
    importance: raw.importance,
    why: str(raw.why),
    partial: raw.partial === true,
    learn: strList(raw.learn, 6),
    practice: str(raw.practice),
    weeks: weeks(raw.weeks),
    buildsOn: strList(raw.buildsOn, 6),
    note: str(raw.note),
    suggestedSkill: str(raw.suggestedSkill) || str(raw.label),
  }
}

function parseStep(raw: unknown): RoadmapStep | null {
  if (!isObj(raw) || !str(raw.skill) || !isImportance(raw.importance)) return null
  return {
    order: Math.max(1, Math.round(num(raw.order) ?? 1)),
    key: str(raw.key),
    skill: str(raw.skill),
    suggestedSkill: str(raw.suggestedSkill) || str(raw.skill),
    importance: raw.importance,
    why: str(raw.why),
    learn: strList(raw.learn, 6),
    practice: str(raw.practice),
    weeks: weeks(raw.weeks),
    buildsOn: strList(raw.buildsOn, 6),
    after: strList(raw.after, 6),
    note: str(raw.note),
    partial: raw.partial === true,
  }
}

function parsePhase(raw: unknown): RoadmapPhase | null {
  if (!isObj(raw) || !isImportance(raw.importance)) return null
  const steps = (Array.isArray(raw.steps) ? raw.steps : []).map(parseStep).filter((s): s is RoadmapStep => s !== null).slice(0, 20)
  if (steps.length === 0) return null
  return { number: Math.max(1, Math.round(num(raw.number) ?? 1)), importance: raw.importance, title: str(raw.title), goal: str(raw.goal), steps, weeks: weeks(raw.weeks), milestone: str(raw.milestone) }
}

export function parseSkillGap(data: unknown): GapResponse | null {
  if (!isObj(data) || data.type !== "skill_gap") return null
  const status = ["ok", "vacancy_not_found", "vacancy_no_skills", "invalid_request", "error"].includes(str(data.status)) ? (data.status as GapStatus) : null
  if (!status) return null
  if (status !== "ok") return { status, analysis: null }
  const t = isObj(data.target) ? data.target : null
  const s = isObj(data.summary) ? data.summary : null
  const gaps = isObj(data.gaps) ? data.gaps : null
  const rm = isObj(data.roadmap) ? data.roadmap : null
  const matchPercent = s ? num(s.matchPercent) : null
  if (!t || !s || !gaps || !rm || matchPercent === null) return null
  const counts = (isObj(s.counts) ? s.counts : {}) as Record<string, unknown>
  const count = (k: Importance) => {
    const c = isObj(counts[k]) ? (counts[k] as Record<string, unknown>) : {}
    return { have: num(c.have) ?? 0, partial: num(c.partial) ?? 0, total: num(c.total) ?? 0 }
  }
  const gapList = (k: Importance) => (Array.isArray(gaps[k]) ? (gaps[k] as unknown[]) : []).map(parseGap).filter((g): g is Gap => g !== null).slice(0, 20)
  const labels = (isObj(data.importanceLabels) ? data.importanceLabels : {}) as Record<string, unknown>
  const total = Array.isArray(rm.totalWeeks) ? rm.totalWeeks : []
  return {
    status,
    analysis: {
      target: {
        type: t.type === "vacancy" ? "vacancy" : "career",
        label: str(t.label),
        summary: str(t.summary),
        company: str(t.company),
        town: str(t.town),
        experience: str(t.experience),
        jobId: num(t.jobId),
        key: str(t.key),
      },
      currentSkills: strList(data.currentSkills, MAX_SKILLS),
      profileSkills: strList(data.profileSkills, 200),
      usedOverride: data.usedOverride === true,
      summary: { matchPercent: clamp(Math.round(matchPercent)), label: str(s.label), totalRequirements: num(s.totalRequirements) ?? 0, counts: { essential: count("essential"), important: count("important"), nice: count("nice") } },
      matched: (Array.isArray(data.matched) ? data.matched : [])
        .filter(isObj)
        .filter((m) => isImportance(m.importance) && str(m.label))
        .map((m) => ({ key: str(m.key), label: str(m.label), importance: m.importance as Importance, via: strList(m.via, 3) }))
        .slice(0, 30),
      partial: (Array.isArray(data.partial) ? data.partial : []).map(parseGap).filter((g): g is Gap => g !== null).slice(0, 20),
      gaps: { essential: gapList("essential"), important: gapList("important"), nice: gapList("nice") },
      importanceLabels: { essential: str(labels.essential) || "Essential", important: str(labels.important) || "Important", nice: str(labels.nice) || "Nice to have" },
      roadmap: {
        phases: (Array.isArray(rm.phases) ? rm.phases : []).map(parsePhase).filter((p): p is RoadmapPhase => p !== null).slice(0, 3),
        totalWeeks: [Math.max(0, Math.round(num(total[0]) ?? 0)), Math.max(0, Math.round(num(total[1]) ?? 0))],
        capstone: str(rm.capstone),
        disclaimer: str(rm.disclaimer),
        note: str(rm.note),
      },
      explanation: str(data.explanation),
      disclaimer: str(data.disclaimer),
      estimateNote: str(data.estimateNote),
    },
  }
}

export function parseCareers(data: unknown): CareerOption[] | null {
  if (!isObj(data) || data.type !== "skill_gap" || data.action !== "careers" || data.status !== "ok") return null
  const list = (Array.isArray(data.careers) ? data.careers : [])
    .filter(isObj)
    .map((c) => ({ key: str(c.key), label: str(c.label), summary: str(c.summary), skillCount: num(c.skillCount) ?? 0 }))
    .filter((c) => c.key && c.label)
  return list.length ? list : null
}

export function matchBand(percent: number): "high" | "mid" | "low" {
  return percent >= 70 ? "high" : percent >= 40 ? "mid" : "low"
}

export function formatWeeks(range: [number, number], isRtl: boolean): string {
  const [lo, hi] = range
  if (isRtl) return lo === hi ? `${lo} أسبوع` : `${lo}–${hi} أسابيع`
  return lo === hi ? `${lo} week${lo === 1 ? "" : "s"}` : `${lo}–${hi} weeks`
}

export const DISCLAIMER = {
  en: "Learning guidance only. The percentage measures skills coverage, not your chances: completing the roadmap does not guarantee an interview or a job offer.",
  ar: "إرشاد للتعلم فقط. النسبة تقيس تغطية المهارات وليست فرصك: إتمام خارطة الطريق لا يضمن مقابلة أو عرض عمل.",
}

export function statusMessage(status: GapStatus, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (status) {
    case "vacancy_not_found":
      return t("لم نجد هذه الوظيفة بين الوظائف المنشورة.", "That vacancy was not found among published jobs.")
    case "vacancy_no_skills":
      return t("هذه الوظيفة لا تذكر مهارات واضحة. اختر مساراً مهنياً بدلاً منها.", "This vacancy does not list recognisable skills. Pick a target career instead.")
    case "invalid_request":
      return t("يرجى اختيار مسار مهني أو وظيفة مستهدفة.", "Please choose a target career or vacancy.")
    case "error":
      return t("تحليل المهارات غير متاح مؤقتاً. حاول مرة أخرى.", "Skill analysis is temporarily unavailable. Please try again.")
    default:
      return ""
  }
}

export function errorNotice(code: string | undefined, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (code) {
    case "auth_required":
      return t("انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.", "Your session has ended. Please sign in again.")
    case "forbidden":
      return t("تحليل فجوة المهارات متاح لحسابات المرشحين فقط.", "Skill gap analysis is available to candidate accounts only.")
    case "rate_limited":
      return t("تم بلوغ حد الاستخدام مؤقتاً. حاول بعد قليل.", "Usage limit reached for now. Please try again shortly.")
    case "ai_disabled":
      return t("المساعد الذكي معطّل حالياً من قبل الإدارة.", "The AI assistant is currently turned off by the administrator.")
    default:
      return t("تعذر إتمام التحليل الآن. حاول مرة أخرى.", "Could not complete the analysis right now. Please try again.")
  }
}
