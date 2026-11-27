/**
 * features/company/services/job-description-ai.logic.ts
 *
 * Pure helpers for the AI Job Description Generator in the company job form.
 * No React / Axios / path aliases, so they are unit-tested with `node --test`.
 *
 * The AI only drafts TEXT. Nothing here saves or publishes a job: the employer edits the
 * draft and saves it through the existing job form (POST /api/v1/company/jobs).
 */

export const JD_FEATURE = "job_description_generator"
export type JdLang = "ar" | "en"

export interface JdInputs {
  title: string
  location?: string
  experience?: string
  skills?: string | string[]
  employmentType?: string
  workplace?: string
  education?: string
  specialization?: string
  salaryMin?: number | null
  salaryMax?: number | null
  notes?: string
}

const NOT_SPECIFIED = "not specified"
const MAX_FIELD = 300
const MAX_NOTES = 600
/** Keep improve requests under the backend's message limit (AI_MAX_MESSAGE_CHARS, 8000). */
export const MAX_DRAFT_CHARS = 6500

function clean(value: unknown, cap = MAX_FIELD): string {
  const text = String(value ?? "")
    // oxlint-disable-next-line no-control-regex -- intentionally strips control characters
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
  return text.length > cap ? text.slice(0, cap) : text
}

export function skillsList(skills: JdInputs["skills"]): string[] {
  const raw = Array.isArray(skills) ? skills : String(skills ?? "").split(/[,،\n]/)
  const seen = new Set<string>()
  const out: string[] = []
  for (const s of raw) {
    const v = clean(s, 60)
    if (v && !seen.has(v.toLowerCase())) {
      seen.add(v.toLowerCase())
      out.push(v)
    }
  }
  return out.slice(0, 30)
}

export function salaryText(min?: number | null, max?: number | null): string {
  const lo = typeof min === "number" && min > 0 ? min : null
  const hi = typeof max === "number" && max > 0 ? max : null
  if (lo && hi) return `${Math.min(lo, hi)} - ${Math.max(lo, hi)} SAR per month`
  if (lo) return `from ${lo} SAR per month`
  if (hi) return `up to ${hi} SAR per month`
  return NOT_SPECIFIED
}

export interface JdValidation {
  ok: boolean
  /** Blocking problems (generation is not allowed). */
  errors: ("title_missing" | "title_too_long" | "salary_range_invalid")[]
  /** Fields that would make a better description (generation still allowed). */
  missing: ("location" | "experience" | "skills" | "employmentType")[]
}

export function validateJdInputs(inputs: JdInputs): JdValidation {
  const errors: JdValidation["errors"] = []
  const title = clean(inputs.title)
  if (!title) errors.push("title_missing")
  else if (title.length > 80) errors.push("title_too_long") // jobs.title column is 80 chars
  const lo = inputs.salaryMin ?? null
  const hi = inputs.salaryMax ?? null
  if (lo !== null && hi !== null && lo > 0 && hi > 0 && lo > hi) errors.push("salary_range_invalid")
  const missing: JdValidation["missing"] = []
  if (!clean(inputs.location)) missing.push("location")
  if (!clean(inputs.experience)) missing.push("experience")
  if (skillsList(inputs.skills).length === 0) missing.push("skills")
  if (!clean(inputs.employmentType)) missing.push("employmentType")
  return { ok: errors.length === 0, errors, missing }
}

function detailsBlock(inputs: JdInputs): string {
  const skills = skillsList(inputs.skills)
  const v = (x: unknown) => clean(x) || NOT_SPECIFIED
  return [
    "JOB DETAILS (provided by the employer):",
    `- Job title: ${v(inputs.title)}`,
    `- Location: ${v(inputs.location)}`,
    `- Experience required: ${v(inputs.experience)}`,
    `- Required skills: ${skills.length ? skills.join(", ") : NOT_SPECIFIED}`,
    `- Employment type: ${v(inputs.employmentType)}`,
    `- Workplace style: ${v(inputs.workplace)}`,
    `- Education: ${v(inputs.education)}`,
    `- Field: ${v(inputs.specialization)}`,
    `- Salary: ${salaryText(inputs.salaryMin, inputs.salaryMax)}`,
    `- Extra notes from the employer: ${clean(inputs.notes, MAX_NOTES) || "none"}`,
  ].join("\n")
}

const LANG_NAME: Record<JdLang, string> = { ar: "Arabic", en: "English" }

