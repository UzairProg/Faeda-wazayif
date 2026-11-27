/**
 * features/candidate/services/market-value.logic.ts
 *
 * Pure helpers for the AI Market Value Calculator (salary estimator): requests for the gateway, form validation,
 * strict validation of the response (fixed whitelist, clamped numbers), money and freshness formatting, and messages.
 * An estimate is a market indicator built from stored records, never an offer or a promise: the page always shows
 * the sources, their freshness, the confidence and the limitations. When data is insufficient there is no figure.
 */

export const MARKET_VALUE_FEATURE = "market_value"
export const MAX_YEARS = 50
export const MAX_SKILLS = 30

export type EstimateStatus = "ok" | "insufficient_data" | "unsupported_location" | "invalid_request" | "error"

export interface SalaryEstimate {
  low: number
  median: number
  high: number
  observedMin: number
  observedMax: number
  sampleSize: number
}

export interface Confidence {
  level: number
  label: string
  reasons: string[]
  note: string
}

export interface Factor {
  key: string
  label: string
  detail: string
  effect: string
  skills: { skill: string; listing: number; observedDifferencePercent: number | null }[]
}

export interface SourceInfo {
  id: string
  name: string
  type: string
  approved: boolean
  records: number
  newestDays: number | null
  oldestDays: number | null
  note: string
  provider: string
  url: string
  license: string
  published: string
}

export interface MarketEstimate {
  status: EstimateStatus
  currency: string
  period: string
  periodNote: string
  estimate: SalaryEstimate | null
  basis: string
  headlineSource: string
  confidence: Confidence | null
  factors: Factor[]
  freshness: { newestDays: number | null; oldestDays: number | null; stale: boolean } | null
  crossCheck: { source: string; role: string; low: number; high: number; overlaps: boolean; note: string } | null
  sampleVacancies: { title: string; town: string; min: number; max: number; ageDays: number }[]
  sources: SourceInfo[]
  skipped: { record: string; reason: string }[]
  howCalculated: string[]
  limitations: string[]
  disclaimer: string
  message: string
  suggestions: string[]
  found: { vacancies: number; benchmarks: number } | null
  input: { title: string; location: string; years: number; industry: string; skills: string[] }
}

export interface MarketOptions {
  profile: { skills: string[]; years: number | null; location: string; industry: string }
  cities: { key: string; label: string }[]
  sources: SourceInfo[]
  limitations: string[]
  disclaimer: string
}

const str = (v: unknown): string => (typeof v === "string" ? v : "")
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const strList = (v: unknown, max = 20): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : [])
const money = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0))

// ---------------------------------------------------------------- form + requests
export interface FormInput {
  title: string
  location: string
  years: string
  industry: string
  skills: string[]
}

export type FormProblem = "title" | "years"

export function validateForm(f: FormInput): FormProblem | null {
  if (f.title.replace(/<[^>]*>/g, " ").trim().length < 2) return "title"
  const y = Number(f.years)
  if (f.years.trim() === "" || !Number.isFinite(y) || y < 0 || y > MAX_YEARS) return "years"
  return null
}

