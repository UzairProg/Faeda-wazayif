/**
 * features/ai-chat/services/ai-chat.logic.ts
 *
 * Pure, dependency-free chat logic for the FAEDA AI widget (history building,
 * request orchestration, error-to-message mapping). It imports no React, Axios or
 * path aliases so it can be unit-tested directly with `node --test`.
 *
 * NOTE: nothing here produces AI answers. Every assistant reply comes from the live
 * backend (POST /api/v1/ai/run -> career_assistant). The only texts defined here are
 * UI status/error notices.
 */
import type { AiChatMessage, JobRecommendations, RecommendationStatus, RecommendedJob } from "../types/ai-chat.types"

export type ChatLang = "ar" | "en" | "hi"
/** The AI-language switcher: follow the user ("auto") or force Arabic / English. */
export type ReplyPref = "auto" | "ar" | "en"

export const CAREER_FEATURE = "career_assistant"
/** Mirrors the backend's AI_MAX_HISTORY_MESSAGES default; the backend re-validates and caps. */
export const MAX_HISTORY_MESSAGES = 10

export interface HistoryItem {
  role: "user" | "assistant"
  content: string
}

export type RunFn = (
  feature: string,
  message: string,
  options: { history?: HistoryItem[]; language?: ChatLang; replyLanguage?: ReplyPref }
) => Promise<{ reply: string; data?: unknown }>

type QuickLink = NonNullable<AiChatMessage["quickLinks"]>[number]

/**
 * Turn the visible conversation into API history. Only real user turns ("user-*") and
 * live AI replies ("bot-*") are sent: the greeting ("welcome-msg") and error notices
 * ("err-*") are UI text and never reach the model.
 */
export function buildHistory(
  messages: AiChatMessage[],
  limit: number = MAX_HISTORY_MESSAGES
): HistoryItem[] {
  const items: HistoryItem[] = []
  for (const m of messages) {
    if (!m.text) continue
    // A user turn that never got an answer (failed request) is not sent back as context.
    if (m.id.startsWith("user-") && m.status !== "error") items.push({ role: "user", content: m.text })
    else if (m.id.startsWith("bot-")) items.push({ role: "assistant", content: m.text })
  }
  return items.slice(-limit)
}

/** Send one user message to the career assistant and return the live model reply. */
export async function requestCareerReply(
  run: RunFn,
  userMessage: string,
  conversation: AiChatMessage[],
  language: ChatLang,
  replyLanguage: ReplyPref = "auto"
): Promise<{ reply: string; recommendations: JobRecommendations | null }> {
  const text = userMessage.trim()
  if (!text) throw new Error("Message cannot be empty")

  const res = await run(CAREER_FEATURE, text, {
    history: buildHistory(conversation),
    language,
    replyLanguage,
  })
  if (!res || typeof res.reply !== "string" || !res.reply.trim()) {
    throw Object.assign(new Error("Empty AI reply"), { code: "ai_error" })
  }
  return { reply: res.reply, recommendations: parseRecommendations(res.data) }
}

type Localized = Record<ChatLang, string>

