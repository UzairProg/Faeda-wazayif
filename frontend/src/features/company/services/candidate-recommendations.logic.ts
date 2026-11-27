/**
 * features/company/services/candidate-recommendations.logic.ts
 *
 * Pure helpers for the "AI Candidate Recommendations" panel (no React, no network), so they can be unit tested.
 * The server decides who the company may see and writes every explanation; the browser only displays it.
 * `parseCandidateRecommendations` copies a fixed whitelist of fields, so even if a response ever carried more
 * (for example an e-mail address) it could never reach the screen.
 */

export const CANDIDATE_FEATURE = "candidate_recommendations"

export type CandidateScope = "all" | "applied" | "pool"
export type CandidateStatus =
  | "ok"
  | "no_candidates"
  | "job_not_found"
  | "job_has_no_requirements"
  | "invalid_request"
  | "candidate_not_available"
  | "error"

const STATUSES: CandidateStatus[] = [
  "ok", "no_candidates", "job_not_found", "job_has_no_requirements", "invalid_request", "candidate_not_available", "error",
]
const FACTOR_STATUSES: FactorStatus[] = ["met", "partial", "unmet", "not_scored"]
const MAX_CANDIDATES = 25

export interface CandidateMatch {
  candidateId: number
  name: string
  headline: string
  city: string
  yearsOfExperience: string
  education: string
  skills: string[]
  isVerified: boolean
  source: "applied" | "pool"
  score: number
  matchedSkills: string[]
  relatedSkills: string[]
  missingSkills: string[]
  reasons: string[]
  cautions: string[]
  factors: ScoreFactor[]
  /** Set when the minimum-experience cap lowered the score (the factor points then add up to more than the score). */
  scoreCap: number | null
}

export type FactorStatus = "met" | "partial" | "unmet" | "not_scored"

/** One row of the transparent score breakdown: its share of the score, the points it earned and how well it fit. */
export interface ScoreFactor {
  key: string
  label: string
  weight: number
  points: number
  fit: number | null
  status: FactorStatus
  detail: string
}

export interface MatchingCriteria {
  items: { key: string; label: string; weight: number; description: string }[]
  note: string
}

export interface VacancySummary {
  id: number
  title: string
  town: string
  requiredSkills: string[]
  experience: string
  education: string
}

export interface CandidateRecommendations {
  status: CandidateStatus
  job: VacancySummary | null
  candidates: CandidateMatch[]
  poolSize: number
  notice: string
  criteria: MatchingCriteria | null
}

const str = (v: unknown): string => (typeof v === "string" ? v : "")
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const strList = (v: unknown, max = 30): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, max) : []

/** Message understood by the backend feature. Only ids are sent; the server decides who may be seen. */
export function buildCandidateRequest(jobId: number, scope: CandidateScope = "all"): string {
  const id = Math.trunc(Number(jobId))
  if (!Number.isFinite(id) || id <= 0) throw new Error("A vacancy must be selected")
  return scope === "all" ? `JOB:${id}` : `JOB:${id} SCOPE:${scope}`
}

/** One candidate against one vacancy (a full, always-shown breakdown). */
export function buildCompareRequest(jobId: number, candidateId: number): string {
  const j = Math.trunc(Number(jobId))
  const c = Math.trunc(Number(candidateId))
  if (!Number.isFinite(j) || j <= 0 || !Number.isFinite(c) || c <= 0) throw new Error("A vacancy and a candidate are required")
  return `JOB:${j} CANDIDATE:${c}`
}

function parseFactor(raw: unknown): ScoreFactor | null {
  if (!raw || typeof raw !== "object") return null
  const f = raw as Record<string, unknown>
  const status = FACTOR_STATUSES.includes(f.status as FactorStatus) ? (f.status as FactorStatus) : null
  const weight = num(f.weight)
  const points = num(f.points)
  if (!status || !str(f.key) || weight === null || points === null) return null
  const fit = num(f.fit)
  return {
    key: str(f.key),
    label: str(f.label),
    weight: Math.max(0, Math.min(100, Math.round(weight))),
    points: Math.max(0, Math.min(100, Math.round(points))),
    fit: fit === null ? null : Math.max(0, Math.min(100, Math.round(fit))),
    status,
    detail: str(f.detail),
  }
}

function parseCriteria(raw: unknown): MatchingCriteria | null {
  if (!raw || typeof raw !== "object") return null
  const c = raw as Record<string, unknown>
  const items = (Array.isArray(c.items) ? c.items : [])
    .map((i): MatchingCriteria["items"][number] | null => {
      if (!i || typeof i !== "object") return null
      const o = i as Record<string, unknown>
      const weight = num(o.weight)
      return str(o.key) && str(o.label) && weight !== null
        ? { key: str(o.key), label: str(o.label), weight, description: str(o.description) }
        : null
    })
    .filter((i): i is MatchingCriteria["items"][number] => i !== null)
  return items.length ? { items, note: str(c.note) } : null
}

