/**
 * features/ai-chat/components/AiChatbotWidget.tsx
 *
 * Floating FAEDA AI Career Assistant in a WhatsApp-style chat layout.
 * Replies come from the authenticated backend (POST /api/v1/ai/run, "career_assistant"),
 * which answers from the signed-in user's own FAEDA data. Features:
 * - Role-aware greeting and quick actions (candidate / company / signed-out visitor)
 * - Chat bubbles with tails, in-bubble time and delivery ticks, date chip, typing state
 * - Conversation kept per account for the browser session (survives page refresh)
 * - Clear error notices with Retry; AI errors never sign the user out or redirect
 * - Trilingual RTL/LTR support (Arabic, English, Hindi)
 */
import { Fragment, useState, useRef, useEffect, useMemo, useCallback } from "react"
import { motion, AnimatePresence } from "framer-motion"
import {
  Bot,
  Sparkles,
  Send,
  X,
  Minus,
  RotateCcw,
  ExternalLink,
  ChevronDown,
  Check,
  CheckCheck,
  AlertCircle,
  RefreshCw,
} from "lucide-react"
import { Link } from "react-router-dom"
import { useTranslation } from "@/i18n"
import { ROUTES } from "@/config/routes"
import { useAuthStore } from "@/store/auth.store"
import { aiChatService } from "../services/ai-chat.service"
import {
  chatRoleFor,
  conversationStorageKey,
  describeChatError,
  greetingFor,
  isRetryableCode,
  parseStoredConversation,
  quickPromptsFor,
  parseReplyPref,
  widgetLang,
  isRtlLang,
  REPLY_PREF_LABELS,
  REPLY_PREF_STORAGE_KEY,
  type ReplyPref,
  serializeConversation,
  type ChatLang,
} from "../services/ai-chat.logic"
import { JobRecommendationCards } from "./JobRecommendationCards"
import type { AiChatMessage } from "../types/ai-chat.types"

const nowTime = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })

function readStored(key: string | null): AiChatMessage[] {
  if (!key) return []
  try {
    return parseStoredConversation(sessionStorage.getItem(key))
  } catch {
    return []
  }
}