const ERROR_TEXT: Record<string, Localized> = {
  auth_required: {
    ar: "يرجى تسجيل الدخول بحساب مرشح أو شركة لاستخدام مساعد فائدة الذكي.",
    en: "Please sign in with a candidate or company account to use FAEDA AI.",
    hi: "FAEDA AI का उपयोग करने के लिए कृपया उम्मीदवार या कंपनी खाते से साइन इन करें।",
  },
  forbidden: {
    ar: "مساعد فائدة الذكي متاح حالياً لحسابات المرشحين والشركات فقط.",
    en: "FAEDA AI is currently available to candidate and company accounts only.",
    hi: "FAEDA AI फ़िलहाल केवल उम्मीदवार और कंपनी खातों के लिए उपलब्ध है।",
  },
  ai_disabled: {
    ar: "المساعد الذكي معطل حالياً من قبل الإدارة. يرجى المحاولة لاحقاً.",
    en: "FAEDA AI is currently turned off by the administrators. Please try again later.",
    hi: "FAEDA AI अभी प्रशासकों द्वारा बंद है। कृपया बाद में प्रयास करें।",
  },
  ai_not_configured: {
    ar: "المساعد الذكي غير مُعدّ بعد. يرجى المحاولة لاحقاً.",
    en: "FAEDA AI is not set up yet. Please try again later.",
    hi: "FAEDA AI अभी सेट अप नहीं है। कृपया बाद में प्रयास करें।",
  },
  invalid_request: {
    ar: "تعذّر إرسال رسالتك. تأكد أنها غير فارغة وليست طويلة جداً.",
    en: "Your message could not be sent. Make sure it is not empty or too long.",
    hi: "आपका संदेश नहीं भेजा जा सका। सुनिश्चित करें कि वह खाली या बहुत लंबा नहीं है।",
  },
  ai_busy: {
    ar: "المساعد الذكي مشغول حالياً. يرجى المحاولة بعد قليل.",
    en: "FAEDA AI is busy right now. Please try again in a moment.",
    hi: "FAEDA AI अभी व्यस्त है। कृपया थोड़ी देर में प्रयास करें।",
  },
  ai_timeout: {
    ar: "استغرق الرد وقتاً طويلاً. يرجى المحاولة مرة أخرى.",
    en: "The response took too long. Please try again.",
    hi: "उत्तर में बहुत समय लगा। कृपया पुनः प्रयास करें।",
  },
  ai_refused: {
    ar: "لا يستطيع المساعد الإجابة عن هذا الطلب. جرّب صياغة سؤال مختلف.",
    en: "FAEDA AI can't help with that request. Try asking something different.",
    hi: "FAEDA AI इस अनुरोध में मदद नहीं कर सकता। कुछ और पूछकर देखें।",
  },
  network_error: {
    ar: "تعذّر الاتصال بالخادم. تحقق من اتصالك بالإنترنت وحاول مجدداً.",
    en: "Could not reach the server. Check your connection and try again.",
    hi: "सर्वर से संपर्क नहीं हो सका। अपना कनेक्शन जांचें और पुनः प्रयास करें।",
  },
}

const GENERIC_ERROR: Localized = {
  ar: "عذراً، حدث خطأ أثناء الاتصال بالمساعد الذكي. يرجى المحاولة مرة أخرى.",
  en: "Sorry, there was an issue getting a response. Please try again.",
  hi: "क्षमा करें, प्रतिक्रिया प्राप्त करने में समस्या हुई। कृपया पुनः प्रयास करें।",
}

const RATE_LIMITED = (seconds: number | null, lang: ChatLang): string => {
  const s = seconds && seconds > 0 ? Math.ceil(seconds) : null
  if (lang === "ar") {
    return s
      ? `وصلت إلى الحد المسموح من الرسائل. حاول مجدداً بعد ${s} ثانية تقريباً.`
      : "وصلت إلى الحد المسموح من الرسائل. حاول مجدداً بعد قليل."
  }
  if (lang === "hi") {
    return s
      ? `आप संदेश सीमा तक पहुँच गए हैं। लगभग ${s} सेकंड बाद पुनः प्रयास करें।`
      : "आप संदेश सीमा तक पहुँच गए हैं। कृपया थोड़ी देर बाद प्रयास करें।"
  }
  return s
    ? `You've reached the message limit. Please try again in about ${s} seconds.`
    : "You've reached the message limit. Please try again shortly."
}

/**
 * Map any thrown error (AiApiError or otherwise; matched by its `code`) to a localized
 * UI notice. Sign-in errors also carry a quick link to the login page, using the
 * widget's existing quick-link UI.
 */
export function describeChatError(
  error: unknown,
  language: ChatLang,
  loginUrl: string
): { text: string; quickLinks?: QuickLink[] } {
  const e = (error ?? {}) as { code?: unknown; retryAfterSeconds?: unknown }
  const code = typeof e.code === "string" ? e.code : "ai_error"

  if (code === "rate_limited") {
    const secs = typeof e.retryAfterSeconds === "number" ? e.retryAfterSeconds : null
    return { text: RATE_LIMITED(secs, language) }
  }

  const text = (ERROR_TEXT[code] ?? GENERIC_ERROR)[language] ?? GENERIC_ERROR.en
  if (code === "auth_required") {
    return {
      text,
      quickLinks: [
        {
          label_ar: "تسجيل الدخول",
          label_en: "Sign in",
          label_hi: "साइन इन करें",
          url: loginUrl,
        },
      ],
    }
  }
  return { text }
}

