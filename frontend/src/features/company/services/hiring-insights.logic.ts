/**
 * features/company/services/hiring-insights.logic.ts
 *
 * Pure helpers for AI Salary and Hiring Insights (no React, no network): gateway requests, strict validation of the
 * response (fixed whitelist, clamped numbers), chart-data shaping and honest messages. Nothing here predicts: figures are
 * shown as the server returned them, with their sample sizes, sources and dates.
 */

export const INSIGHTS_FEATURE = "hiring_insights"

export type ExperienceKey = "any" | "entry" | "mid" | "senior"
export type InsightsStatus = "ok" | "no_data" | "unsupported_location" | "invalid_request" | "error"

export interface InsightsFilters {
  role: string
  location: string
  industry: string
  experience: ExperienceKey
}

export interface InsightsOptions {
  roles: string[]
  industries: string[]
  cities: { key: string; label: string }[]
  experience: { key: ExperienceKey; label: string }[]
  vacanciesAnalysed: number
}

export interface SummaryCard {
  key: string
  label: string
  value: number | null
  unit: string
  sample: number
  detail: string
}

export interface SalaryStats {
  n: number
  low: number
  median: number
  high: number
  observedMin: number
  observedMax: number
  newestDays: number
  medianAgeDays: number
  mix: { label: string; count: number }[]
}

export interface SalaryRow {
  key: string
  label: string
  vacancies: number
  withSalary: number
  median: number | null
  low: number | null
  high: number | null
}

export interface BenchmarkRecord {
  role: string
  location: string
  industry: string
  low: number
  high: number
  median: number
  experience: string
  match: string
  source: string
  provider: string
  url: string
  license: string
  published: string
  ageDays: number | null
  methodology: string
  status: string
  demandLevel: string
  talentAvailability: string
  hiringCompetition: string
}

export interface SkillRow {
  skill: string
  vacancies: number
  sharePercent: number
  candidates: number | null
}

export interface MonthRow {
  month: string
  matching: number
  allVacancies: number
}

export interface SourceRow {
  id: string
  name: string
  type: string
  approved: boolean
  records: number | null
  newestDays: number | null
  oldestDays: number | null
  published: string
  provider: string
  url: string
  usedFor: string
  matchingRecords: number | null
  note: string
}

export interface Confidence {
  level: number
  label: string
  reasons: string[]
  note: string
}

export interface HiringInsights {
  status: InsightsStatus
  message: string
  generatedAt: string
  filters: { role: string; location: string; industry: string; experience: string; experienceLabel: string }
  matchingVacancies: number
  lowSample: boolean
  unstatedExperienceExcluded: number
  cards: SummaryCard[]
  salary: { currency: string; period: string; withSalary: number; matching: number; advertised: SalaryStats | null; message: string; byLocation: SalaryRow[]; byExperience: SalaryRow[] } | null
  benchmarks: { records: BenchmarkRecord[]; skipped: { record: string; reason: string }[]; note: string }
  skills: { vacanciesConsidered: number; withSkills: number; top: SkillRow[]; message: string; supplyNote: string } | null
  trends: {
    postingsByMonth: MonthRow[]
    last90Days: number
    previous90Days: number
    competition: { vacancies: number; medianApplications: number | null; totalApplications: number | null }
    workplace: { remote: number; hybrid: number; onsite: number }
    jobTypes: { type: string; count: number }[]
    note: string
    newestPostingDays: number | null
  } | null
  confidence: Confidence | null
  sources: SourceRow[]
  freshness: { newestVacancyDays: number | null; stale: boolean }
  limitations: string[]
  disclaimer: string
  howCalculated: string[]
  suggestions: string[]
}

const str = (v: unknown, max = 400): string => (typeof v === "string" ? v.slice(0, max) : "")
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const nonNeg = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0))
const money = (v: unknown): number | null => {
  const n = num(v)
  return n === null || n < 0 ? null : Math.round(n)
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const list = (v: unknown, max: number): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj).slice(0, max) : [])
const strList = (v: unknown, max = 10): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 400)).slice(0, max) : [])
const EXPERIENCE: ExperienceKey[] = ["any", "entry", "mid", "senior"]
const STATUSES: InsightsStatus[] = ["ok", "no_data", "unsupported_location", "invalid_request", "error"]