function parseCandidate(raw: unknown): CandidateMatch | null {
  if (!raw || typeof raw !== "object") return null
  const c = raw as Record<string, unknown>
  const id = num(c.candidateId)
  const score = num(c.score)
  if (id === null || score === null || !str(c.name)) return null
  return {
    candidateId: id,
    name: str(c.name),
    headline: str(c.headline),
    city: str(c.city),
    yearsOfExperience: str(c.yearsOfExperience),
    education: str(c.education),
    skills: strList(c.skills, 12),
    isVerified: c.isVerified === true,
    source: c.source === "applied" ? "applied" : "pool",
    score: Math.max(0, Math.min(100, Math.round(score))),
    matchedSkills: strList(c.matchedSkills),
    relatedSkills: strList(c.relatedSkills),
    missingSkills: strList(c.missingSkills),
    reasons: strList(c.reasons, 6),
    cautions: strList(c.cautions, 6),
    factors: (Array.isArray(c.factors) ? c.factors : []).map(parseFactor).filter((f): f is ScoreFactor => f !== null).slice(0, 8),
    scoreCap: num(c.scoreCap),
  }
}

/** Validate the gateway's `data` payload. Returns null for anything that is not a candidate-recommendation result. */
export function parseCandidateRecommendations(data: unknown): CandidateRecommendations | null {
  if (!data || typeof data !== "object") return null
  const d = data as Record<string, unknown>
  if (d.type !== "candidate_recommendations") return null
  if (!STATUSES.includes(d.status as CandidateStatus)) return null
  const j = d.job && typeof d.job === "object" ? (d.job as Record<string, unknown>) : null
  const jobId = j ? num(j.id) : null
  const candidates = (Array.isArray(d.candidates) ? d.candidates : [])
    .map(parseCandidate)
    .filter((c): c is CandidateMatch => c !== null)
    .slice(0, MAX_CANDIDATES)
  return {
    status: d.status as CandidateStatus,
    job:
      j && jobId !== null
        ? {
            id: jobId,
            title: str(j.title),
            town: str(j.town),
            requiredSkills: strList(j.requiredSkills, 15),
            experience: str(j.experience),
            education: str(j.education),
          }
        : null,
    candidates: d.status === "ok" ? candidates : [],
    poolSize: num(d.poolSize) ?? 0,
    notice: str(d.notice),
    criteria: parseCriteria(d.criteria),
  }
}

/** Progress-bar tone for a factor. Never says "reject": an unmet factor is shown as information only. */
export function factorTone(status: FactorStatus): "good" | "mid" | "low" | "muted" {
  return status === "met" ? "good" : status === "partial" ? "mid" : status === "unmet" ? "low" : "muted"
}

export function scoreBand(score: number): "strong" | "good" | "partial" | "low" {
  if (score >= 80) return "strong"
  if (score >= 60) return "good"
  if (score >= 40) return "partial"
  return "low"
}

/** Only jobs the employer can sensibly match against: not closed/archived. */
export function selectableJobs<T extends { id: number; title: string; status?: string }>(jobs: T[]): T[] {
  const hidden = new Set(["closed", "archived", "deleted", "rejected"])
  return jobs.filter((j) => j && Number.isFinite(j.id) && j.title && !hidden.has(String(j.status ?? "").toLowerCase()))
}

export function statusMessage(status: CandidateStatus, jobTitle: string, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (status) {
    case "no_candidates":
      return t(`لم نجد حالياً مرشحاً متاحاً ومطابقاً لوظيفة «${jobTitle}».`, `No authorised candidate matches “${jobTitle}” yet.`)
    case "job_not_found":
      return t("لم نجد هذه الوظيفة ضمن وظائف منشأتك.", "That vacancy was not found among your company's jobs.")
    case "job_has_no_requirements":
      return t(
        `الوظيفة «${jobTitle}» لا تذكر مهارات مطلوبة بعد. أضفها إلى الوظيفة ثم أعد المحاولة.`,
        `“${jobTitle}” does not list required skills yet. Add them to the vacancy, then try again.`
      )
    case "candidate_not_available":
      return t("ملف هذا المرشح غير متاح لك.", "That candidate's profile is not available to you.")
    case "invalid_request":
      return t("يرجى اختيار إحدى وظائفك أولاً.", "Please select one of your vacancies first.")
    case "error":
      return t("توصيات المرشحين غير متاحة مؤقتاً. حاول مرة أخرى.", "Candidate recommendations are temporarily unavailable. Please try again.")
    default:
      return ""
  }
}

/** "3 suggested from 6 profiles you may view", with correct Arabic number grammar. */
export function countText(shown: number, pool: number, isRtl: boolean): string {
  if (!isRtl) return `${shown} suggested from ${pool} profile${pool === 1 ? "" : "s"} you may view`
  const who = shown === 1 ? "مرشح واحد" : shown === 2 ? "مرشحان" : shown <= 10 ? `${shown} مرشحين` : `${shown} مرشحاً`
  const from = pool === 1 ? "ملف واحد" : pool === 2 ? "ملفين" : pool <= 10 ? `${pool} ملفات` : `${pool} ملفاً`
  return `${who} مقترحاً من ${from} متاحاً لك`
}

export function errorNotice(code: string | undefined, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (code) {
    case "auth_required":
      return t("انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى بحساب المنشأة.", "Your session has ended. Please sign in again with your company account.")
    case "forbidden":
      return t("هذه الميزة متاحة لحسابات المنشآت فقط.", "This feature is available to company accounts only.")
    case "rate_limited":
      return t("تم بلوغ حد الاستخدام مؤقتاً. حاول بعد قليل.", "Usage limit reached for now. Please try again shortly.")
    case "ai_disabled":
      return t("المساعد الذكي معطّل حالياً من قبل الإدارة.", "The AI assistant is currently turned off by the administrator.")
    default:
      return t("تعذر جلب التوصيات الآن. حاول مرة أخرى.", "Could not load recommendations right now. Please try again.")
  }
}
