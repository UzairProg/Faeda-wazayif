/**
 * features/candidate/services/interview-prep.logic.ts
 *
 * Pure helpers for AI Interview Preparation (no React, no network): the JSON requests sent to the gateway, strict
 * validation of the responses (a fixed whitelist of fields, clamped numbers), and user-facing messages.
 * The server keeps no interview session: the plan and the results live in the browser's memory for the length of
 * the practice and are never written to storage. Practice scores are NOT hiring assessments.
 */

export const INTERVIEW_FEATURE = "interview_prep"
export const ANSWER_MAX_CHARS = 2000
export const MIN_COUNT = 3
export const MAX_COUNT = 8

export type InterviewMode = "technical" | "hr" | "mixed"
export type InterviewLevel = "junior" | "mid" | "senior"

export interface RoleOption {
  key: string
  label: string
  technicalQuestions: number
}

export interface RolesInfo {
  roles: RoleOption[]
  counts: number[]
  disclaimer: string
}

export interface InterviewQuestion {
  id: string
  number: number
  total: number
  type: "technical" | "hr"
  topic: string
  level: string
  text: string
  guidance: string
  language: "ar" | "en"
}

export interface InterviewSession {
  roleKey: string | null
  roleLabel: string
  title: string
  level: InterviewLevel
  mode: InterviewMode
  total: number
  plan: string[]
  generic: boolean
}

export interface StartResult {
  session: InterviewSession
  question: InterviewQuestion
  note: string
  disclaimer: string
}

export interface Criterion {
  key: string
  label: string
  weight: number
  score: number | null
  status: "good" | "partial" | "weak" | "not_scored"
  comment: string
}

export interface Evaluation {
  questionId: string
  score: number
  label: string
  criteria: Criterion[]
  strengths: { title: string; detail: string }[]
  improvements: { title: string; suggestion: string }[]
  covered: string[]
  missed: string[]
  flags: string[]
  hint: string
  words: number
  disclaimer: string
}

export interface AnswerResult {
  index: number
  skipped: boolean
  evaluation: Evaluation | null
  next: InterviewQuestion | null
  finished: boolean
}

export interface Summary {
  overall: number
  label: string
  answered: number
  total: number
  questions: { id: string; topic: string; type: string; score: number | null; skipped: boolean; label: string; text: string }[]
  strengths: { key: string; label: string; score: number }[]
  focus: { key: string; label: string; score: number; tip: string }[]
  reviewTopics: string[]
  nextSteps: string[]
  disclaimer: string
}

/** What the browser keeps per answered question, and sends back for the final summary. */
export interface QuestionResult {
  id: string
  score?: number
  criteria?: Record<string, number>
  missed?: string[]
  skipped?: boolean
}

const str = (v: unknown): string => (typeof v === "string" ? v : "")
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const strList = (v: unknown, max = 12): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : [])
const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n))

// ---------------------------------------------------------------- requests
export const buildRoles = (): string => JSON.stringify({ action: "roles" })

export function buildStart(o: {
  roleKey?: string | null
  title?: string
  mode: InterviewMode
  level?: InterviewLevel | ""
  count: number
  seed?: number
  exclude?: string[]
}): string {
  return JSON.stringify({
    action: "start",
    roleKey: o.roleKey || null,
    title: (o.title ?? "").trim().slice(0, 120),
    mode: o.mode,
    level: o.level || undefined,
    count: Math.max(MIN_COUNT, Math.min(MAX_COUNT, Math.trunc(o.count) || 5)),
    seed: Math.trunc(o.seed ?? Math.floor(Math.random() * 1_000_000)),
    exclude: (o.exclude ?? []).slice(0, 60),
  })
}

export function cleanAnswer(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, ANSWER_MAX_CHARS)
}