// ---------------------------------------------------------------- requests
export const buildOptions = (): string => JSON.stringify({ action: "options" })

export function buildInsights(f: InsightsFilters): string {
  const role = f.role.replace(/\s+/g, " ").trim().slice(0, 100)
  if (!role) throw new Error("A role is required")
  const experience = EXPERIENCE.includes(f.experience) ? f.experience : "any"
  return JSON.stringify({ action: "insights", role, location: f.location.trim().slice(0, 60), industry: f.industry.trim().slice(0, 60), experience })
}

// ---------------------------------------------------------------- responses
export function parseOptions(data: unknown): InsightsOptions | null {
  if (!isObj(data) || data.type !== "hiring_insights" || data.action !== "options" || data.status !== "ok") return null
  return {
    roles: strList(data.roles, 15),
    industries: strList(data.industries, 15),
    cities: list(data.cities, 20).map((c) => ({ key: str(c.key, 30), label: str(c.label, 40) })).filter((c) => c.key && c.label),
    experience: list(data.experience, 4).filter((e) => EXPERIENCE.includes(e.key as ExperienceKey)).map((e) => ({ key: e.key as ExperienceKey, label: str(e.label, 60) })),
    vacanciesAnalysed: nonNeg(data.vacanciesAnalysed),
  }
}

function parseRow(r: Record<string, unknown>): SalaryRow {
  return { key: str(r.key, 30), label: str(r.label, 60), vacancies: nonNeg(r.vacancies), withSalary: nonNeg(r.withSalary), median: money(r.median), low: money(r.low), high: money(r.high) }
}

function parseSource(r: Record<string, unknown>): SourceRow {
  const rec = num(r.records)
  return {
    id: str(r.id, 80), name: str(r.name, 200), type: str(r.type, 120), approved: r.approved === true, records: rec === null ? null : Math.max(0, Math.round(rec)),
    newestDays: num(r.newestDays) === null ? null : nonNeg(r.newestDays), oldestDays: num(r.oldestDays) === null ? null : nonNeg(r.oldestDays), published: str(r.published, 40), provider: str(r.provider, 200),
    url: /^https:\/\//.test(str(r.url, 300)) ? str(r.url, 300) : "", usedFor: str(r.usedFor, 200), matchingRecords: num(r.matchingRecords) === null ? null : nonNeg(r.matchingRecords), note: str(r.note, 300),
  }
}

function parseBenchmark(r: Record<string, unknown>): BenchmarkRecord {
  return {
    role: str(r.role, 120), location: str(r.location, 80), industry: str(r.industry, 80), low: money(r.low) ?? 0, high: money(r.high) ?? 0, median: money(r.median) ?? 0, experience: str(r.experience, 20),
    match: str(r.match, 60), source: str(r.source, 200), provider: str(r.provider, 200), url: /^https:\/\//.test(str(r.url, 300)) ? str(r.url, 300) : "", license: str(r.license, 200), published: str(r.published, 40),
    ageDays: num(r.ageDays) === null ? null : nonNeg(r.ageDays), methodology: str(r.methodology, 500), status: str(r.status, 40), demandLevel: str(r.demandLevel, 40),
    talentAvailability: str(r.talentAvailability, 40), hiringCompetition: str(r.hiringCompetition, 40),
  }
}

