/**
 * features/candidate/services/career-guidance.logic.ts
 *
 * Pure helpers for AI Career Guidance (no React, no network): requests for the gateway, strict validation of the
 * responses (fixed whitelist, clamped numbers) and user-facing messages. Everything shown is a SUGGESTION to explore:
 * nothing here states or implies that a career path or learning plan leads to a job.
 */

export const CAREER_GUIDANCE_FEATURE = "career_guidance"
export const TEXT_MAX = 300

export type GuidanceStatus = "ok" | "limited" | "needs_info" | "invalid_request" | "error"
export type Importance = "essential" | "important" | "nice"

export interface Factor {
  key: string
  label: string
  weight: number
  fit: number | null
  detail: string
}

export interface DevelopSkill {
  label: string
  importance: Importance
  why: string
  learn: string[]
  practice: string
  weeks: [number, number]
  note: string
  suggestedSkill: string
}

export interface VacancyLink {
  id: number
  title: string
  company: string
  town: string
  match: "title" | "skills"
  youHave: string[]
  youMiss: string[]
}

export interface MarketSkill {
  skill: string
  count: number
  youHave: boolean
}

export interface Direction {
  key: string
  label: string
  summary: string
  score: number
  fit: string
  factors: Factor[]
  matchedSkills: string[]
  partlyMatched: string[]
  why: string[]
  detailed: boolean
  skillsToDevelop: DevelopSkill[]
  vacancies: VacancyLink[]
  vacancyCount: number
  marketSkills: MarketSkill[]
  nextSteps: string[]
  skillGapTarget: string
}

export interface OtherDirection {
  key: string
  label: string
  summary: string
  score: number | null
  fit: string
  matchedSkills: string[]
  why: string[]
}

export interface Completeness {
  percent: number
  present: string[]
  missing: { key: string; hint: string }[]
}

export interface GuidanceInputs {
  skills: string[]
  profileSkills: string[]
  usedOverride: boolean
  interests: string
  goal: string
  education: boolean
  yearsKnown: boolean
  field: string
}

export interface Guidance {
  status: GuidanceStatus
  directions: Direction[]
  others: OtherDirection[]
  completeness: Completeness
  inputs: GuidanceInputs
  message: string
  fieldVacancies: { id: number; title: string; town: string }[]
  disclaimer: string
}

const str = (v: unknown): string => (typeof v === "string" ? v : "")
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const strList = (v: unknown, max = 12): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : [])
const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n))
const isImportance = (v: unknown): v is Importance => v === "essential" || v === "important" || v === "nice"