export function wordCount(text: string): number {
  return (text.trim().match(/[\p{L}\p{N}'’]+/gu) ?? []).length
}

export const buildAnswer = (plan: string[], index: number, answer: string, title: string): string =>
  JSON.stringify({ action: "answer", plan, index, answer: cleanAnswer(answer), title })

export const buildSkip = (plan: string[], index: number, title: string): string => JSON.stringify({ action: "answer", plan, index, skip: true, title })

export const buildSummary = (plan: string[], results: QuestionResult[], title: string): string => JSON.stringify({ action: "summary", plan, results, title })

/** Keep only what the summary needs from an evaluation. */
export function toResult(e: Evaluation): QuestionResult {
  const criteria: Record<string, number> = {}
  for (const c of e.criteria) if (c.score !== null) criteria[c.key] = c.score
  return { id: e.questionId, score: e.score, criteria, missed: e.missed.slice(0, 6) }
}

// ---------------------------------------------------------------- responses
function parseQuestion(raw: unknown): InterviewQuestion | null {
  if (!isObj(raw) || !str(raw.id) || !str(raw.text)) return null
  const number = num(raw.number)
  const total = num(raw.total)
  if (number === null || total === null) return null
  return {
    id: str(raw.id),
    number,
    total,
    type: raw.type === "hr" ? "hr" : "technical",
    topic: str(raw.topic),
    level: str(raw.level),
    text: str(raw.text),
    guidance: str(raw.guidance),
    language: raw.language === "ar" ? "ar" : "en",
  }
}

function parseCriterion(raw: unknown): Criterion | null {
  if (!isObj(raw) || !str(raw.key)) return null
  const status = ["good", "partial", "weak", "not_scored"].includes(str(raw.status)) ? (raw.status as Criterion["status"]) : null
  const weight = num(raw.weight)
  if (!status || weight === null) return null
  const score = num(raw.score)
  return { key: str(raw.key), label: str(raw.label), weight: clamp(weight), score: score === null ? null : clamp(Math.round(score)), status, comment: str(raw.comment) }
}

function parseEvaluation(raw: unknown): Evaluation | null {
  if (!isObj(raw) || !str(raw.questionId)) return null
  const score = num(raw.score)
  if (score === null) return null
  return {
    questionId: str(raw.questionId),
    score: clamp(Math.round(score)),
    label: str(raw.label),
    criteria: (Array.isArray(raw.criteria) ? raw.criteria : []).map(parseCriterion).filter((c): c is Criterion => c !== null).slice(0, 6),
    strengths: (Array.isArray(raw.strengths) ? raw.strengths : []).filter(isObj).map((s) => ({ title: str(s.title), detail: str(s.detail) })).filter((s) => s.title).slice(0, 4),
    improvements: (Array.isArray(raw.improvements) ? raw.improvements : []).filter(isObj).map((i) => ({ title: str(i.title), suggestion: str(i.suggestion) })).filter((i) => i.title && i.suggestion).slice(0, 6),
    covered: strList(raw.covered),
    missed: strList(raw.missed),
    flags: strList(raw.flags, 5),
    hint: str(raw.hint),
    words: num(raw.words) ?? 0,
    disclaimer: str(raw.disclaimer),
  }
}

function envelope(data: unknown, action: string): Record<string, unknown> | null {
  if (!isObj(data) || data.type !== "interview_prep" || data.action !== action || data.status !== "ok") return null
  return data
}

export function parseRoles(data: unknown): RolesInfo | null {
  const d = envelope(data, "roles")
  if (!d) return null
  const roles = (Array.isArray(d.roles) ? d.roles : [])
    .filter(isObj)
    .map((r) => ({ key: str(r.key), label: str(r.label), technicalQuestions: num(r.technicalQuestions) ?? 0 }))
    .filter((r) => r.key && r.label)
  if (roles.length === 0) return null
  const counts = (Array.isArray(d.counts) ? d.counts : []).map(num).filter((n): n is number => n !== null && n >= MIN_COUNT && n <= MAX_COUNT)
  return { roles, counts: counts.length ? counts : [3, 5, 8], disclaimer: str(d.disclaimer) }
}

export function parseStart(data: unknown): StartResult | null {
  const d = envelope(data, "start")
  if (!d || !isObj(d.session)) return null
  const s = d.session
  const question = parseQuestion(d.question)
  const plan = strList(s.plan, MAX_COUNT)
  if (!question || plan.length === 0) return null
  const mode: InterviewMode = s.mode === "technical" || s.mode === "hr" ? s.mode : "mixed"
  const level: InterviewLevel = s.level === "mid" || s.level === "senior" ? s.level : "junior"
  return {
    session: { roleKey: str(s.roleKey) || null, roleLabel: str(s.roleLabel), title: str(s.title), level, mode, total: plan.length, plan, generic: s.generic === true },
    question,
    note: str(d.note),
    disclaimer: str(d.disclaimer),
  }
}

export function parseAnswer(data: unknown): AnswerResult | null {
  const d = envelope(data, "answer")
  if (!d) return null
  const skipped = d.skipped === true
  const evaluation = skipped ? null : parseEvaluation(d.evaluation)
  if (!skipped && !evaluation) return null
  const next = d.next === null || d.next === undefined ? null : parseQuestion(d.next)
  if (d.next && !next) return null
  return { index: num(d.index) ?? 0, skipped, evaluation, next, finished: d.finished === true || next === null }
}

export function parseSummary(data: unknown): Summary | null {
  const d = envelope(data, "summary")
  if (!d || !isObj(d.summary)) return null
  const s = d.summary
  const overall = num(s.overall)
  if (overall === null) return null
  return {
    overall: clamp(Math.round(overall)),
    label: str(s.label),
    answered: num(s.answered) ?? 0,
    total: num(s.total) ?? 0,
    questions: (Array.isArray(s.questions) ? s.questions : [])
      .filter(isObj)
      .map((q) => ({ id: str(q.id), topic: str(q.topic), type: str(q.type), score: num(q.score) === null ? null : clamp(Math.round(num(q.score) as number)), skipped: q.skipped === true, label: str(q.label), text: str(q.text) }))
      .filter((q) => q.id)
      .slice(0, MAX_COUNT),
    strengths: (Array.isArray(s.strengths) ? s.strengths : []).filter(isObj).map((x) => ({ key: str(x.key), label: str(x.label), score: clamp(num(x.score) ?? 0) })).slice(0, 3),
    focus: (Array.isArray(s.focus) ? s.focus : []).filter(isObj).map((x) => ({ key: str(x.key), label: str(x.label), score: clamp(num(x.score) ?? 0), tip: str(x.tip) })).slice(0, 3),
    reviewTopics: strList(s.reviewTopics, 6),
    nextSteps: strList(s.nextSteps, 5),
    disclaimer: str(s.disclaimer),
  }
}

export function scoreBand(score: number): "strong" | "good" | "fair" | "low" {
  if (score >= 80) return "strong"
  if (score >= 65) return "good"
  if (score >= 45) return "fair"
  return "low"
}

export const DISCLAIMER = {
  en: "Practice only. Practice scores are not a real hiring assessment and do not predict any employer's decision.",
  ar: "تدريب فقط. درجات التدريب ليست تقييماً توظيفياً حقيقياً ولا تتنبأ بقرار أي جهة توظيف.",
}

export function errorNotice(code: string | undefined, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (code) {
    case "auth_required":
      return t("انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.", "Your session has ended. Please sign in again.")
    case "forbidden":
      return t("التدريب على المقابلات متاح لحسابات المرشحين فقط.", "Interview practice is available to candidate accounts only.")
    case "rate_limited":
      return t("تم بلوغ حد الاستخدام مؤقتاً. حاول بعد قليل.", "Usage limit reached for now. Please try again shortly.")
    case "ai_disabled":
      return t("المساعد الذكي معطّل حالياً من قبل الإدارة.", "The AI assistant is currently turned off by the administrator.")
    case "invalid_request":
      return t("تعذر معالجة الطلب. تحقق من البيانات وحاول مرة أخرى.", "We could not process that request. Please check your input and try again.")
    default:
      return t("تعذر إتمام الطلب الآن. حاول مرة أخرى.", "Could not complete the request right now. Please try again.")
  }
}
