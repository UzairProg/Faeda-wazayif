/**
 * features/company/services/recruitment-assistant.logic.ts
 *
 * Pure helpers for the AI Recruitment Assistant (no React, no network): gateway requests, strict validation of the
 * analysis (fixed whitelist, clamped numbers: no contact details can reach the screen), filtering and messages.
 * The assistant is read-only. It suggests; the employer decides and acts through the normal application screens.
 */

export const RECRUITMENT_FEATURE = "recruitment_assistant"
export const DEFAULT_THRESHOLD = 60
export const DEFAULT_SHORTLIST = 5

export type Tier = "suggested" | "needs_review" | "lower_match" | "unavailable"
export type Severity = "high" | "medium" | "low"
export type AnalysisStatus = "ok" | "no_applications" | "job_not_found" | "invalid_request" | "error"

export interface VacancyOption {
  id: number
  title: string
  town: string
  status: string
  applications: number
}

export interface ReviewFlag {
  code: string
  severity: Severity
  text: string
}

export interface FactorRow {
  key: string
  label: string
  weight: number
  points: number
  fit: number | null
  status: string
  detail: string
}

export interface ApplicantSummary {
  applicationId: number
  candidateId: number | null
  unavailable: boolean
  name: string
  headline: string
  city: string
  yearsText: string
  education: string
  skills: string[]
  isVerified: boolean
  status: string
  appliedAt: string | null
  note: string
  score: number | null
  matchedSkills: string[]
  relatedSkills: string[]
  missingSkills: string[]
  factors: FactorRow[]
  scoreCap: number | null
  reasons: string[]
  cautions: string[]
  reviewFlags: ReviewFlag[]
  summary: string
  suggested: boolean
  tier: Tier
}

export interface RecruitmentAnalysis {
  status: AnalysisStatus
  job: { id: number; title: string; town: string; requirements: { skills: string[]; experience: string; education: string } } | null
  applications: ApplicantSummary[]
  overview: { total: number; summarised: number; teamApplications: number; unavailable: number; suggested: number; needsReview: number; truncated: boolean }
  shortlist: { applicationIds: number[]; threshold: number; size: number; rule: string }
  criteria: { items: { key: string; label: string; weight: number; description: string }[]; note: string } | null
  employerControl: string
  disclaimer: string
}

const str = (v: unknown): string => (typeof v === "string" ? v : "")
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const strList = (v: unknown, max = 20): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : [])
const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n))
const TIERS: Tier[] = ["suggested", "needs_review", "lower_match", "unavailable"]
const SEVERITIES: Severity[] = ["high", "medium", "low"]

// ---------------------------------------------------------------- requests
export const buildVacancies = (): string => JSON.stringify({ action: "vacancies" })

export function buildAnalyze(jobId: number, threshold = DEFAULT_THRESHOLD, shortlistSize = DEFAULT_SHORTLIST): string {
  const id = Math.trunc(Number(jobId))
  if (!Number.isFinite(id) || id <= 0) throw new Error("A vacancy must be selected")
  return JSON.stringify({ action: "analyze", jobId: id, threshold: clamp(Math.round(threshold)), shortlistSize: clamp(Math.round(shortlistSize), 1, 15) })
}

// ---------------------------------------------------------------- responses
function parseFlag(raw: unknown): ReviewFlag | null {
  if (!isObj(raw) || !str(raw.code) || !str(raw.text)) return null
  return { code: str(raw.code), severity: SEVERITIES.includes(raw.severity as Severity) ? (raw.severity as Severity) : "low", text: str(raw.text) }
}

function parseFactor(raw: unknown): FactorRow | null {
  if (!isObj(raw) || !str(raw.key)) return null
  const fit = num(raw.fit)
  return { key: str(raw.key), label: str(raw.label), weight: clamp(num(raw.weight) ?? 0), points: clamp(num(raw.points) ?? 0), fit: fit === null ? null : clamp(Math.round(fit)), status: str(raw.status), detail: str(raw.detail) }
}

