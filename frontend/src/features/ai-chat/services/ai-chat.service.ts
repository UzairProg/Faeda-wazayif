/**
 * features/ai-chat/services/ai-chat.service.ts
 *
 * Client service for the floating FAEDA AI chat widget.
 * Sends messages to the authenticated FAEDA AI gateway (POST /api/v1/ai/run, feature
 * "career_assistant") through the shared Axios client via `aiService`, passing a bounded
 * slice of the conversation as history.
 *
 * Every reply comes from the live model. There is NO offline/canned fallback: when the
 * request fails, the error is thrown and the widget shows a status notice instead.
 * (The legacy Groq endpoint /api/chat still exists on the backend but is no longer used here.)
 */
import { useAuthStore } from "@/store/auth.store"
import { authService } from "@/features/auth/services/auth.service"
import { aiService } from "@/features/ai/services/ai.service"
import type { AiChatMessage, JobRecommendations, QuickPrompt } from "../types/ai-chat.types"
import { requestCareerReply, withSessionRefresh, type ChatLang, type ReplyPref } from "./ai-chat.logic"

// Suggested starter questions. These are general-guidance prompts the assistant can answer
// honestly (it has no access to profiles, listings or salary data in this version).
export const DEFAULT_QUICK_PROMPTS: QuickPrompt[] = [
  {
    id: "mv-calculator",
    text_ar: "أين أجد حاسبة القيمة السوقية وكيف أستفيد منها؟",
    text_en: "Where can I find the Market Value Calculator and how do I use it?",
    text_hi: "बाजार मूल्य कैलकुलेटर कहाँ मिलेगा और उसका उपयोग कैसे करें?",
    category: "market-value",
  },
  {
    id: "ats-cv",
    text_ar: "كيف أجهز سيرتي الذاتية لاجتياز فحص ATS؟",
    text_en: "How do I optimize my resume for ATS screening?",
    text_hi: "एटीएस (ATS) स्क्रीनिंग के लिए बायोडाटा कैसे बनाएं?",
    category: "cv",
  },
  {
    id: "top-jobs",
    text_ar: "كيف أبحث عن وظيفة وأقدّم عليها في فائدة؟",
    text_en: "How do I search for jobs and apply on FAEDA?",
    text_hi: "FAEDA पर नौकरी कैसे खोजें और आवेदन कैसे करें?",
    category: "jobs",
  },
  {
    id: "interview-prep",
    text_ar: "كيف أستعد لمقابلة العمل؟",
    text_en: "How can I prepare for a job interview?",
    text_hi: "नौकरी के इंटरव्यू की तैयारी कैसे करें?",
    category: "interview",
  },
]

class AiChatService {
  /**
   * @param userMessage  text typed by the user
   * @param lang         UI language (ar | en | hi)
   * @param conversation visible chat messages so far (before this one); trimmed to a safe window
   * @throws AiApiError  (code: auth_required | forbidden | rate_limited | ai_disabled | ...)
   */
  async sendMessage(
    userMessage: string,
    lang: string = "ar",
    conversation: AiChatMessage[] = [],
    replyLanguage: ReplyPref = "auto"
  ): Promise<{ reply: string; quickLinks?: AiChatMessage["quickLinks"]; recommendations?: JobRecommendations | null }> {
    const language: ChatLang = lang === "ar" || lang === "hi" ? lang : "en"
    const attempt = () =>
      requestCareerReply(
        (feature, message, options) => aiService.run(feature, message, options),
        userMessage,
        conversation,
        language,
        replyLanguage
      )
    // On "auth_required", re-check the session WITHOUT touching the global login state:
    // a still-valid session gets a fresh token and the request is retried once; otherwise
    // the widget just shows a sign-in notice. The AI never logs the user out or redirects.
    return withSessionRefresh(attempt, async () => {
      try {
        const restored = await authService.restoreSession()
        if (!restored) return false
        const store = useAuthStore.getState()
        store.login(restored.user, restored.token ?? store.token ?? "")
        return useAuthStore.getState().isAuthenticated
      } catch {
        return false // backend unreachable: keep the user signed in, show the AI error instead
      }
    })
  }
}

export const aiChatService = new AiChatService()
