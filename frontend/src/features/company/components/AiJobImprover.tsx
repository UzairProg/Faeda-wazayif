/**
 * features/company/components/AiJobImprover.tsx
 *
 * "Improve with AI" for the company job edit form. The AI reviews the CURRENT description,
 * lists what is unclear / missing / badly formatted and proposes a clearer version.
 * The original is never overwritten automatically: the employer sees both versions side by
 * side and chooses Accept (copies the suggestion into the form), Reject, or edits the
 * suggestion first. Nothing is saved or published until the employer saves the job form.
 */
import { useState } from "react"
import { Wand2, Loader2, Check, X, AlertCircle, AlertTriangle, ShieldCheck, FileText } from "lucide-react"
import { aiService } from "@/features/ai/services/ai.service"
import {
  IMPROVER_FEATURE,
  buildReviewMessage,
  checkPreservation,
  parseReview,
  removeFlaggedLines,
  type JdInputs,
  type JdLang,
  type PreservationCheck,
  type ReviewResult,
} from "../services/job-description-ai.logic"

interface Props {
  inputs: JdInputs
  currentDescription: string
  /** Called only when the employer clicks Accept. */
  onAccept: (improvedText: string) => void
  isRtl: boolean
}

function errorText(error: unknown, isRtl: boolean): string {
  const code = (error as { code?: string } | null)?.code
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
    case "ai_timeout":
      return t("استغرق التحليل وقتاً طويلاً. حاول مرة أخرى.", "The review took too long. Please try again.")
    case "ai_busy":
    case "ai_provider_error":
    case "ai_not_configured":
    case "network_error":
      return t("خدمة الذكاء الاصطناعي غير متاحة الآن. وصفك الحالي لم يتغيّر.", "The AI service is unavailable right now. Your current description is unchanged.")
    default:
      return t("تعذر تحليل الوصف. وصفك الحالي لم يتغيّر.", "Could not review the description. Your current description is unchanged.")
  }
}