function parseApplicant(raw: unknown): ApplicantSummary | null {
  if (!isObj(raw)) return null
  const applicationId = num(raw.applicationId)
  if (applicationId === null) return null
  const score = num(raw.score)
  const unavailable = raw.unavailable === true
  if (!unavailable && !str(raw.name)) return null
  return {
    applicationId,
    candidateId: num(raw.candidateId),
    unavailable,
    name: unavailable ? "" : str(raw.name),
    headline: unavailable ? "" : str(raw.headline),
    city: unavailable ? "" : str(raw.city),
    yearsText: unavailable ? "" : str(raw.yearsText),
    education: unavailable ? "" : str(raw.education),
    skills: unavailable ? [] : strList(raw.skills, 20),
    isVerified: raw.isVerified === true,
    status: str(raw.status),
    appliedAt: str(raw.appliedAt) || null,
    note: unavailable ? "" : str(raw.note),
    score: score === null || unavailable ? null : clamp(Math.round(score)),
    matchedSkills: strList(raw.matchedSkills),
    relatedSkills: strList(raw.relatedSkills),
    missingSkills: strList(raw.missingSkills),
    factors: (Array.isArray(raw.factors) ? raw.factors : []).map(parseFactor).filter((f): f is FactorRow => f !== null).slice(0, 6),
    scoreCap: num(raw.scoreCap),
    reasons: strList(raw.reasons, 6),
    cautions: strList(raw.cautions, 6),
    reviewFlags: (Array.isArray(raw.reviewFlags) ? raw.reviewFlags : []).map(parseFlag).filter((f): f is ReviewFlag => f !== null).slice(0, 10),
    summary: str(raw.summary),
    suggested: raw.suggested === true && !unavailable,
    tier: TIERS.includes(raw.tier as Tier) ? (raw.tier as Tier) : unavailable ? "unavailable" : "lower_match",
  }
}

export function parseVacancies(data: unknown): VacancyOption[] | null {
  if (!isObj(data) || data.type !== "recruitment_assistant" || data.action !== "vacancies" || data.status !== "ok") return null
  return (Array.isArray(data.vacancies) ? data.vacancies : [])
    .filter(isObj)
    .map((v) => ({ id: num(v.id) ?? 0, title: str(v.title), town: str(v.town), status: str(v.status), applications: Math.max(0, Math.round(num(v.applications) ?? 0)) }))
    .filter((v) => v.id > 0 && v.title)
    .slice(0, 200)
}

export function parseAnalysis(data: unknown): RecruitmentAnalysis | null {
  if (!isObj(data) || data.type !== "recruitment_assistant" || data.action !== "analyze") return null
  const status = ["ok", "no_applications", "job_not_found", "invalid_request", "error"].includes(str(data.status)) ? (data.status as AnalysisStatus) : null
  if (!status) return null
  const empty = { total: 0, summarised: 0, teamApplications: 0, unavailable: 0, suggested: 0, needsReview: 0, truncated: false }
  if (status === "job_not_found" || status === "invalid_request" || status === "error") {
    return { status, job: null, applications: [], overview: empty, shortlist: { applicationIds: [], threshold: DEFAULT_THRESHOLD, size: DEFAULT_SHORTLIST, rule: "" }, criteria: null, employerControl: "", disclaimer: str(data.disclaimer) }
  }
  const j = isObj(data.job) ? data.job : null
  const o = isObj(data.overview) ? data.overview : null
  const s = isObj(data.shortlist) ? data.shortlist : null
  if (!j || !o || !s) return null
  const req = isObj(j.requirements) ? j.requirements : {}
  const c = isObj(data.criteria) ? data.criteria : null
  return {
    status,
    job: { id: num(j.id) ?? 0, title: str(j.title), town: str(j.town), requirements: { skills: strList(req.skills, 15), experience: str(req.experience), education: str(req.education) } },
    applications: (Array.isArray(data.applications) ? data.applications : []).map(parseApplicant).filter((a): a is ApplicantSummary => a !== null).slice(0, 200),
    overview: {
      total: Math.max(0, Math.round(num(o.total) ?? 0)),
      summarised: Math.max(0, Math.round(num(o.summarised) ?? 0)),
      teamApplications: Math.max(0, Math.round(num(o.teamApplications) ?? 0)),
      unavailable: Math.max(0, Math.round(num(o.unavailable) ?? 0)),
      suggested: Math.max(0, Math.round(num(o.suggested) ?? 0)),
      needsReview: Math.max(0, Math.round(num(o.needsReview) ?? 0)),
      truncated: o.truncated === true,
    },
    shortlist: {
      applicationIds: (Array.isArray(s.applicationIds) ? s.applicationIds : []).map(num).filter((n): n is number => n !== null).slice(0, 15),
      threshold: clamp(Math.round(num(s.threshold) ?? DEFAULT_THRESHOLD)),
      size: clamp(Math.round(num(s.size) ?? DEFAULT_SHORTLIST), 1, 15),
      rule: str(s.rule),
    },
    criteria: c ? { items: (Array.isArray(c.items) ? c.items : []).filter(isObj).map((i) => ({ key: str(i.key), label: str(i.label), weight: clamp(num(i.weight) ?? 0), description: str(i.description) })).filter((i) => i.key), note: str(c.note) } : null,
    employerControl: str(data.employerControl),
    disclaimer: str(data.disclaimer),
  }
}