/**
 * Run an AI request; if the gateway says the session is not valid (auth_required), re-verify
 * the session with the backend ONCE and retry only if it is still signed in. A stale or
 * expired local session therefore heals itself (fresh signed token) or signs the user out,
 * instead of showing "please sign in" while the UI still looks logged in.
 * `refreshSession` resolves true when the user is still genuinely authenticated afterwards.
 */
export async function withSessionRefresh<T>(
  attempt: () => Promise<T>,
  refreshSession: () => Promise<boolean>
): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    if (code !== "auth_required") throw error
    if (!(await refreshSession())) throw error
    return attempt() // a second auth_required is surfaced to the user as-is
  }
}

// ---------------------------------------------------------------- role-aware UI helpers
export type ChatRole = "candidate" | "company" | "guest"

export interface RolePrompt {
  id: string
  ar: string
  en: string
  hi: string
}

/** Map the signed-in user's role (from the auth store) to the chat audience. */
export function chatRoleFor(role: unknown, isAuthenticated: boolean): ChatRole {
  if (!isAuthenticated) return "guest"
  return role === "candidate" || role === "company" ? role : "guest"
}

/** Clickable quick actions. Data-backed ones are answered from the user's real FAEDA data. */
export const ROLE_QUICK_PROMPTS: Record<ChatRole, RolePrompt[]> = {
  candidate: [
    { id: "fit-jobs", ar: "ما الوظائف المفتوحة المناسبة لملفي؟", en: "Which open jobs fit my profile?", hi: "मेरी प्रोफ़ाइल के लिए कौन-सी नौकरियाँ उपयुक्त हैं?" },
    { id: "my-apps", ar: "ما حالة طلبات التقديم الخاصة بي؟", en: "What is the status of my applications?", hi: "मेरे आवेदनों की स्थिति क्या है?" },
    { id: "profile-gaps", ar: "ما الذي ينقص ملفي المهني؟", en: "What is missing from my profile?", hi: "मेरी प्रोफ़ाइल में क्या कमी है?" },
    { id: "search-se-riyadh", ar: "أبحث عن وظيفة مهندس برمجيات في الرياض", en: "Find software engineering jobs in Riyadh.", hi: "Riyadh में software engineering की नौकरियाँ खोजें।" },
    { id: "interview", ar: "كيف أستعد لمقابلة العمل؟", en: "How can I prepare for a job interview?", hi: "इंटरव्यू की तैयारी कैसे करें?" },
    { id: "ats-cv", ar: "كيف أجهز سيرتي الذاتية لاجتياز فحص ATS؟", en: "How do I optimise my CV for ATS screening?", hi: "एटीएस के लिए बायोडाटा कैसे बनाएं?" },
  ],
  company: [
    { id: "my-jobs", ar: "لخّص وظائفي وعدد المتقدمين", en: "Summarise my jobs and applicants", hi: "मेरी नौकरियों और आवेदकों का सारांश दें" },
    { id: "jd", ar: "ساعدني في كتابة وصف وظيفي واضح", en: "Help me write a clear job description", hi: "एक स्पष्ट नौकरी विवरण लिखने में मदद करें" },
    { id: "review", ar: "كيف أراجع المتقدمين وأفرزهم في فائدة؟", en: "How do I review and screen applicants on FAEDA?", hi: "FAEDA पर आवेदकों की समीक्षा कैसे करें?" },
    { id: "interviews", ar: "كيف أنظم مقابلات عادلة ومنظمة؟", en: "How do I run fair, structured interviews?", hi: "निष्पक्ष, संरचित इंटरव्यू कैसे लें?" },
  ],
  guest: [
    { id: "what-is", ar: "ما هي منصة فائدة؟", en: "What is FAEDA?", hi: "FAEDA क्या है?" },
    { id: "how-apply", ar: "كيف أبحث عن وظيفة وأقدّم عليها؟", en: "How do I search for jobs and apply?", hi: "नौकरी कैसे खोजें और आवेदन करें?" },
  ],
}

