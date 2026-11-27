/**
 * features/company/components/AiJobDescriptionAssistant.tsx
 *
 * "Generate with AI" helper shown above the Description field of the company job form.
 * It only writes TEXT into the form's description field (fully editable). It never saves
 * or publishes: the employer reviews the text, approves it and saves with the form.
 */
import { useState } from "react"
import { Sparkles, Loader2, RefreshCw, Undo2, AlertCircle } from "lucide-react"
import { aiService } from "@/features/ai/services/ai.service"
import {
  JD_FEATURE,
  buildGenerateMessage,
  tidyGeneratedText,
  validateJdInputs,
  type JdInputs,
  type JdLang,
} from "../services/job-description-ai.logic"

interface Props {
  inputs: JdInputs
  currentDescription: string
  /** Put AI text into the form's description field. */
  onApply: (text: string) => void
  isRtl: boolean
}

type Mode = "generate" | "regenerate"

const MISSING_LABELS: Record<string, { ar: string; en: string }> = {
  location: { ar: "الموقع", en: "location" },
  experience: { ar: "الخبرة", en: "experience" },
  skills: { ar: "المهارات المطلوبة", en: "required skills" },
  employmentType: { ar: "نوع العمل", en: "employment type" },
}

function errorText(error: unknown, isRtl: boolean): string {
  const code = (error as { code?: string } | null)?.code
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  switch (code) {
    case "auth_required":
      return t("انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى بحساب المنشأة.", "Your session has ended. Please sign in again with your company account.")
    case "forbidden":
      return t("مولّد الوصف الوظيفي متاح لحسابات المنشآت فقط.", "The job description generator is available to company accounts only.")
    case "rate_limited":
      return t("تم بلوغ حد الاستخدام مؤقتاً. حاول بعد قليل.", "Usage limit reached for now. Please try again shortly.")
    case "ai_disabled":
      return t("المساعد الذكي معطّل حالياً من قبل الإدارة.", "The AI assistant is currently turned off by the administrator.")
    case "ai_timeout":
      return t("استغرق إنشاء الوصف وقتاً طويلاً. حاول مرة أخرى.", "Generating took too long. Please try again.")
    case "ai_busy":
    case "ai_provider_error":
    case "ai_not_configured":
    case "network_error":
      return t("خدمة الذكاء الاصطناعي غير متاحة الآن. يمكنك كتابة الوصف يدوياً أو المحاولة لاحقاً.", "The AI service is unavailable right now. You can write the description yourself or try again later.")
    default:
      return t("تعذر إنشاء الوصف. حاول مرة أخرى.", "Could not generate the description. Please try again.")
  }
}

