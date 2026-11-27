/**
 * features/candidate/services/resume-analyzer.logic.ts
 *
 * Pure helpers for the AI Resume Analyzer (no React, no network): client-side file checks that mirror the server's
 * rules (the server is the real gate), validation of the analysis payload (a fixed whitelist of fields), score bands
 * and user-facing messages. The resume itself is never stored by the browser; only the derived analysis is shown.
 */

export const MAX_RESUME_BYTES = 5 * 1024 * 1024
export const ACCEPT = ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
export const MAX_TARGET_TITLE = 120
export const MAX_TARGET_DESCRIPTION = 4000

export type FileProblem = "file_missing" | "file_empty" | "file_too_large" | "unsupported_type"

const EXT = /\.(pdf|docx)$/i

/** Quick checks before uploading. The server repeats them (and also verifies the real file contents). */
export function checkFile(file: { name: string; size: number } | null | undefined): FileProblem | null {
  if (!file || !file.name) return "file_missing"
  if (file.size === 0) return "file_empty"
  if (file.size > MAX_RESUME_BYTES) return "file_too_large"
  if (!EXT.test(file.name.trim())) return "unsupported_type"
  return null
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export type Severity = "high" | "medium" | "low"
export type CheckStatus = "pass" | "partial" | "fail"

export interface ResumeCheck {
  id: string
  label: string
  max: number
  earned: number
  status: CheckStatus
  evidence: string
}

export interface ResumeCategory {
  key: string
  label: string
  score: number
  weight: number
  points: number
  checks: ResumeCheck[]
}

export interface ResumeStrength {
  category: string
  title: string
  detail: string
}

export interface ResumeImprovement {
  category: string
  severity: Severity
  title: string
  detail: string
  suggestion: string
  example: string
}

export interface ResumeMissing {
  category: string
  title: string
  detail: string
}

export interface ResumeExtracted {
  language: string
  pages: number
  words: number
  sections: string[]
  skills: string[]
  estimatedYears: number | null
  datedRoles: number
  education: string
  hasEmail: boolean
  hasPhone: boolean
  truncated: boolean
}

export interface ResumeTarget {
  title: string
  source: string
  requiredSkills: string[]
  checks: { id: string; label: string; status: CheckStatus; evidence: string }[]
}

export interface ResumeAnalysis {
  score: number
  label: string
  categories: ResumeCategory[]
  strengths: ResumeStrength[]
  improvements: ResumeImprovement[]
  missing: ResumeMissing[]
  extracted: ResumeExtracted
  target: ResumeTarget | null
  method: string
  notice: string
}

const str = (v: unknown): string => (typeof v === "string" ? v : "")
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const list = (v: unknown, max = 40): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : [])
const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n))
const STATUS: CheckStatus[] = ["pass", "partial", "fail"]
const SEVERITIES: Severity[] = ["high", "medium", "low"]

function parseCheck(raw: unknown): ResumeCheck | null {
  if (!isObj(raw)) return null
  const max = num(raw.max)
  const earned = num(raw.earned)
  if (!str(raw.id) || max === null || earned === null || !STATUS.includes(raw.status as CheckStatus)) return null
  return { id: str(raw.id), label: str(raw.label), max, earned: clamp(earned, 0, max), status: raw.status as CheckStatus, evidence: str(raw.evidence) }
}

function parseCategory(raw: unknown): ResumeCategory | null {
  if (!isObj(raw) || !str(raw.key)) return null
  const score = num(raw.score)
  const weight = num(raw.weight)
  const points = num(raw.points)
  if (score === null || weight === null || points === null) return null
  return {
    key: str(raw.key),
    label: str(raw.label),
    score: clamp(Math.round(score)),
    weight: clamp(weight),
    points: clamp(points),
    checks: (Array.isArray(raw.checks) ? raw.checks : []).map(parseCheck).filter((c): c is ResumeCheck => c !== null).slice(0, 20),
  }
}

/** Validate the server's analysis. Returns null for anything that is not a well-formed analysis. */
export function parseAnalysis(data: unknown): ResumeAnalysis | null {
  if (!isObj(data)) return null
  const score = num(data.score)
  if (score === null || !isObj(data.extracted)) return null
  const categories = (Array.isArray(data.categories) ? data.categories : []).map(parseCategory).filter((c): c is ResumeCategory => c !== null)
  if (categories.length === 0) return null
  const x = data.extracted
  const t = isObj(data.target) ? data.target : null
  return {
    score: clamp(Math.round(score)),
    label: str(data.label),
    categories,
    strengths: (Array.isArray(data.strengths) ? data.strengths : [])
      .filter(isObj)
      .map((s) => ({ category: str(s.category), title: str(s.title), detail: str(s.detail) }))
      .filter((s) => s.title)
      .slice(0, 8),
    improvements: (Array.isArray(data.improvements) ? data.improvements : [])
      .filter(isObj)
      .map((i) => ({
        category: str(i.category),
        severity: SEVERITIES.includes(i.severity as Severity) ? (i.severity as Severity) : "low",
        title: str(i.title),
        detail: str(i.detail),
        suggestion: str(i.suggestion),
        example: str(i.example),
      }))
      .filter((i) => i.title && i.suggestion)
      .slice(0, 12),
    missing: (Array.isArray(data.missing) ? data.missing : [])
      .filter(isObj)
      .map((m) => ({ category: str(m.category), title: str(m.title), detail: str(m.detail) }))
      .filter((m) => m.title)
      .slice(0, 12),
    extracted: {
      language: str(x.language),
      pages: num(x.pages) ?? 0,
      words: num(x.words) ?? 0,
      sections: list(x.sections, 10),
      skills: list(x.skills, 30),
      estimatedYears: num(x.estimatedYears),
      datedRoles: num(x.datedRoles) ?? 0,
      education: str(x.education),
      hasEmail: x.hasEmail === true,
      hasPhone: x.hasPhone === true,
      truncated: x.truncated === true,
    },
    target: t
      ? {
          title: str(t.title),
          source: str(t.source),
          requiredSkills: list(t.requiredSkills, 15),
          checks: (Array.isArray(t.checks) ? t.checks : [])
            .filter(isObj)
            .filter((c) => STATUS.includes(c.status as CheckStatus))
            .map((c) => ({ id: str(c.id), label: str(c.label), status: c.status as CheckStatus, evidence: str(c.evidence) })),
        }
      : null,
    method: str(data.method),
    notice: str(data.notice),
  }
}