export function quickPromptsFor(role: ChatRole, lang: ChatLang): { id: string; text: string }[] {
  return ROLE_QUICK_PROMPTS[role].map((p) => ({ id: p.id, text: p[lang] }))
}

const GREETINGS: Record<ChatRole, Record<ChatLang, string>> = {
  candidate: {
    ar: "أهلاً! أنا مساعد فائدة الذكي. يمكنني اقتراح وظائف مفتوحة تناسب ملفك، ومتابعة حالة طلباتك، وتحسين ملفك المهني وسيرتك الذاتية، والتحضير للمقابلات.",
    en: "Hi! I'm FAEDA AI. I can suggest open jobs that fit your profile, check the status of your applications, help improve your profile and CV, and prepare you for interviews.",
    hi: "नमस्ते! मैं FAEDA AI हूँ। मैं आपकी प्रोफ़ाइल के अनुसार नौकरियाँ सुझा सकता हूँ, आपके आवेदनों की स्थिति बता सकता हूँ और इंटरव्यू की तैयारी में मदद कर सकता हूँ।",
  },
  company: {
    ar: "أهلاً! أنا مساعد فائدة الذكي. يمكنني تلخيص وظائفك وأعداد المتقدمين، والمساعدة في كتابة الأوصاف الوظيفية، وشرح خطوات التوظيف في فائدة.",
    en: "Hi! I'm FAEDA AI. I can summarise your jobs and applicant numbers, help write job descriptions, and explain FAEDA's hiring workflow.",
    hi: "नमस्ते! मैं FAEDA AI हूँ। मैं आपकी नौकरियों और आवेदकों का सारांश दे सकता हूँ, नौकरी विवरण लिखने और भर्ती प्रक्रिया समझाने में मदद कर सकता हूँ।",
  },
  guest: {
    ar: "أهلاً! أنا مساعد فائدة الذكي. سجّل الدخول بحساب مرشح أو منشأة لأساعدك في الوظائف والتوظيف.",
    en: "Hi! I'm FAEDA AI. Sign in with a candidate or company account and I'll help with jobs and hiring.",
    hi: "नमस्ते! मैं FAEDA AI हूँ। नौकरी और भर्ती में मदद के लिए उम्मीदवार या कंपनी खाते से साइन इन करें।",
  },
}

export function greetingFor(role: ChatRole, lang: ChatLang): string {
  return GREETINGS[role][lang]
}

// ---------------------------------------------------------------- conversation persistence
export const MAX_STORED_MESSAGES = 50

/** Per-user key, so one account never sees another account's chat on a shared browser. */
export function conversationStorageKey(role: ChatRole, userId: unknown): string | null {
  if (role === "guest" || userId === undefined || userId === null || userId === "") return null
  return `faeda-ai-chat:${role}:${String(userId)}`
}

/** Parse a stored conversation defensively; anything malformed is dropped. */
export function parseStoredConversation(raw: string | null): AiChatMessage[] {
  if (!raw) return []
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  return data
    .filter(
      (m): m is AiChatMessage =>
        !!m &&
        typeof m === "object" &&
        typeof (m as AiChatMessage).id === "string" &&
        ((m as AiChatMessage).sender === "user" || (m as AiChatMessage).sender === "bot") &&
        typeof (m as AiChatMessage).text === "string" &&
        typeof (m as AiChatMessage).timestamp === "string"
    )
    .slice(-MAX_STORED_MESSAGES)
}

/** Only real turns are stored (no greeting); error notices are kept so the user sees what happened. */
export function serializeConversation(messages: AiChatMessage[]): string {
  return JSON.stringify(
    messages.filter((m) => m.id !== "welcome-msg").slice(-MAX_STORED_MESSAGES)
  )
}

/** Codes for which a "retry" button makes sense. */
export function isRetryableCode(code: unknown): boolean {
  return ["rate_limited", "ai_busy", "ai_timeout", "ai_provider_error", "network_error", "ai_error"].includes(
    String(code)
  )
}

// ---------------------------------------------------------------- AI language switcher
export const REPLY_PREF_STORAGE_KEY = "faeda-ai-reply-language"

export function parseReplyPref(raw: unknown): ReplyPref {
  return raw === "ar" || raw === "en" ? raw : "auto"
}

