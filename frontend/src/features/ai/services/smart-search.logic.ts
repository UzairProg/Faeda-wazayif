/**
 * features/ai/services/smart-search.logic.ts
 *
 * Pure helpers for Natural-Language Smart Search (no React, no network): the request text, validation of the
 * gateway's `data` payload, and user-facing messages. The server interprets the sentence into safe structured
 * filters and returns real database rows already shaped for FAEDA's existing job / talent cards.
 * The browser never builds a query: it sends the user's words and displays what comes back.
 */

export const SMART_SEARCH_FEATURE = "smart_search"
export const MAX_QUERY_CHARS = 300

export type SmartSearchTarget = "jobs" | "candidates"
export type SmartSearchStatus = "ok" | "no_results" | "needs_more_detail" | "not_allowed" | "error"
const STATUSES: SmartSearchStatus[] = ["ok", "no_results", "needs_more_detail", "not_allowed", "error"]

export interface FilterChip {
  key: string
  label: string
  value: string
}

export interface RelaxedTip {
  drop: string
  label: string
  count: number
}

export interface SmartSearchResult<T = Record<string, unknown>> {
  target: SmartSearchTarget
  status: SmartSearchStatus
  filters: FilterChip[]
  items: T[]
  total: number
  relaxed: RelaxedTip[]
}

const str = (v: unknown): string => (typeof v === "string" ? v : "")
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)

/** Trim, collapse whitespace, strip control characters and cap the length. Returns "" when nothing useful is left. */
export function cleanQuery(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_CHARS)
}

export const EXAMPLES: Record<SmartSearchTarget, { en: string[]; ar: string[] }> = {
  jobs: {
    en: ["Find remote Data Analyst jobs requiring 2 years of experience.", "Show entry-level Python jobs in Riyadh."],
    ar: ["أبحث عن وظائف محلل بيانات عن بعد بخبرة سنتين", "وظائف بايثون لمبتدئين في الرياض"],
  },
  candidates: {
    en: ["Python developers in Riyadh with 3 years of experience", "Entry-level data analysts who know SQL"],
    ar: ["مطورو بايثون في الرياض بخبرة 3 سنوات", "محللو بيانات مبتدئون يعرفون SQL"],
  },
}

function parseChip(raw: unknown): FilterChip | null {
  if (!isObj(raw) || !str(raw.key) || !str(raw.value)) return null
  return { key: str(raw.key), label: str(raw.label), value: str(raw.value) }
}

function parseTip(raw: unknown): RelaxedTip | null {
  if (!isObj(raw)) return null
  const count = num(raw.count)
  return str(raw.drop) && count !== null ? { drop: str(raw.drop), label: str(raw.label), count } : null
}

/**
 * Validate the gateway payload. Items must be objects with an id and a title (jobs) or a name (candidates);
 * anything else is dropped, so a malformed response can never render a half-empty card.
 */
export function parseSmartSearch<T = Record<string, unknown>>(data: unknown): SmartSearchResult<T> | null {
  if (!isObj(data) || data.type !== "smart_search") return null
  if (!STATUSES.includes(data.status as SmartSearchStatus)) return null
  const target: SmartSearchTarget = data.target === "candidates" ? "candidates" : "jobs"
  const items = (Array.isArray(data.items) ? data.items : [])
    .filter((i): i is Record<string, unknown> => isObj(i) && (typeof i.id === "string" || typeof i.id === "number"))
    .filter((i) => (target === "jobs" ? !!str(i.title) && isObj(i.company) : !!str(i.name)))
    .slice(0, 12)
  const ok = data.status === "ok"
  return {
    target,
    status: data.status as SmartSearchStatus,
    filters: (Array.isArray(data.filters) ? data.filters : []).map(parseChip).filter((c): c is FilterChip => c !== null).slice(0, 10),
    items: ok ? (items as T[]) : [],
    total: ok ? Math.max(num(data.total) ?? items.length, items.length) : 0,
    relaxed: (Array.isArray(data.relaxed) ? data.relaxed : []).map(parseTip).filter((t): t is RelaxedTip => t !== null).slice(0, 3),
  }
}

/** "12 results" with correct Arabic number grammar (نتيجة / نتيجتان / نتائج). */
export function resultCountText(n: number, isRtl: boolean): string {
  if (!isRtl) return `${n} result${n === 1 ? "" : "s"}`
  if (n === 1) return "نتيجة واحدة"
  if (n === 2) return "نتيجتان"
  return n <= 10 ? `${n} نتائج` : `${n} نتيجة`
}

export function chipTone(key: string): "role" | "skills" | "place" | "work" | "exp" {
  if (key === "skills") return "skills"
  if (key === "city") return "place"
  if (key === "arrangement" || key === "employment") return "work"
  if (key === "experience") return "exp"
  return "role"
}

export function emptyMessage(result: SmartSearchResult, isRtl: boolean): string {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  const noun = result.target === "jobs" ? t("وظائف", "jobs") : t("مرشحين", "candidates")
  switch (result.status) {
    case "no_results": {
      const base = t(`لم نجد ${noun} تطابق كل الشروط أعلاه.`, `No ${noun} match all of the filters above.`)
      const tips = result.relaxed.map((r) => t(`بدون شرط «${r.label}» يوجد ${r.count}`, `without “${r.label}”: ${r.count}`))
      return tips.length ? `${base} ${t("جرّب تخفيف أحد الشروط: ", "Try relaxing a filter: ")}${tips.join(t("؛ ", "; "))}.` : `${base} ${t("جرّب كلمات أخرى أو شروطاً أقل.", "Try different words or fewer filters.")}`
    }
    case "needs_more_detail":
      return t("اكتب تفاصيل أكثر: المسمى أو المجال، المدينة، الخبرة، نوع الدوام أو المهارات.", "Add more detail: a job title or field, a city, experience, employment type or skills.")
    case "not_allowed":
      return t("البحث عن مرشحين متاح لحسابات الشركات فقط.", "Searching for candidates is available to employer accounts only.")
    case "error":
      return t("البحث غير متاح مؤقتاً. حاول مرة أخرى.", "Search is temporarily unavailable. Please try again.")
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
      return t("البحث الذكي غير متاح لهذا الحساب.", "Smart search is not available for this account.")
    case "rate_limited":
      return t("تم بلوغ حد الاستخدام مؤقتاً. حاول بعد قليل.", "Usage limit reached for now. Please try again shortly.")
    case "ai_disabled":
      return t("المساعد الذكي معطّل حالياً من قبل الإدارة.", "The AI assistant is currently turned off by the administrator.")
    default:
      return t("تعذر إتمام البحث الآن. حاول مرة أخرى.", "Could not complete the search right now. Please try again.")
  }
}