/** Message for a fresh draft. `attempt` > 1 asks for a different wording (Regenerate). */
export function buildGenerateMessage(inputs: JdInputs, lang: JdLang, attempt = 1): string {
  const parts = ["TASK: generate", `OUTPUT LANGUAGE: ${LANG_NAME[lang]}`, detailsBlock(inputs)]
  if (attempt > 1) {
    parts.push(`VARIATION: this is draft number ${attempt}. Use noticeably different wording and bullet points from a typical draft, with the same facts.`)
  }
  return parts.join("\n\n")
}

export const IMPROVE_PRESETS = [
  { id: "professional", en: "More professional", ar: "أكثر احترافية", instruction: "Make the tone more polished and professional." },
  { id: "concise", en: "More concise", ar: "أكثر اختصاراً", instruction: "Make it shorter and easier to scan, keeping every section and fact." },
  { id: "detailed", en: "More detailed responsibilities", ar: "مسؤوليات أكثر تفصيلاً", instruction: "Make the responsibilities more specific and concrete for this role." },
  { id: "inclusive", en: "More inclusive", ar: "أكثر شمولاً", instruction: "Use inclusive, bias-free language and remove any unnecessary requirements." },
  { id: "translate", en: "Translate (Arabic/English)", ar: "ترجمة (عربي/إنجليزي)", instruction: "Translate the whole description into the OUTPUT LANGUAGE, keeping the structure." },
] as const

export function buildImproveMessage(
  inputs: JdInputs,
  currentDescription: string,
  instruction: string,
  lang: JdLang
): string {
  const draft = String(currentDescription ?? "").trim().slice(0, MAX_DRAFT_CHARS)
  return [
    "TASK: improve",
    `OUTPUT LANGUAGE: ${LANG_NAME[lang]}`,
    `INSTRUCTION: ${clean(instruction, MAX_NOTES) || "Improve clarity and structure."}`,
    detailsBlock(inputs),
    "CURRENT DESCRIPTION (written or edited by the employer):\n<<<\n" + draft + "\n>>>",
  ].join("\n\n")
}