/**
 * Language the chat window itself (greeting, buttons, placeholder, direction) uses.
 * "auto" follows the application language (which this widget never changes); a forced
 * Arabic/English choice only affects the AI window.
 */
export function widgetLang(pref: ReplyPref, appLang: ChatLang): ChatLang {
  return pref === "auto" ? appLang : pref
}

export function isRtlLang(lang: ChatLang): boolean {
  return lang === "ar"
}

/** Script-based direction for a piece of text: Arabic letters win, otherwise left-to-right. */
export function textDirection(text: string): "rtl" | "ltr" {
  const arabic = (text.match(/[\u0600-\u06FF]/g) ?? []).length
  const latin = (text.match(/[A-Za-z]/g) ?? []).length
  return arabic > latin ? "rtl" : "ltr"
}

export const REPLY_PREF_LABELS: Record<ReplyPref, Localized> = {
  auto: { ar: "تلقائي", en: "Auto", hi: "ऑटो" },
  ar: { ar: "العربية", en: "العربية", hi: "العربية" },
  en: { ar: "English", en: "English", hi: "English" },
}

// ---------------------------------------------------------------- job recommendation cards
const STATUSES: RecommendationStatus[] = ["ok", "profile_partial", "profile_incomplete", "no_matches", "no_profile"]

const str = (v: unknown): string => (typeof v === "string" ? v : "")
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])

function parseJob(raw: unknown): RecommendedJob | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const jobId = typeof r.jobId === "number" && Number.isInteger(r.jobId) && r.jobId > 0 ? r.jobId : null
  if (jobId === null || !str(r.title)) return null
  return {
    jobId,
    title: str(r.title),
    company: str(r.company),
    town: str(r.town),
    jobType: str(r.jobType),
    workplace: str(r.workplace),
    experienceRequired: str(r.experienceRequired),
    salary: str(r.salary),
    postedAt: typeof r.postedAt === "string" ? r.postedAt : null,
    personalised: r.personalised === true,
    score: typeof r.score === "number" ? Math.max(0, Math.min(100, Math.round(r.score))) : null,
    matchedSkills: strList(r.matchedSkills),
    missingSkills: strList(r.missingSkills),
    reasons: strList(r.reasons),
    cautions: strList(r.cautions),
  }
}

/**
 * Validate the structured payload of a recommendation answer. Anything malformed is dropped, so a bad
 * payload can never render a card: only well-formed jobs with a real id and title are shown.
 */
export function parseRecommendations(data: unknown): JobRecommendations | null {
  if (!data || typeof data !== "object") return null
  const d = data as Record<string, unknown>
  if (d.type !== "job_recommendations") return null
  const status = STATUSES.includes(d.status as RecommendationStatus) ? (d.status as RecommendationStatus) : null
  if (!status) return null
  const jobs = (Array.isArray(d.recommendations) ? d.recommendations : [])
    .map(parseJob)
    .filter((j): j is RecommendedJob => j !== null)
    .slice(0, 12)
  const p = d.profile && typeof d.profile === "object" ? (d.profile as Record<string, unknown>) : null
  return {
    status,
    intro: str(d.intro),
    profile: p ? { skills: strList(p.skills), experience: str(p.experience), location: str(p.location), field: str(p.field) } : null,
    gaps: strList(d.gaps).filter((g) => ["skills", "experience", "location", "field"].includes(g)),
    recommendations: jobs,
  }
}

/** Colour band for a match score. */
export function matchLevel(score: number | null): "strong" | "good" | "partial" | "low" | "none" {
  if (score === null) return "none"
  if (score >= 80) return "strong"
  if (score >= 60) return "good"
  if (score >= 40) return "partial"
  return "low"
}

export const GAP_LABELS: Record<string, Localized> = {
  skills: { ar: "مهاراتك", en: "your skills", hi: "आपके कौशल" },
  experience: { ar: "سنوات خبرتك", en: "your years of experience", hi: "आपका अनुभव" },
  location: { ar: "موقعك المفضل", en: "your preferred location", hi: "आपका पसंदीदा स्थान" },
  field: { ar: "مجال عملك المفضل", en: "your preferred field", hi: "आपका पसंदीदा क्षेत्र" },
}