export function AiJobImprover({ inputs, currentDescription, onAccept, isRtl }: Props) {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [original, setOriginal] = useState("")
  const [review, setReview] = useState<ReviewResult | null>(null)
  const [suggestion, setSuggestion] = useState("")
  const [truncated, setTruncated] = useState(false)

  const hasText = currentDescription.trim().length >= 10
  const check: PreservationCheck | null = review ? checkPreservation(original, suggestion, inputs) : null

  const start = async () => {
    if (!hasText || busy) return
    setBusy(true)
    setError(null)
    setReview(null)
    const snapshot = currentDescription
    try {
      const uiLang: JdLang = isRtl ? "ar" : "en" // language for the analysis bullets only
      const res = await aiService.run(IMPROVER_FEATURE, buildReviewMessage(inputs, snapshot, uiLang), {
        language: uiLang,
      })
      const parsed = parseReview(res.reply)
      if (!parsed.improved) throw { code: "ai_error" }
      setOriginal(snapshot)
      setReview(parsed)
      setSuggestion(parsed.improved)
      setTruncated(Boolean(res.truncated))
    } catch (err) {
      setError(errorText(err, isRtl))
    } finally {
      setBusy(false)
    }
  }

  const close = () => {
    setReview(null)
    setError(null)
  }

  const accept = () => {
    if (!suggestion.trim()) return
    onAccept(suggestion.trim())
    close()
  }

  const problems = review
    ? [
        { title: t("مسؤوليات غير واضحة", "Unclear responsibilities"), items: review.unclear },
        { title: t("متطلبات ناقصة", "Missing requirements"), items: review.missing },
        { title: t("مشاكل في التنسيق", "Formatting problems"), items: review.formatting },
      ]
    : []

  return (
    <div data-testid="ai-job-improver" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={start}
          disabled={!hasText || busy}
          title={!hasText ? t("اكتب الوصف الوظيفي أولاً ليتم تحسينه", "Write the job description first so AI can improve it") : undefined}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-violet-500/40 bg-violet-500/10 text-violet-100 hover:bg-violet-500/20 text-xs font-bold disabled:opacity-40"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
          {t("تحسين بالذكاء الاصطناعي", "Improve with AI")}
        </button>
        {busy && (
          <span className="text-[11px] text-violet-200" aria-live="polite">
            {t("جارٍ تحليل الوصف… قد يستغرق ذلك حتى دقيقة.", "Reviewing your description… this can take up to a minute.")}
          </span>
        )}
        {!hasText && !busy && (
          <span className="text-[11px] text-slate-500">
            {t("اكتب وصفاً أولاً.", "Write a description first.")}
          </span>
        )}
      </div>

      {error && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-rose-200 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2" role="alert">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={start} className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold">
            {t("إعادة المحاولة", "Retry")}
          </button>
        </div>
      )}

      {review && check && (
        <div className="rounded-2xl border border-violet-500/30 bg-[#0b1020] p-3.5 space-y-3" role="region" aria-label={t("مقارنة الوصف", "Description comparison")}>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-violet-300" />
              <span className="text-xs font-bold text-white">{t("اقتراح الذكاء الاصطناعي", "AI suggestion")}</span>
            </div>
            <button type="button" onClick={close} aria-label={t("إغلاق", "Close")} className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            {t(
              "وصفك الأصلي لم يتغيّر. قارن النسختين، عدّل الاقتراح إن أردت، ثم اقبله أو ارفضه. لا يُحفظ شيء إلا عند ضغطك على زر الحفظ في النموذج.",
              "Your original description has not been changed. Compare the two versions, edit the suggestion if you like, then accept or reject it. Nothing is saved until you save the job form."
            )}
          </p>

          {review.structured && problems.some((p) => p.items.length > 0) && (
            <div className="grid gap-2 sm:grid-cols-3" data-testid="ai-improver-analysis">
              {problems.map((p) => (
                <div key={p.title} className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                  <div className="text-[11px] font-bold text-amber-200 mb-1">{p.title}</div>
                  {p.items.length === 0 ? (
                    <div className="text-[11px] text-slate-500">{t("لا شيء", "None found")}</div>
                  ) : (
                    <ul className="list-disc ps-4 space-y-0.5 text-[11px] text-slate-300">
                      {p.items.map((it, i) => (
                        <li key={i}>{it}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
          {!review.structured && (
            <p className="text-[11px] text-slate-400">
              {t("لم يُرجع المساعد تحليلاً منظماً؛ هذا اقتراح النص فقط.", "The AI did not return a structured analysis; this is the suggested text only.")}
            </p>
          )}

          {!check.ok && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100 space-y-1" role="alert" data-testid="ai-improver-warning">
              <div className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="w-3.5 h-3.5" />
                {t("راجع قبل القبول", "Check before accepting")}
              </div>
              {check.addedRisk.length > 0 && (
                <p>
                  {t("أضاف الاقتراح معلومات لم تكتبها (قد تكون غير صحيحة): ", "The suggestion added details you did not write (they may be wrong): ")}
                  <b>{check.addedRisk.join(", ")}</b>
                </p>
              )}
              {check.addedRisk.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSuggestion((prev) => removeFlaggedLines(prev, check.addedRisk))}
                  data-testid="ai-improver-remove-flagged"
                  className="mt-1 px-2.5 py-1 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 text-amber-50 font-semibold"
                >
                  {t("حذف الأسطر التي تحتوي على هذه الإضافات", "Remove the lines containing these additions")}
                </button>
              )}
              {check.dropped.length > 0 && (
                <p>
                  {t("لم تعد هذه العناصر من وصفك الأصلي موجودة: ", "These items from your original are no longer present: ")}
                  <b>{check.dropped.join(", ")}</b>
                </p>
              )}
            </div>
          )}
          {check.ok && (
            <p className="text-[11px] text-emerald-300 flex items-center gap-1.5" data-testid="ai-improver-ok">
              <Check className="w-3.5 h-3.5" />
              {t("جميع المتطلبات والتقنيات الواردة في وصفك الأصلي موجودة، ولم تُضَف أرقام أو مزايا جديدة.", "Every requirement and technology from your original is still present, and no new numbers or benefits were added.")}
            </p>
          )}
          {truncated && (
            <p className="text-[11px] text-amber-300">{t("قد يكون الاقتراح غير مكتمل؛ راجع نهايته.", "The suggestion may be cut off; check its ending.")}</p>
          )}

          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-300 mb-1">
                <FileText className="w-3.5 h-3.5" />
                {t("الأصلي (لن يتغير)", "Original (unchanged)")}
              </div>
              <pre
                dir="auto"
                data-testid="ai-improver-original"
                className="h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-slate-800 bg-slate-950 p-3 text-[11px] leading-relaxed text-slate-300 font-sans text-start"
              >
                {original}
              </pre>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-violet-200 mb-1">
                <Wand2 className="w-3.5 h-3.5" />
                {t("المقترح (قابل للتعديل)", "Suggested (editable)")}
              </div>
              <textarea
                dir="auto"
                value={suggestion}
                onChange={(e) => setSuggestion(e.target.value)}
                aria-label={t("النسخة المقترحة", "Suggested description")}
                data-testid="ai-improver-suggestion"
                className="h-56 w-full resize-y rounded-xl border border-violet-500/40 bg-slate-950 p-3 text-[11px] leading-relaxed text-white focus:border-violet-400 focus:outline-none text-start"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={close}
              data-testid="ai-improver-reject"
              className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-800"
            >
              {t("رفض والاحتفاظ بالأصلي", "Reject, keep original")}
            </button>
            <button
              type="button"
              onClick={accept}
              disabled={!suggestion.trim()}
              data-testid="ai-improver-accept"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white text-xs font-bold disabled:opacity-40"
            >
              <Check className="w-3.5 h-3.5" />
              {t("قبول واستخدام هذه النسخة", "Accept this version")}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