export type TierFilter = "all" | Tier

export function filterApplicants(list: ApplicantSummary[], filter: TierFilter): ApplicantSummary[] {
  return filter === "all" ? list : list.filter((a) => a.tier === filter)
}

export function tierCounts(list: ApplicantSummary[]): Record<TierFilter, number> {
  const out: Record<TierFilter, number> = { all: list.length, suggested: 0, needs_review: 0, lower_match: 0, unavailable: 0 }
  for (const a of list) out[a.tier] += 1
  return out
}

export function scoreBand(score: number): "strong" | "good" | "fair" | "low" {
  return score >= 80 ? "strong" : score >= 60 ? "good" : score >= 40 ? "fair" : "low"
}

export function tierLabel(tier: Tier, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  return { suggested: t("مقترح للمراجعة", "Suggested for review"), needs_review: t("يحتاج مراجعة بشرية", "Needs human review"), lower_match: t("تطابق أقل", "Lower match"), unavailable: t("الحساب غير متاح", "Account unavailable") }[tier]
}

export function statusMessage(status: AnalysisStatus, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (status) {
    case "no_applications":
      return t("لا توجد طلبات على هذه الوظيفة بعد.", "This vacancy has no applications yet.")
    case "job_not_found":
      return t("لم نجد هذه الوظيفة بين وظائف منشأتك.", "That vacancy was not found among your company's jobs.")
    case "invalid_request":
      return t("يرجى اختيار إحدى وظائفك أولاً.", "Please choose one of your vacancies first.")
    case "error":
      return t("مساعد التوظيف غير متاح مؤقتاً. حاول مرة أخرى.", "The recruitment assistant is temporarily unavailable. Please try again.")
    default:
      return ""
  }
}

export const DISCLAIMER = {
  en: "These summaries and the suggested shortlist are aids for your review. The assistant has not shortlisted, rejected, contacted or hired anyone: every decision is yours.",
  ar: "هذه الملخصات والقائمة المقترحة وسائل مساعدة لمراجعتك. لم يقم المساعد بترشيح أو رفض أو مراسلة أو توظيف أي شخص: كل قرار يعود إليك.",
}

export function errorNotice(code: string | undefined, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (code) {
    case "auth_required":
      return t("انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى بحساب المنشأة.", "Your session has ended. Please sign in again with your company account.")
    case "forbidden":
      return t("مساعد التوظيف متاح لحسابات المنشآت فقط.", "The recruitment assistant is available to company accounts only.")
    case "rate_limited":
      return t("تم بلوغ حد الاستخدام مؤقتاً. حاول بعد قليل.", "Usage limit reached for now. Please try again shortly.")
    case "ai_disabled":
      return t("المساعد الذكي معطّل حالياً من قبل الإدارة.", "The AI assistant is currently turned off by the administrator.")
    default:
      return t("تعذر إتمام التحليل الآن. حاول مرة أخرى.", "Could not complete the analysis right now. Please try again.")
  }
}