export function AiChatbotWidget() {
  const { language, isRTL } = useTranslation()
  const appLang = (language === "ar" || language === "hi" ? language : "en") as ChatLang
  // The AI language switcher only affects this chat window; the application language is never changed.
  const [replyPref, setReplyPref] = useState<ReplyPref>(() => {
    try {
      return parseReplyPref(localStorage.getItem(REPLY_PREF_STORAGE_KEY))
    } catch {
      return "auto"
    }
  })
  const lang = widgetLang(replyPref, appLang)
  const widgetRtl = isRtlLang(lang)
  const changeReplyPref = (next: ReplyPref) => {
    setReplyPref(next)
    try {
      localStorage.setItem(REPLY_PREF_STORAGE_KEY, next)
    } catch {
      // Preference just will not persist.
    }
  }
  const L = (ar: string, en: string, hi: string) => (lang === "ar" ? ar : lang === "hi" ? hi : en)

  const user = useAuthStore((s) => s.user)
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const chatRole = chatRoleFor(user?.role, isAuthenticated)
  const storageKey = conversationStorageKey(chatRole, user?.id)

  const [isOpen, setIsOpen] = useState(false)
  const [isMinimized, setIsMinimized] = useState(false)
  const [inputValue, setInputValue] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [messages, setMessages] = useState<AiChatMessage[]>(() => readStored(storageKey))
  const [lastFailed, setLastFailed] = useState<{ text: string; retryable: boolean } | null>(null)

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  // Switch conversation when the signed-in account changes (sign-in, sign-out, other user).
  useEffect(() => {
    setMessages(readStored(storageKey))
    setLastFailed(null)
  }, [storageKey])

  // Persist this account's conversation for the browser session.
  useEffect(() => {
    if (!storageKey) return
    try {
      sessionStorage.setItem(storageKey, serializeConversation(messages))
    } catch {
      // Storage unavailable (private mode): the chat still works, just not across refresh.
    }
  }, [messages, storageKey])

  const greeting: AiChatMessage = useMemo(
    () => ({ id: "welcome-msg", sender: "bot", text: greetingFor(chatRole, lang), timestamp: "" }),
    [chatRole, lang]
  )
  const visible = useMemo(() => [greeting, ...messages], [greeting, messages])
  const quickPrompts = quickPromptsFor(chatRole, lang)

  useEffect(() => {
    if (isOpen && !isMinimized) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
    }
  }, [visible, isLoading, isOpen, isMinimized])

  useEffect(() => {
    if (isOpen && !isMinimized) inputRef.current?.focus()
  }, [isOpen, isMinimized])

  const send = useCallback(
    async (rawText?: string, opts: { retry?: boolean } = {}) => {
      const messageText = (rawText ?? inputValue).trim()
      if (!messageText || isLoading) return

      // `history` = the conversation before this turn (the service keeps only real turns).
      let history = messages
      let userId = ""
      if (opts.retry) {
        // Drop the error notice; reuse the user's original bubble.
        history = messages.filter((m) => !m.id.startsWith("err-"))
        const last = history[history.length - 1]
        if (last?.sender === "user" && last.text === messageText) {
          userId = last.id
          history = history.slice(0, -1)
        }
        setMessages((prev) => prev.filter((m) => !m.id.startsWith("err-")))
      }
      if (!userId) {
        userId = `user-${Date.now()}`
        const userMsg: AiChatMessage = { id: userId, sender: "user", text: messageText, timestamp: nowTime(), status: "sending" }
        setMessages((prev) => [...prev, userMsg])
      } else {
        setMessages((prev) => prev.map((m) => (m.id === userId ? { ...m, status: "sending" } : m)))
      }
      setInputValue("")
      setIsLoading(true)
      setLastFailed(null)

      try {
        const res = await aiChatService.sendMessage(messageText, appLang, history, replyPref)
        setMessages((prev) => [
          ...prev.map((m) => (m.id === userId ? { ...m, status: "sent" as const } : m)),
          {
            id: `bot-${Date.now()}`, sender: "bot", text: res.reply, timestamp: nowTime(), quickLinks: res.quickLinks,
            // Recommendation answers: the bubble shows the short intro and the cards show the jobs; the
            // full text (with the list) stays in `text` so the conversation context is complete.
            ...(res.recommendations ? { displayText: res.recommendations.intro || undefined, recommendations: res.recommendations } : {}),
          },
        ])
      } catch (error) {
        // Status notice (sign-in needed, rate limit, model offline, ...): never shown as an AI answer.
        const notice = describeChatError(error, lang, ROUTES.AUTH.LOGIN)
        const code = (error as { code?: unknown } | null)?.code
        setMessages((prev) => [
          ...prev.map((m) => (m.id === userId ? { ...m, status: "error" as const } : m)),
          { id: `err-${Date.now()}`, sender: "system", text: notice.text, quickLinks: notice.quickLinks, timestamp: nowTime() },
        ])
        setLastFailed({ text: messageText, retryable: isRetryableCode(code) })
      } finally {
        setIsLoading(false)
      }
    },
    [inputValue, isLoading, messages, lang, appLang, replyPref]
  )

  const handleClearHistory = () => {
    setMessages([])
    setLastFailed(null)
  }

  const linkLabel = (link: NonNullable<AiChatMessage["quickLinks"]>[number]) =>
    lang === "ar" ? link.label_ar : lang === "hi" ? link.label_hi : link.label_en

  const statusLine = isLoading
    ? L("يكتب الآن…", "typing…", "टाइप कर रहा है…")
    : L("متصل • مساعد مهني", "online • career assistant", "ऑनलाइन • करियर सहायक")

  return (
    <div className={`fixed bottom-6 ${isRTL ? "left-6" : "right-6"} z-50 flex flex-col items-end`}>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 25, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1, height: isMinimized ? "auto" : "min(560px, calc(100vh - 120px))" }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            role="dialog"
            dir={widgetRtl ? "rtl" : "ltr"}
            lang={lang}
            aria-label={L("مساعد فائدة الذكي", "FAEDA AI chat", "फ़ायदा एआई चैट")}
            className={`w-[360px] sm:w-[400px] max-w-[calc(100vw-32px)] bg-[#0b141a] border border-white/10 shadow-2xl rounded-2xl overflow-hidden flex flex-col mb-4 ${
              widgetRtl ? "text-right" : "text-left"
            }`}
          >
            {/* Header: avatar, name, live status */}
            <div className="px-3 py-2.5 bg-[#1f2c34] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="relative shrink-0">
                  <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-primary to-sky-400 flex items-center justify-center text-white">
                    <Bot className="w-5 h-5" />
                  </div>
                  <span className="absolute bottom-0 end-0 w-3 h-3 rounded-full bg-emerald-500 border-2 border-[#1f2c34]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-white leading-tight truncate">
                    {L("مساعد فائدة الذكي", "FAEDA AI", "फ़ायदा एआई")}
                  </h3>
                  <span
                    className={`text-[11px] leading-tight block truncate ${isLoading ? "text-emerald-400" : "text-slate-400"}`}
                    aria-live="polite"
                  >
                    {statusLine}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={handleClearHistory}
                  title={L("مسح المحادثة", "Clear chat", "चैट साफ़ करें")}
                  aria-label={L("مسح المحادثة", "Clear chat", "चैट साफ़ करें")}
                  className="p-2 rounded-full text-slate-300 hover:bg-white/10 transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsMinimized(!isMinimized)}
                  title={isMinimized ? "Expand" : "Minimize"}
                  aria-label={isMinimized ? "Expand" : "Minimize"}
                  className="p-2 rounded-full text-slate-300 hover:bg-white/10 transition-colors"
                >
                  {isMinimized ? <ChevronDown className="w-4 h-4" /> : <Minus className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  title="Close"
                  aria-label="Close"
                  className="p-2 rounded-full text-slate-300 hover:bg-white/10 hover:text-rose-300 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* AI language switcher: Auto (follow each message) / Arabic / English */}
            <div
              className="px-3 py-1.5 bg-[#1a252c] border-t border-white/5 flex items-center justify-between gap-2"
              role="group"
              aria-label={L("لغة المساعد", "AI language", "एआई भाषा")}
              data-testid="ai-language-switcher"
            >
              <span className="text-[11px] text-slate-400 shrink-0">{L("لغة المساعد", "AI language", "एआई भाषा")}</span>
              <div className="flex items-center gap-1 rounded-full bg-[#0b141a] p-0.5">
                {(["auto", "ar", "en"] as ReplyPref[]).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => changeReplyPref(opt)}
                    aria-pressed={replyPref === opt}
                    data-testid={`ai-lang-${opt}`}
                    className={`px-3 py-1 rounded-full text-[11px] font-semibold transition-colors ${
                      replyPref === opt ? "bg-[#00a884] text-white" : "text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    {REPLY_PREF_LABELS[opt][lang]}
                  </button>
                ))}
              </div>
            </div>

            {!isMinimized && (
              <>
                {/* Conversation area with a subtle chat wallpaper */}
                <div
                  className="flex-1 px-3 py-3 overflow-y-auto space-y-1.5 text-[13px] [scrollbar-width:thin] [scrollbar-color:#374248_transparent]"
                  style={{
                    backgroundColor: "#0b141a",
                    backgroundImage: "radial-gradient(rgba(255,255,255,0.035) 1px, transparent 1px)",
                    backgroundSize: "18px 18px",
                  }}
                >
                  <div className="flex justify-center mb-2">
                    <span className="px-2.5 py-1 rounded-lg bg-[#1f2c34] text-[10.5px] text-slate-300 shadow-sm">
                      {L("اليوم", "Today", "आज")}
                    </span>
                  </div>

                  {visible.map((msg, index) => {
                    if (msg.sender === "system") {
                      return (
                        <div key={msg.id} className="flex justify-center py-1">
                          <div className="max-w-[90%] rounded-lg bg-amber-500/10 border border-amber-400/25 px-3 py-2 text-[12px] text-amber-100 text-center space-y-2">
                            <div className="flex items-start gap-1.5 justify-center">
                              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-300" />
                              <span dir="auto" className="leading-relaxed whitespace-pre-wrap">{msg.text}</span>
                            </div>
                            <div className="flex flex-wrap gap-1.5 justify-center">
                              {msg.quickLinks?.map((link) => (
                                <Link
                                  key={link.url}
                                  to={link.url}
                                  onClick={() => setIsOpen(false)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-primary/20 hover:bg-primary/30 text-primary text-[11px] font-semibold"
                                >
                                  {linkLabel(link)}
                                  <ExternalLink className="w-3 h-3" />
                                </Link>
                              ))}
                              {lastFailed?.retryable && index === visible.length - 1 && !isLoading && (
                                <button
                                  type="button"
                                  onClick={() => send(lastFailed.text, { retry: true })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 text-white text-[11px] font-semibold"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  {L("إعادة المحاولة", "Retry", "पुनः प्रयास")}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      )
                    }

                    const isUser = msg.sender === "user"
                    const prevSender = visible[index - 1]?.sender
                    const firstInGroup = prevSender !== msg.sender
                    return (
                      <Fragment key={msg.id}>
                      <div className={`flex ${isUser ? "justify-end" : "justify-start"} ${firstInGroup ? "pt-1.5" : ""}`}>
                        <div
                          className={`relative max-w-[82%] px-2.5 pt-1.5 pb-1 shadow-sm ${
                            isUser
                              ? `bg-[#005c4b] text-white rounded-lg ${firstInGroup ? "rounded-se-none" : ""}`
                              : `bg-[#1f2c34] text-slate-100 rounded-lg ${firstInGroup ? "rounded-ss-none" : ""}`
                          }`}
                        >
                          {firstInGroup && (
                            <span
                              aria-hidden
                              className={`absolute top-0 w-2 h-3 ${
                                isUser
                                  ? "-end-2 bg-[#005c4b] [clip-path:polygon(0_0,100%_0,0_100%)] rtl:[clip-path:polygon(0_0,100%_0,100%_100%)]"
                                  : "-start-2 bg-[#1f2c34] [clip-path:polygon(0_0,100%_0,100%_100%)] rtl:[clip-path:polygon(0_0,100%_0,0_100%)]"
                              }`}
                            />
                          )}
                          {!isUser && firstInGroup && (
                            <span className="flex items-center gap-1 text-[11px] font-semibold text-sky-300 mb-0.5">
                              <Sparkles className="w-3 h-3" />
                              FAEDA AI
                            </span>
                          )}
                          <p dir="auto" className="leading-relaxed whitespace-pre-wrap break-words text-start">{msg.displayText ?? msg.text}</p>

                          {msg.quickLinks && msg.quickLinks.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1.5">
                              {msg.quickLinks.map((link) => (
                                <Link
                                  key={link.url}
                                  to={link.url}
                                  onClick={() => setIsOpen(false)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 text-sky-300 text-[11px] font-semibold"
                                >
                                  {linkLabel(link)}
                                  <ExternalLink className="w-3 h-3" />
                                </Link>
                              ))}
                            </div>
                          )}

                          {msg.timestamp && (
                            <span className={`flex items-center justify-end gap-1 text-[10px] mt-0.5 ${isUser ? "text-emerald-100/70" : "text-slate-400"}`}>
                              {msg.timestamp}
                              {isUser &&
                                (msg.status === "error" ? (
                                  <AlertCircle className="w-3 h-3 text-rose-300" aria-label="not delivered" />
                                ) : msg.status === "sending" ? (
                                  <Check className="w-3 h-3" aria-label="sending" />
                                ) : (
                                  <CheckCheck className="w-3.5 h-3.5 text-sky-300" aria-label="answered" />
                                ))}
                            </span>
                          )}
                        </div>
                      </div>
                      {msg.recommendations && (
                        <div className="pt-1.5 ps-1">
                          <JobRecommendationCards data={msg.recommendations} lang={lang} onNavigate={() => setIsOpen(false)} />
                        </div>
                      )}
                      </Fragment>
                    )
                  })}

                  {isLoading && (
                    <div className="flex justify-start pt-1.5">
                      <div
                        className="px-3.5 py-3 rounded-lg rounded-ss-none bg-[#1f2c34] flex items-center gap-1.5"
                        aria-label={L("يكتب الآن", "typing", "टाइप कर रहा है")}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-300 animate-bounce [animation-delay:-0.3s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-300 animate-bounce [animation-delay:-0.15s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-300 animate-bounce" />
                      </div>
                    </div>
                  )}

                  <div ref={messagesEndRef} />
                </div>

                {/* Quick actions */}
                <div className="px-2.5 py-2 bg-[#0b141a] border-t border-white/5">
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {quickPrompts.map((prompt) => (
                      <button
                        key={prompt.id}
                        type="button"
                        disabled={isLoading}
                        onClick={() => send(prompt.text)}
                        className="px-3 py-1.5 rounded-full bg-[#1f2c34] hover:bg-[#2a3942] border border-white/10 text-slate-200 text-[11px] whitespace-nowrap transition-colors shrink-0 disabled:opacity-50"
                      >
                        {prompt.text}
                      </button>
                    ))}
                    {chatRole === "guest" && (
                      <Link
                        to={ROUTES.AUTH.LOGIN}
                        onClick={() => setIsOpen(false)}
                        className="px-3 py-1.5 rounded-full bg-primary/20 border border-primary/40 text-primary text-[11px] font-semibold whitespace-nowrap shrink-0"
                      >
                        {L("تسجيل الدخول", "Sign in", "साइन इन")}
                      </Link>
                    )}
                  </div>
                </div>

                {/* Composer */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    send()
                  }}
                  className="px-2.5 py-2 bg-[#1f2c34] flex items-end gap-2"
                >
                  <textarea
                    ref={inputRef}
                    rows={1}
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault()
                        send()
                      }
                    }}
                    maxLength={4000}
                    placeholder={L("اكتب رسالة", "Type a message", "संदेश लिखें")}
                    aria-label={L("اكتب رسالة", "Type a message", "संदेश लिखें")}
                    dir="auto"
                    className="flex-1 resize-none max-h-28 bg-[#2a3942] rounded-3xl px-4 py-2.5 text-[13px] text-white placeholder:text-slate-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!inputValue.trim() || isLoading}
                    aria-label={L("إرسال", "Send", "भेजें")}
                    className="w-10 h-10 rounded-full bg-[#00a884] hover:bg-[#06cf9c] text-white flex items-center justify-center shrink-0 disabled:opacity-40 transition-colors"
                  >
                    <Send className={`w-[18px] h-[18px] ${widgetRtl ? "rotate-180" : ""}`} />
                  </button>
                </form>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating launcher */}
      <motion.button
        type="button"
        onClick={() => {
          setIsOpen(!isOpen)
          setIsMinimized(false)
        }}
        whileHover={{ scale: 1.08 }}
        whileTap={{ scale: 0.95 }}
        className="relative group w-14 h-14 rounded-full bg-[#00a884] text-white shadow-xl shadow-black/30 flex items-center justify-center border border-white/20 transition-all"
        aria-label="Open Faeda AI Assistant"
      >
        {isOpen ? (
          <X className="w-6 h-6 transition-transform group-hover:rotate-90 duration-200" />
        ) : (
          <div className="relative">
            <Bot className="w-6 h-6" />
            <Sparkles className="w-3.5 h-3.5 text-amber-200 absolute -top-1.5 -right-2" />
          </div>
        )}
        {!isOpen && (
          <span
            className={`absolute bottom-full mb-3 px-3 py-1.5 rounded-xl bg-slate-900 border border-white/15 text-white text-xs font-bold whitespace-nowrap shadow-xl opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none ${
              isRTL ? "left-0" : "right-0"
            }`}
          >
            {L("اسأل مساعد فائدة الذكي", "Ask FAEDA AI", "फ़ायदा एआई से पूछें")}
          </span>
        )}
      </motion.button>
    </div>
  )
}