export function scoreBand(score: number): "excellent" | "good" | "fair" | "low" {
  if (score >= 85) return "excellent"
  if (score >= 70) return "good"
  if (score >= 50) return "fair"
  return "low"
}

export function sectionLabel(key: string, isRtl: boolean): string {
  const map: Record<string, [string, string]> = {
    summary: ["Summary", "الملخص"],
    experience: ["Experience", "الخبرة"],
    education: ["Education", "التعليم"],
    skills: ["Skills", "المهارات"],
    projects: ["Projects", "المشاريع"],
    certifications: ["Certifications", "الشهادات"],
    languages: ["Languages", "اللغات"],
  }
  const m = map[key]
  return m ? (isRtl ? m[1] : m[0]) : key
}

/** Plain-text version of the suggestions, for the candidate to copy and review elsewhere. */
export function suggestionsText(a: ResumeAnalysis, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  const lines = [`${t("تقييم السيرة الذاتية", "Resume assessment")}: ${a.score}/100 (${a.label})`, ""]
  if (a.improvements.length) {
    lines.push(t("اقتراحات التحسين:", "Suggested improvements:"))
    a.improvements.forEach((i, n) => {
      lines.push(`${n + 1}. ${i.title}: ${i.suggestion}`)
      if (i.example) lines.push(`   ${t("مثال", "Example")}: ${i.example}`)
    })
  }
  if (a.missing.length) {
    lines.push("", t("معلومات ناقصة أو غير واضحة:", "Missing or unclear information:"))
    a.missing.forEach((m) => lines.push(`- ${m.title}`))
  }
  lines.push("", a.notice)
  return lines.join("\n")
}

export function errorNotice(code: string | undefined, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (code) {
    case "file_missing":
      return t("يرجى اختيار ملف السيرة الذاتية أولاً.", "Please choose your resume file first.")
    case "file_empty":
      return t("الملف فارغ. اختر ملفاً آخر.", "The file is empty. Please choose another file.")
    case "file_too_large":
      return t("حجم الملف كبير. الحد الأقصى 5 ميجابايت.", "The file is too large. The maximum size is 5 MB.")
    case "unsupported_type":
      return t("نوع الملف غير مدعوم. ارفع ملف PDF أو DOCX.", "Unsupported file type. Please upload a PDF or DOCX file.")
    case "type_mismatch":
      return t("محتوى الملف لا يطابق نوعه. احفظ السيرة بصيغة PDF أو DOCX حقيقية.", "The file's contents do not match its type. Save the resume as a real PDF or DOCX.")
    case "encrypted":
      return t("الملف محمي بكلمة مرور. ارفع نسخة غير محمية.", "The file is password-protected. Please upload an unprotected copy.")
    case "no_text":
      return t("لم نتمكن من العثور على نص في الملف. إن كان صورة ممسوحة فارفع PDF نصياً أو DOCX.", "We could not find any text in the file. If it is a scanned image, upload a text-based PDF or a DOCX.")
    case "unreadable":
      return t("تعذرت قراءة الملف. قد يكون تالفاً. جرّب حفظه من جديد.", "We could not read the file. It may be damaged. Try saving it again.")
    case "parser_unavailable":
      return t("قراءة السير الذاتية غير متاحة مؤقتاً على الخادم. حاول لاحقاً.", "Reading resumes is temporarily unavailable on the server. Please try again later.")
    case "invalid_request":
      return t("الوظيفة المختارة غير متاحة.", "The selected job is not available.")
    case "auth_required":
      return t("انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.", "Your session has ended. Please sign in again.")
    case "forbidden":
      return t("هذه الميزة متاحة لحسابات المرشحين فقط.", "This feature is available to candidate accounts only.")
    case "rate_limited":
      return t("تم بلوغ حد الاستخدام مؤقتاً. حاول بعد قليل.", "Usage limit reached for now. Please try again shortly.")
    case "ai_disabled":
      return t("المساعد الذكي معطّل حالياً من قبل الإدارة.", "The AI assistant is currently turned off by the administrator.")
    default:
      return t("تعذر تحليل السيرة الآن. حاول مرة أخرى.", "Could not analyse the resume right now. Please try again.")
  }
}