export function AiJobDescriptionAssistant({ inputs, currentDescription, onApply, isRtl }: Props) {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  const [lang, setLang] = useState<JdLang>(isRtl ? "ar" : "en")
  const [notes, setNotes] = useState("")
  const [busy, setBusy] = useState<Mode | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lastAction, setLastAction] = useState<(() => void) | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [previous, setPrevious] = useState<string | null>(null)
  const [truncated, setTruncated] = useState(false)

  const fullInputs: JdInputs = { ...inputs, notes }
  const validation = validateJdInputs(fullInputs)
  const hasText = currentDescription.trim().length > 0

  const run = async (mode: Mode, message: string) => {
    setBusy(mode)
    setError(null)
    setTruncated(false)
    try {
      const res = await aiService.run(JD_FEATURE, message, { language: lang })
      const text = tidyGeneratedText(res.reply)
      if (!text) throw { code: "ai_error" }
      setPrevious(currentDescription)
      onApply(text)
      setTruncated(Boolean(res.truncated))
      setLastAction(null)
    } catch (err) {
      setError(errorText(err, isRtl))
      setLastAction(() => () => run(mode, message))
    } finally {
      setBusy(null)
    }
  }

  const generate = (mode: "generate" | "regenerate") => {
    if (!validation.ok) return
    if (mode === "generate" && hasText) {
      const ok = window.confirm(
        t("سيتم استبدال الوصف الحالي بالنص المُنشأ (يمكنك التراجع). هل تريد المتابعة؟",
          "This will replace the current description (you can undo). Continue?")
      )
      if (!ok) return
    }
    const next = mode === "regenerate" ? attempt + 1 : 1
    setAttempt(next)
    run(mode, buildGenerateMessage(fullInputs, lang, next))
  }

  const undo = () => {
    if (previous === null) return
    onApply(previous)
    setPrevious(null)
  }

  const missingText = validation.missing.map((m) => (isRtl ? MISSING_LABELS[m].ar : MISSING_LABELS[m].en)).join(isRtl ? "، " : ", ")

  return (
    <div className="rounded-2xl border border-violet-500/25 bg-violet-500/5 p-3.5 space-y-3" data-testid="ai-jd-assistant">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-violet-300" />
          <span className="text-xs font-bold text-white">{t("مولّد الوصف الوظيفي بالذكاء الاصطناعي", "AI job description generator")}</span>
        </div>
        <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
          {t("لغة الوصف", "Language")}
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value as JdLang)}
            disabled={busy !== null}
            className="px-2 py-1 rounded-lg border border-slate-700 bg-slate-900 text-white text-[11px] focus:outline-none"
          >
            <option value="en">English</option>
            <option value="ar">العربية</option>
          </select>
        </label>
      </div>

      <p className="text-[11px] text-slate-400 leading-relaxed">
        {t(
          "يستخدم المسمى والموقع والخبرة والمهارات ونوع العمل والراتب من النموذج أدناه. يكتب المساعد مسودة فقط؛ راجعها وعدّلها، ولن يُحفظ أو يُنشر شيء إلا عند ضغطك على زر الحفظ.",
          "Uses the title, location, experience, skills, employment type and salary from this form. The AI only writes a draft: review and edit it. Nothing is saved or published until you press the save button."
        )}
      </p>

      <input
        type="text"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        maxLength={600}
        disabled={busy !== null}
        placeholder={t("ملاحظات إضافية للمساعد (اختياري): مثل أدوات الفريق أو طبيعة المشروع", "Extra notes for the AI (optional): e.g. team tools, project type")}
        className="w-full px-3 py-2 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-[11px] placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
      />

      {validation.errors.includes("title_missing") && (
        <p className="text-[11px] text-amber-300 flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5" />
          {t("أدخل مسمى الوظيفة أولاً لإنشاء الوصف.", "Enter the job title first to generate a description.")}
        </p>
      )}
      {validation.errors.includes("title_too_long") && (
        <p className="text-[11px] text-amber-300">{t("مسمى الوظيفة طويل جداً (80 حرفاً كحد أقصى).", "The job title is too long (80 characters max).")}</p>
      )}
      {validation.errors.includes("salary_range_invalid") && (
        <p className="text-[11px] text-amber-300">{t("الحد الأدنى للراتب أكبر من الحد الأعلى.", "The minimum salary is higher than the maximum.")}</p>
      )}
      {validation.ok && validation.missing.length > 0 && (
        <p className="text-[11px] text-slate-400">
          {t("للحصول على وصف أدق أضف: ", "For a more accurate draft, add: ")}
          {missingText}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => generate("generate")}
          disabled={!validation.ok || busy !== null}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white text-xs font-bold disabled:opacity-40"
        >
          {busy === "generate" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
          {t("إنشاء بالذكاء الاصطناعي", "AI Generate")}
        </button>

        <button
          type="button"
          onClick={() => generate("regenerate")}
          disabled={!validation.ok || busy !== null || attempt === 0}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-700 text-slate-200 hover:bg-slate-800 text-xs font-semibold disabled:opacity-40"
        >
          {busy === "regenerate" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          {t("إعادة الإنشاء", "Regenerate")}
        </button>

        {previous !== null && busy === null && (
          <button
            type="button"
            onClick={undo}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-slate-300 hover:bg-slate-800 text-xs"
          >
            <Undo2 className="w-3.5 h-3.5" />
            {t("تراجع", "Undo")}
          </button>
        )}
      </div>

      {busy !== null && (
        <p className="text-[11px] text-violet-200 flex items-center gap-1.5" aria-live="polite">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          {t("جارٍ كتابة الوصف… قد يستغرق ذلك حتى دقيقة.", "Writing the description… this can take up to a minute.")}
        </p>
      )}
      {truncated && busy === null && (
        <p className="text-[11px] text-amber-300">
          {t("قد يكون الوصف غير مكتمل. راجع نهايته أو اضغط «تحسين بالذكاء الاصطناعي».", "The draft may be cut off. Check its ending or use “Improve with AI”.")}
        </p>
      )}
      {error && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-rose-200 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2" role="alert">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span className="flex-1">{error}</span>
          {lastAction && (
            <button type="button" onClick={() => lastAction()} className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold">
              {t("إعادة المحاولة", "Retry")}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