// ---------------------------------------------------------------- requests
export function cleanText(text: string): string {
  return text.replace(/<[^>]*>/g, " ").replace(/[<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, TEXT_MAX)
}

export function buildGuide(o: { skills?: string[] | null; interests?: string; goal?: string } = {}): string {
  return JSON.stringify({ action: "guide", skills: o.skills ?? undefined, interests: cleanText(o.interests ?? ""), goal: cleanText(o.goal ?? "") })
}

export function buildExplore(career: string, o: { skills?: string[] | null; interests?: string; goal?: string } = {}): string {
  if (!career) throw new Error("A career direction is required")
  return JSON.stringify({ action: "explore", career, skills: o.skills ?? undefined, interests: cleanText(o.interests ?? ""), goal: cleanText(o.goal ?? "") })
}

// ---------------------------------------------------------------- responses
const weeks = (v: unknown): [number, number] => {
  const a = Array.isArray(v) ? v : []
  const lo = clamp(Math.round(num(a[0]) ?? 1), 1, 60)
  return [lo, Math.max(lo, clamp(Math.round(num(a[1]) ?? lo), 1, 60))]
}

function parseFactor(raw: unknown): Factor | null {
  if (!isObj(raw) || !str(raw.key)) return null
  const fit = num(raw.fit)
  return { key: str(raw.key), label: str(raw.label), weight: clamp(num(raw.weight) ?? 0), fit: fit === null ? null : clamp(Math.round(fit)), detail: str(raw.detail) }
}

function parseDevelop(raw: unknown): DevelopSkill | null {
  if (!isObj(raw) || !str(raw.label) || !isImportance(raw.importance)) return null
  return {
    label: str(raw.label),
    importance: raw.importance,
    why: str(raw.why),
    learn: strList(raw.learn, 4),
    practice: str(raw.practice),
    weeks: weeks(raw.weeks),
    note: str(raw.note),
    suggestedSkill: str(raw.suggestedSkill) || str(raw.label),
  }
}

function parseVacancy(raw: unknown): VacancyLink | null {
  if (!isObj(raw) || !str(raw.title)) return null
  const id = num(raw.id)
  if (id === null) return null
  return { id, title: str(raw.title), company: str(raw.company), town: str(raw.town), match: raw.match === "skills" ? "skills" : "title", youHave: strList(raw.youHave, 4), youMiss: strList(raw.youMiss, 4) }
}

export function parseDirection(raw: unknown): Direction | null {
  if (!isObj(raw) || !str(raw.key) || !str(raw.label)) return null
  const score = num(raw.score)
  if (score === null) return null
  return {
    key: str(raw.key),
    label: str(raw.label),
    summary: str(raw.summary),
    score: clamp(Math.round(score)),
    fit: str(raw.fit),
    factors: (Array.isArray(raw.factors) ? raw.factors : []).map(parseFactor).filter((f): f is Factor => f !== null).slice(0, 5),
    matchedSkills: strList(raw.matchedSkills, 8),
    partlyMatched: strList(raw.partlyMatched, 6),
    why: strList(raw.why, 5),
    detailed: raw.detailed === true,
    skillsToDevelop: (Array.isArray(raw.skillsToDevelop) ? raw.skillsToDevelop : []).map(parseDevelop).filter((g): g is DevelopSkill => g !== null).slice(0, 6),
    vacancies: (Array.isArray(raw.vacancies) ? raw.vacancies : []).map(parseVacancy).filter((v): v is VacancyLink => v !== null).slice(0, 8),
    vacancyCount: Math.max(0, Math.round(num(raw.vacancyCount) ?? 0)),
    marketSkills: (Array.isArray(raw.marketSkills) ? raw.marketSkills : [])
      .filter(isObj)
      .map((m) => ({ skill: str(m.skill), count: Math.max(0, Math.round(num(m.count) ?? 0)), youHave: m.youHave === true }))
      .filter((m) => m.skill)
      .slice(0, 5),
    nextSteps: strList(raw.nextSteps, 6),
    skillGapTarget: str(raw.skillGapTarget),
  }
}

function parseOther(raw: unknown): OtherDirection | null {
  if (!isObj(raw) || !str(raw.key) || !str(raw.label)) return null
  const score = num(raw.score)
  return { key: str(raw.key), label: str(raw.label), summary: str(raw.summary), score: score === null ? null : clamp(Math.round(score)), fit: str(raw.fit), matchedSkills: strList(raw.matchedSkills, 6), why: strList(raw.why, 3) }
}

function parseCommon(d: Record<string, unknown>): Pick<Guidance, "completeness" | "inputs" | "disclaimer"> | null {
  const c = isObj(d.completeness) ? d.completeness : null
  const i = isObj(d.inputs) ? d.inputs : null
  if (!c || !i) return null
  return {
    completeness: {
      percent: clamp(Math.round(num(c.percent) ?? 0)),
      present: strList(c.present, 6),
      missing: (Array.isArray(c.missing) ? c.missing : []).filter(isObj).map((m) => ({ key: str(m.key), hint: str(m.hint) })).filter((m) => m.key && m.hint).slice(0, 6),
    },
    inputs: {
      skills: strList(i.skills, 60),
      profileSkills: strList(i.profileSkills, 200),
      usedOverride: i.usedOverride === true,
      interests: str(i.interests),
      goal: str(i.goal),
      education: i.education === true,
      yearsKnown: i.yearsKnown === true,
      field: str(i.field),
    },
    disclaimer: str(d.disclaimer),
  }
}

export function parseGuidance(data: unknown): Guidance | null {
  if (!isObj(data) || data.type !== "career_guidance" || data.action !== "guide") return null
  const status = ["ok", "limited", "needs_info", "invalid_request", "error"].includes(str(data.status)) ? (data.status as GuidanceStatus) : null
  if (!status) return null
  const common = parseCommon(data)
  if (!common) return status === "ok" || status === "limited" || status === "needs_info" ? null : { status, directions: [], others: [], completeness: { percent: 0, present: [], missing: [] }, inputs: { skills: [], profileSkills: [], usedOverride: false, interests: "", goal: "", education: false, yearsKnown: false, field: "" }, message: "", fieldVacancies: [], disclaimer: "" }
  return {
    status,
    directions: (Array.isArray(data.directions) ? data.directions : []).map(parseDirection).filter((x): x is Direction => x !== null).slice(0, 6),
    others: (Array.isArray(data.others) ? data.others : []).map(parseOther).filter((x): x is OtherDirection => x !== null).slice(0, 12),
    message: str(data.message),
    fieldVacancies: (Array.isArray(data.fieldVacancies) ? data.fieldVacancies : [])
      .filter(isObj)
      .map((v) => ({ id: num(v.id) ?? 0, title: str(v.title), town: str(v.town) }))
      .filter((v) => v.id > 0 && v.title)
      .slice(0, 4),
    ...common,
  }
}

export function parseExplore(data: unknown): Direction | null {
  if (!isObj(data) || data.type !== "career_guidance" || data.action !== "explore" || data.status !== "ok") return null
  const d = parseDirection(data.direction)
  return d && d.detailed ? d : null
}

export function fitTone(score: number): "strong" | "good" | "explore" | "stretch" {
  return score >= 70 ? "strong" : score >= 50 ? "good" : score >= 30 ? "explore" : "stretch"
}

export function formatWeeks(range: [number, number], isRtl: boolean): string {
  const [lo, hi] = range
  if (isRtl) return lo === hi ? `${lo} أسبوع` : `${lo}–${hi} أسابيع`
  return lo === hi ? `${lo} week${lo === 1 ? "" : "s"}` : `${lo}–${hi} weeks`
}

export const DISCLAIMER = {
  en: "These are suggestions to explore, based on what you shared and on published vacancies. They are not predictions: no career path or learning plan guarantees an interview or a job offer.",
  ar: "هذه اقتراحات للاستكشاف مبنية على ما شاركته وعلى الوظائف المنشورة. وهي ليست تنبؤات: لا يضمن أي مسار مهني أو خطة تعلم مقابلة أو عرض عمل.",
}

export function errorNotice(code: string | undefined, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (code) {
    case "auth_required":
      return t("انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.", "Your session has ended. Please sign in again.")
    case "forbidden":
      return t("الإرشاد المهني متاح لحسابات المرشحين فقط.", "Career guidance is available to candidate accounts only.")
    case "rate_limited":
      return t("تم بلوغ حد الاستخدام مؤقتاً. حاول بعد قليل.", "Usage limit reached for now. Please try again shortly.")
    case "ai_disabled":
      return t("المساعد الذكي معطّل حالياً من قبل الإدارة.", "The AI assistant is currently turned off by the administrator.")
    default:
      return t("تعذر جلب الإرشاد الآن. حاول مرة أخرى.", "Could not load guidance right now. Please try again.")
  }
}