/** Light clean-up of model output for the plain-text description field. */
export function tidyGeneratedText(text: string): string {
  let t = String(text ?? "").replace(/\r\n/g, "\n").trim()
  // Drop a leading chatty line such as "Here is the job description:".
  t = t.replace(/^(here('| i)s|sure[,!]|certainly[,!]|إليك|بالتأكيد)[^\n]*\n+/i, "")
  t = t
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, "")) // markdown hard-break spaces
    // A detail the employer left empty must not appear as "Salary: not specified".
    .filter((line) => !/(^|[\s:：-])(not specified|غير محدد)\.?$/i.test(line.trim()))
    .join("\n")
  return t.replace(/\n{3,}/g, "\n\n").trim()
}

// ---------------------------------------------------------------- Improve with AI (compare flow)
export const IMPROVER_FEATURE = "job_post_improver"
export const ANALYSIS_MARK = "=== ANALYSIS ==="
export const IMPROVED_MARK = "=== IMPROVED DESCRIPTION ==="

/**
 * Only facts the employer actually asserts are given to the improver: title, required skills and
 * a salary range they typed. Other form fields hold DEFAULTS (education, workplace, ...) that
 * must not leak into the description as if the employer had written them.
 */
export function improverFacts(inputs: JdInputs): JdInputs {
  return {
    title: inputs.title,
    skills: inputs.skills,
    salaryMin: inputs.salaryMin ?? null,
    salaryMax: inputs.salaryMax ?? null,
  }
}

/** Language of a piece of text, by script. Falls back when there are no letters. */
export function detectTextLang(text: string, fallback: JdLang = "en"): JdLang {
  const arabic = (text.match(/[؀-ۿ]/g) ?? []).length
  const latin = (text.match(/[A-Za-z]/g) ?? []).length
  if (arabic === 0 && latin === 0) return fallback
  return arabic > latin ? "ar" : "en"
}

/**
 * Request for the review + rewrite of an EXISTING description. Nothing is overwritten by it.
 * The improved text stays in the language the employer wrote; the analysis bullets use `uiLang`.
 */
export function buildReviewMessage(inputs: JdInputs, currentDescription: string, uiLang: JdLang): string {
  const draft = String(currentDescription ?? "").trim().slice(0, MAX_DRAFT_CHARS)
  const descLang = detectTextLang(draft, uiLang)
  const facts = detailsBlock(improverFacts(inputs))
    .split("\n")
    .filter((l) => !/^- (Location|Experience required|Employment type|Workplace style|Education|Field|Extra notes)/.test(l))
    .join("\n")
    .replace("JOB DETAILS (provided by the employer):", "KNOWN JOB FACTS (entered by the employer in the job form):")
  return [
    `OUTPUT LANGUAGE (for the analysis bullets): ${LANG_NAME[uiLang]}`,
    `DESCRIPTION LANGUAGE (for the improved description): ${LANG_NAME[descLang]}`,
    facts,
    "CURRENT DESCRIPTION (the employer's own text):\n<<<\n" + draft + "\n>>>",
  ].join("\n\n")
}

export interface ReviewResult {
  unclear: string[]
  missing: string[]
  formatting: string[]
  improved: string
  /** True when the model followed the expected format. */
  structured: boolean
}

function bullets(block: string): string[] {
  return block
    .split("\n")
    .map((l) => l.replace(/^\s*[-•*]\s*/, "").trim())
    .filter((l) => l && !/^none( found)?\.?$/i.test(l) && !/^(لا يوجد|لا شيء)\.?$/.test(l))
}

const SECTION_PATTERNS: Record<"unclear" | "missing" | "formatting", RegExp> = {
  unclear: /unclear responsibilit[^\n]*:|مسؤوليات غير واضحة[^\n]*:/i,
  missing: /missing requirement[^\n]*:|متطلبات (ناقصة|مفقودة)[^\n]*:/i,
  formatting: /formatting problem[^\n]*:|مشاكل (التنسيق|في التنسيق)[^\n]*:/i,
}

/** Split the model output into analysis bullets and the improved text. Never throws. */
export function parseReview(raw: string): ReviewResult {
  const text = tidyGeneratedText(raw)
  const empty = { unclear: [], missing: [], formatting: [] }
  const iIdx = text.indexOf(IMPROVED_MARK)
  if (iIdx === -1) {
    // Format not followed: offer the whole text as the suggestion, without an analysis.
    return { ...empty, improved: text.replace(ANALYSIS_MARK, "").trim(), structured: false }
  }
  const improved = text.slice(iIdx + IMPROVED_MARK.length).trim()
  const aIdx = text.indexOf(ANALYSIS_MARK)
  const analysis = text.slice(aIdx === -1 ? 0 : aIdx + ANALYSIS_MARK.length, iIdx)

  // Locate each section header, then cut the text between consecutive headers.
  const found = (Object.keys(SECTION_PATTERNS) as (keyof typeof SECTION_PATTERNS)[])
    .map((key) => {
      const m = SECTION_PATTERNS[key].exec(analysis)
      return m ? { key, start: m.index, end: m.index + m[0].length } : null
    })
    .filter((x): x is { key: keyof typeof SECTION_PATTERNS; start: number; end: number } => x !== null)
    .sort((a, b) => a.start - b.start)
  const out: Pick<ReviewResult, "unclear" | "missing" | "formatting"> = { ...empty }
  found.forEach((sec, i) => {
    out[sec.key] = bullets(analysis.slice(sec.end, found[i + 1]?.start ?? analysis.length))
  })
  return { ...out, improved, structured: improved.length > 0 }
}

// -------- factual preservation check (deterministic; independent of the model) --------
const RISK_TERMS = [
  "salary", "benefits", "bonus", "insurance", "medical", "vacation", "annual leave", "paid leave", "stock",
  "equity", "allowance", "commission", "relocation", "visa", "pension", "perks", "competitive pay",
  "الراتب", "راتب", "مزايا", "بدل", "تأمين", "علاوة", "مكافأة", "إجازة",
  // Requirements the employer did not state (models often turn "missing items" into requirements).
  "full-time", "full time", "part-time", "part time", "degree", "bachelor", "master's", "academic", "years of",
  "certification", "certified", "fluent", "english", "arabic", "remote", "on-site", "onsite", "hybrid",
  "specified location", "relevant location", "willing to relocate",
  "دوام كامل", "دوام جزئي", "بكالوريوس", "ماجستير", "شهادة", "سنوات خبرة", "عن بعد", "حضوري", "هجين",
]

// Named technologies a rewrite must not introduce unless the employer wrote them.
const TECH_TERMS = [
  "postgresql", "mysql", "mongodb", "redis", "oracle", "sqlite", "sql server", "docker", "kubernetes", "aws", "azure",
  "gcp", "git", "github", "jenkins", "linux", "react", "angular", "vue", "node.js", "javascript", "typescript",
  "java", "c#", "php", "flask", "fastapi", "graphql", "rest", "api", "agile", "scrum", "ci/cd", "terraform",
  "elasticsearch", "rabbitmq", "kafka", "celery", "html", "css", "bootstrap", "tailwind", "jira",
]

const STOP = new Set([
  "we", "need", "the", "and", "who", "knows", "with", "for", "a", "an", "of", "in", "to", "is", "are", "will",
  "must", "should", "have", "has", "our", "your", "you", "this", "that", "from", "able", "good", "strong",
])

/** Tokens the employer wrote that must survive the rewrite: capitalised words, tech names, numbers. */
export function requiredTerms(original: string, extraFacts: string[] = []): string[] {
  const terms = new Set<string>()
  const add = (t: string) => {
    const v = t.trim()
    if (v.length >= 2) terms.add(v)
  }
  for (const m of original.match(/[A-Za-z][A-Za-z0-9+#.]*[A-Za-z0-9+#]|[A-Z]/g) ?? []) {
    const isProper = /^[A-Z]/.test(m) || /[0-9+#]/.test(m) || /[a-z][A-Z]/.test(m)
    if (isProper && !STOP.has(m.toLowerCase())) add(m)
  }
  for (const n of original.match(/\d+(?:[.,]\d+)?/g) ?? []) terms.add(n) // even one digit ("3 years")
  extraFacts.forEach((f) => skillsList(f).forEach(add))
  return [...terms]
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[،,]/g, " ")
}

/** Whole-word, case-insensitive containment (so "git" does not match "digital"). Inputs are lower-cased. */
function containsWord(haystack: string, word: string): boolean {
  let from = 0
  const isWordChar = (c: string | undefined) => !!c && /[a-z0-9+#]/.test(c)
  while (from <= haystack.length) {
    const i = haystack.indexOf(word, from)
    if (i === -1) return false
    const before = haystack[i - 1]
    const after = haystack[i + word.length]
    // A trailing "." ends a sentence unless a letter follows it ("node.js").
    const afterIsPart = isWordChar(after) || (after === "." && /[a-z0-9]/.test(haystack[i + word.length + 1] ?? ""))
    if (!isWordChar(before) && !afterIsPart) return true
    from = i + 1
  }
  return false
}

export interface PreservationCheck {
  /** Facts from the original that are missing from the improved text. */
  dropped: string[]
  /** Money/benefit wording or numbers that appear in the suggestion but not in the original or form. */
  addedRisk: string[]
  ok: boolean
}

export function checkPreservation(original: string, improved: string, inputs: JdInputs): PreservationCheck {
  const facts = improverFacts(inputs)
  const factText = [skillsList(facts.skills).join(", "), String(facts.title ?? "")].join(" ")
  const context = norm([original, factText, salaryText(facts.salaryMin, facts.salaryMax)].join(" "))
  const out = norm(improved)

  const dropped = requiredTerms(original, [skillsList(facts.skills).join(",")]).filter(
    (t) => !out.includes(norm(t))
  )

  const addedRisk: string[] = []
  for (const term of RISK_TERMS) {
    if (out.includes(term) && !context.includes(term)) addedRisk.push(term)
  }
  for (const tech of TECH_TERMS) {
    if (containsWord(out, tech) && !containsWord(context, tech)) addedRisk.push(tech)
  }
  const knownNumbers = new Set(context.match(/\d+(?:[.,]\d+)?/g) ?? [])
  for (const n of improved.match(/\d+(?:[.,]\d+)?/g) ?? []) {
    if (!knownNumbers.has(n) && !addedRisk.includes(n)) addedRisk.push(n)
  }
  return { dropped: [...new Set(dropped)], addedRisk: [...new Set(addedRisk)], ok: dropped.length === 0 && addedRisk.length === 0 }
}

/** Remove the lines of `text` that contain any of the flagged terms (case-insensitive). */
export function removeFlaggedLines(text: string, terms: string[]): string {
  const flagged = terms.filter((t) => t && !/^\d+$/.test(t)).map((t) => t.toLowerCase())
  const numbers = terms.filter((t) => /^\d+$/.test(t))
  const kept = text.split("\n").filter((line) => {
    const l = line.toLowerCase()
    if (flagged.some((t) => l.includes(t))) return false
    return !numbers.some((n) => new RegExp(`(^|[^0-9])${n}([^0-9]|$)`).test(line))
  })
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim()
}