const clean = (s: string, max: number) => s.replace(/<[^>]*>/g, " ").replace(/[<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)

export const buildOptions = (): string => JSON.stringify({ action: "options" })

export function buildEstimate(f: FormInput): string {
  const problem = validateForm(f)
  if (problem) throw new Error(`invalid ${problem}`)
  return JSON.stringify({
    action: "estimate",
    title: clean(f.title, 100),
    location: clean(f.location, 60),
    years: Number(f.years),
    industry: clean(f.industry, 60),
    skills: f.skills.map((s) => clean(s, 40)).filter((s, i, all) => s && all.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === i).slice(0, MAX_SKILLS),
  })
}

export function addSkill(list: string[], skill: string): string[] {
  const s = clean(skill, 40)
  return s && !list.some((x) => x.toLowerCase() === s.toLowerCase()) && list.length < MAX_SKILLS ? [...list, s] : list
}
export const removeSkill = (list: string[], skill: string): string[] => list.filter((s) => s.toLowerCase() !== skill.toLowerCase())

// ---------------------------------------------------------------- formatting
/** Amount with its currency (SAR for Saudi Arabia) in the page language. */
export function formatMoney(amount: number, currency: string, isRtl: boolean): string {
  const code = /^[A-Z]{3}$/.test(currency) ? currency : "SAR"
  try {
    return new Intl.NumberFormat(isRtl ? "ar-SA-u-nu-latn" : "en-US", { style: "currency", currency: code, maximumFractionDigits: 0 }).format(amount)
  } catch {
    return `${Math.round(amount).toLocaleString("en-US")} ${code}`
  }
}

export function ageText(days: number | null, isRtl: boolean): string {
  if (days === null) return isRtl ? "تاريخ غير معروف" : "date unknown"
  if (days < 1) return isRtl ? "اليوم" : "today"
  if (days < 60) return isRtl ? `قبل ${days} يوماً` : `${days} day${days === 1 ? "" : "s"} ago`
  const months = Math.round(days / 30)
  if (months < 24) return isRtl ? `قبل ${months} أشهر` : `${months} months ago`
  const years = (days / 365).toFixed(1)
  return isRtl ? `قبل ${years} سنة` : `${years} years ago`
}

/** Where the median sits inside the low-high bar, 0..100 (for the visual range). */
export function medianPosition(e: SalaryEstimate): number {
  const span = e.high - e.low
  return span <= 0 ? 50 : Math.max(0, Math.min(100, Math.round(((e.median - e.low) / span) * 100)))
}

export function confidenceTone(level: number): "low" | "mid" | "good" {
  return level <= 1 ? "low" : level === 2 ? "mid" : "good"
}

// ---------------------------------------------------------------- responses
function parseSource(raw: unknown): SourceInfo | null {
  if (!isObj(raw) || !str(raw.id) || !str(raw.name)) return null
  return {
    id: str(raw.id),
    name: str(raw.name),
    type: str(raw.type),
    approved: raw.approved === true,
    records: Math.max(0, Math.round(num(raw.records) ?? 0)),
    newestDays: num(raw.newestDays),
    oldestDays: num(raw.oldestDays),
    note: str(raw.note),
    provider: str(raw.provider),
    url: /^https?:\/\//i.test(str(raw.url)) ? str(raw.url) : "",
    license: str(raw.license),
    published: str(raw.published),
  }
}

function parseFactor(raw: unknown): Factor | null {
  if (!isObj(raw) || !str(raw.key) || !str(raw.label)) return null
  return {
    key: str(raw.key),
    label: str(raw.label),
    detail: str(raw.detail),
    effect: str(raw.effect),
    skills: (Array.isArray(raw.skills) ? raw.skills : [])
      .filter(isObj)
      .map((s) => ({ skill: str(s.skill), listing: Math.max(0, Math.round(num(s.listing) ?? 0)), observedDifferencePercent: num(s.observedDifferencePercent) }))
      .filter((s) => s.skill)
      .slice(0, 10),
  }
}

export function parseEstimate(data: unknown): MarketEstimate | null {
  if (!isObj(data) || data.type !== "market_value" || data.action !== "estimate") return null
  const status = ["ok", "insufficient_data", "unsupported_location", "invalid_request", "error"].includes(str(data.status)) ? (data.status as EstimateStatus) : null
  if (!status) return null
  const e = isObj(data.estimate) ? data.estimate : null
  const c = isObj(data.confidence) ? data.confidence : null
  let estimate: SalaryEstimate | null = null
  if (status === "ok") {
    if (!e) return null
    const low = money(e.low)
    const high = Math.max(low, money(e.high))
    estimate = { low, median: Math.min(high, Math.max(low, money(e.median))), high, observedMin: money(e.observedMin), observedMax: money(e.observedMax), sampleSize: Math.max(0, Math.round(num(e.sampleSize) ?? 0)) }
    if (!c) return null
  }
  const f = isObj(data.freshness) ? data.freshness : null
  const x = isObj(data.crossCheck) ? data.crossCheck : null
  const inp = isObj(data.input) ? data.input : {}
  const found = isObj(data.found) ? data.found : null
  return {
    status,
    currency: /^[A-Z]{3}$/.test(str(data.currency)) ? str(data.currency) : "SAR",
    period: str(data.period) || "monthly",
    periodNote: str(data.periodNote),
    estimate,
    basis: str(data.basis),
    headlineSource: str(data.headlineSource),
    confidence: status === "ok" && c ? { level: Math.max(0, Math.min(3, Math.round(num(c.level) ?? 0))), label: str(c.label), reasons: strList(c.reasons, 8), note: str(c.note) } : null,
    factors: (Array.isArray(data.factors) ? data.factors : []).map(parseFactor).filter((p): p is Factor => p !== null).slice(0, 10),
    freshness: f ? { newestDays: num(f.newestDays), oldestDays: num(f.oldestDays), stale: f.stale === true } : null,
    crossCheck: x ? { source: str(x.source), role: str(x.role), low: money(x.low), high: money(x.high), overlaps: x.overlaps === true, note: str(x.note) } : null,
    sampleVacancies: (Array.isArray(data.sampleVacancies) ? data.sampleVacancies : [])
      .filter(isObj)
      .map((v) => ({ title: str(v.title), town: str(v.town), min: money(v.min), max: money(v.max), ageDays: Math.max(0, Math.round(num(v.ageDays) ?? 0)) }))
      .filter((v) => v.title)
      .slice(0, 5),
    sources: (Array.isArray(data.sources) ? data.sources : []).map(parseSource).filter((s): s is SourceInfo => s !== null).slice(0, 12),
    skipped: (Array.isArray(data.skippedRecords) ? data.skippedRecords : []).filter(isObj).map((s) => ({ record: str(s.record), reason: str(s.reason) })).filter((s) => s.record).slice(0, 8),
    howCalculated: strList(data.howCalculated, 6),
    limitations: strList(data.limitations, 8),
    disclaimer: str(data.disclaimer),
    message: str(data.message),
    suggestions: strList(data.suggestions, 6),
    found: found ? { vacancies: Math.max(0, Math.round(num(found.vacancies) ?? 0)), benchmarks: Math.max(0, Math.round(num(found.benchmarks) ?? 0)) } : null,
    input: { title: str(inp.title), location: str(inp.location), years: num(inp.years) ?? 0, industry: str(inp.industry), skills: strList(inp.skills, MAX_SKILLS) },
  }
}

export function parseOptions(data: unknown): MarketOptions | null {
  if (!isObj(data) || data.type !== "market_value" || data.action !== "options" || data.status !== "ok") return null
  const p = isObj(data.profile) ? data.profile : {}
  return {
    profile: { skills: strList(p.skills, MAX_SKILLS), years: num(p.years), location: str(p.location), industry: str(p.industry) },
    cities: (Array.isArray(data.cities) ? data.cities : []).filter(isObj).map((c) => ({ key: str(c.key), label: str(c.label) })).filter((c) => c.key && c.label).slice(0, 20),
    sources: (Array.isArray(data.sources) ? data.sources : []).map(parseSource).filter((s): s is SourceInfo => s !== null).slice(0, 12),
    limitations: strList(data.limitations, 8),
    disclaimer: str(data.disclaimer),
  }
}

export const DISCLAIMER = {
  en: "An estimated range from the sources below. It is not a guaranteed or promised salary, and no employer is bound by it.",
  ar: "نطاق تقديري من المصادر أدناه. وليس راتباً مضموناً أو موعوداً به ولا تلتزم به أي جهة توظيف.",
}

export function formProblemMessage(p: FormProblem, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  return p === "title" ? t("اكتب المسمى الوظيفي.", "Please enter a job title.") : t(`أدخل سنوات خبرة بين 0 و${MAX_YEARS}.`, `Enter years of experience between 0 and ${MAX_YEARS}.`)
}

export function errorNotice(code: string | undefined, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (code) {
    case "auth_required":
      return t("انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.", "Your session has ended. Please sign in again.")
    case "forbidden":
      return t("مقدّر الراتب متاح لحسابات المرشحين فقط.", "The salary estimator is available to candidate accounts only.")
    case "rate_limited":
      return t("تم بلوغ حد الاستخدام مؤقتاً. حاول بعد قليل.", "Usage limit reached for now. Please try again shortly.")
    case "ai_disabled":
      return t("المساعد الذكي معطّل حالياً من قبل الإدارة.", "The AI assistant is currently turned off by the administrator.")
    default:
      return t("تعذر إتمام التقدير الآن. حاول مرة أخرى.", "Could not complete the estimate right now. Please try again.")
  }
}