export function parseInsights(data: unknown): HiringInsights | null {
  if (!isObj(data) || data.type !== "hiring_insights") return null
  if (!STATUSES.includes(data.status as InsightsStatus)) return null
  // the server's invalid-request and internal-error replies carry no action; every other reply must be an "insights" reply
  const bare = data.action === undefined && (data.status === "invalid_request" || data.status === "error")
  if (data.action !== "insights" && !bare) return null
  const status = data.status as InsightsStatus
  const f = isObj(data.filters) ? data.filters : {}
  const out: HiringInsights = {
    status, message: str(data.message), generatedAt: str(data.generatedAt, 20),
    filters: { role: str(f.role, 100), location: str(f.location, 60), industry: str(f.industry, 60), experience: str(f.experience, 10), experienceLabel: str(f.experienceLabel, 60) },
    matchingVacancies: nonNeg(data.matchingVacancies), lowSample: data.lowSample === true, unstatedExperienceExcluded: nonNeg(data.unstatedExperienceExcluded), cards: [], salary: null,
    benchmarks: { records: [], skipped: [], note: "" }, skills: null, trends: null, confidence: null, sources: list(data.sources, 12).map(parseSource),
    freshness: { newestVacancyDays: null, stale: false }, limitations: strList(data.limitations, 8), disclaimer: str(data.disclaimer), howCalculated: strList(data.howCalculated, 8), suggestions: strList(data.suggestions, 5),
  }
  if (status !== "ok") {
    const b = isObj(data.benchmarks) ? data.benchmarks : {}
    out.benchmarks = { records: list(b.records, 6).map(parseBenchmark), skipped: [], note: str(b.note) }
    return out
  }
  out.cards = list(data.cards, 6).map((c) => ({ key: str(c.key, 30), label: str(c.label, 120), value: num(c.value), unit: str(c.unit, 20), sample: nonNeg(c.sample), detail: str(c.detail, 160) })).filter((c) => c.key)
  const s = data.salary
  if (isObj(s)) {
    const a = isObj(s.advertised) ? s.advertised : null
    out.salary = {
      currency: str(s.currency, 6) || "SAR", period: str(s.period, 12) || "monthly", withSalary: nonNeg(s.withSalary), matching: nonNeg(s.matching), message: str(s.message),
      advertised: a ? {
        n: nonNeg(a.n), low: money(a.low) ?? 0, median: money(a.median) ?? 0, high: money(a.high) ?? 0, observedMin: money(a.observedMin) ?? 0, observedMax: money(a.observedMax) ?? 0, newestDays: nonNeg(a.newestDays), medianAgeDays: nonNeg(a.medianAgeDays),
        mix: isObj(a.mix) ? Object.entries(a.mix).filter(([, v]) => typeof v === "number").slice(0, 3).map(([label, v]) => ({ label: label.slice(0, 60), count: nonNeg(v) })) : [],
      } : null,
      byLocation: list(s.byLocation, 10).map(parseRow), byExperience: list(s.byExperience, 4).map(parseRow),
    }
  }
  const b = isObj(data.benchmarks) ? data.benchmarks : {}
  out.benchmarks = { records: list(b.records, 6).map(parseBenchmark), skipped: list(b.skipped, 8).map((x) => ({ record: str(x.record, 200), reason: str(x.reason, 100) })), note: str(b.note) }
  const k = data.skills
  if (isObj(k)) {
    out.skills = {
      vacanciesConsidered: nonNeg(k.vacanciesConsidered), withSkills: nonNeg(k.withSkills), message: str(k.message), supplyNote: str(k.supplyNote),
      top: list(k.top, 12).map((r) => ({ skill: str(r.skill, 60), vacancies: nonNeg(r.vacancies), sharePercent: Math.min(100, nonNeg(r.sharePercent)), candidates: num(r.candidates) === null ? null : nonNeg(r.candidates) })).filter((r) => r.skill),
    }
  }
  const t = data.trends
  if (isObj(t)) {
    const c = isObj(t.competition) ? t.competition : {}
    const w = isObj(t.workplace) ? t.workplace : {}
    out.trends = {
      postingsByMonth: list(t.postingsByMonth, 12).map((m) => ({ month: str(m.month, 7), matching: nonNeg(m.matching), allVacancies: nonNeg(m.allVacancies) })).filter((m) => /^\d{4}-\d{2}$/.test(m.month)),
      last90Days: nonNeg(t.last90Days), previous90Days: nonNeg(t.previous90Days),
      competition: { vacancies: nonNeg(c.vacancies), medianApplications: num(c.medianApplications) === null ? null : nonNeg(c.medianApplications), totalApplications: num(c.totalApplications) === null ? null : nonNeg(c.totalApplications) },
      workplace: { remote: nonNeg(w.remote), hybrid: nonNeg(w.hybrid), onsite: nonNeg(w.onsite) },
      jobTypes: list(t.jobTypes, 5).map((j) => ({ type: str(j.type, 40), count: nonNeg(j.count) })).filter((j) => j.type), note: str(t.note), newestPostingDays: num(t.newestPostingDays) === null ? null : nonNeg(t.newestPostingDays),
    }
  }
  const cf = data.confidence
  if (isObj(cf)) out.confidence = { level: Math.max(0, Math.min(3, nonNeg(cf.level))), label: str(cf.label, 60), reasons: strList(cf.reasons, 6), note: str(cf.note) }
  const fr = isObj(data.freshness) ? data.freshness : {}
  out.freshness = { newestVacancyDays: num(fr.newestVacancyDays) === null ? null : nonNeg(fr.newestVacancyDays), stale: fr.stale === true }
  return out
}

// ---------------------------------------------------------------- chart data and display helpers
export interface BarDatum {
  name: string
  value: number
  low?: number
  high?: number
  n: number
}

/** Median bars for rows that have enough data; rows without a median are returned separately so the page can say so. */
export function salaryBars(rows: SalaryRow[]): { bars: BarDatum[]; insufficient: SalaryRow[] } {
  const bars: BarDatum[] = []
  const insufficient: SalaryRow[] = []
  for (const r of rows) {
    if (r.median === null) insufficient.push(r)
    else bars.push({ name: `${r.label} (n=${r.withSalary})`, value: r.median, low: r.low ?? undefined, high: r.high ?? undefined, n: r.withSalary })
  }
  return { bars, insufficient }
}

export const skillBars = (rows: SkillRow[]): BarDatum[] => rows.map((r) => ({ name: r.skill, value: r.sharePercent, n: r.vacancies }))

export function monthLabel(ym: string, isRtl: boolean): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym)
  if (!m) return ym
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1))
  return new Intl.DateTimeFormat(isRtl ? "ar-SA-u-nu-latn" : "en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }).format(d)
}

export const formatSar = (n: number | null): string => (n === null ? "—" : n.toLocaleString("en-US"))

export function ageLabel(days: number | null, isRtl: boolean): string {
  if (days === null) return isRtl ? "غير معروف" : "unknown"
  if (days === 0) return isRtl ? "اليوم" : "today"
  if (days < 60) return isRtl ? `قبل ${days} يوماً` : `${days} day${days === 1 ? "" : "s"} ago`
  const months = Math.round(days / 30)
  return isRtl ? `قبل ${months} ${months <= 10 ? "أشهر" : "شهراً"}` : `${months} months ago`
}

export const confidenceTone = (level: number): "none" | "low" | "mid" | "good" => (level <= 0 ? "none" : level === 1 ? "low" : level === 2 ? "mid" : "good")

export function statusMessage(status: InsightsStatus, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (status) {
    case "no_data": return t("لا توجد بيانات مطابقة لهذه المرشحات. لن نعرض أرقاماً مخمّنة.", "No data matches these filters. We will not show guessed figures.")
    case "unsupported_location": return t("لدينا بيانات للمملكة العربية السعودية فقط.", "We only have data for Saudi Arabia.")
    case "invalid_request": return t("تحقق من المدخلات: الدور مطلوب.", "Check your inputs: a role is required.")
    case "error": return t("رؤى التوظيف غير متاحة مؤقتاً. حاول لاحقاً.", "Hiring insights are temporarily unavailable. Please try again later.")
    default: return ""
  }
}

export function errorNotice(code: string | undefined, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (code) {
    case "auth_required": return t("يرجى تسجيل الدخول للمتابعة.", "Please sign in to continue.")
    case "forbidden": return t("رؤى التوظيف متاحة لحسابات الشركات فقط.", "Hiring insights are available to company accounts only.")
    case "rate_limited": return t("طلبات كثيرة. انتظر قليلاً ثم أعد المحاولة.", "Too many requests. Please wait a moment and try again.")
    case "ai_disabled": return t("ميزات الذكاء الاصطناعي متوقفة حالياً.", "AI features are currently turned off.")
    default: return t("تعذر عرض الرؤى. حاول مرة أخرى.", "We could not load the insights. Please try again.")
  }
}

export const DEFAULT_FILTERS: InsightsFilters = { role: "", location: "Saudi Arabia", industry: "", experience: "any" }
