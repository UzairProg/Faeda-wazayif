/**
 * features/candidate/pages/CandidateInterviewPrepPage.tsx
 *
 * AI Interview Preparation. The candidate picks a target role, an interview type and a level; questions are asked ONE
 * AT A TIME, each typed answer is scored against visible, job-relevant criteria with feedback, and a final practice
 * summary is shown. The server keeps no session: the plan and results live in this page's memory only. Practice
 * scores are never a hiring assessment, and the page says so throughout.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "@/i18n"
import { aiService } from "@/features/ai/services/ai.service"
import {
  ANSWER_MAX_CHARS,
  DISCLAIMER,
  INTERVIEW_FEATURE,
  MAX_COUNT,
  MIN_COUNT,
  buildAnswer,
  buildRoles,
  buildSkip,
  buildStart,
  buildSummary,
  errorNotice,
  parseAnswer,
  parseRoles,
  parseStart,
  parseSummary,
  scoreBand,
  toResult,
  wordCount,
  type AnswerResult,
  type Evaluation,
  type InterviewLevel,
  type InterviewMode,
  type InterviewQuestion,
  type InterviewSession,
  type QuestionResult,
  type RolesInfo,
  type Summary,
} from "../services/interview-prep.logic"
import { AlertCircle, ArrowRight, Check, ChevronDown, Lightbulb, Loader2, MessagesSquare, RefreshCw, RotateCcw, ShieldAlert, SkipForward, Sparkles } from "lucide-react"

type Stage = "setup" | "question" | "feedback" | "summary"

const BAND: Record<string, { ring: string; text: string }> = {
  strong: { ring: "border-emerald-400", text: "text-emerald-300" },
  good: { ring: "border-sky-400", text: "text-sky-300" },
  fair: { ring: "border-amber-400", text: "text-amber-300" },
  low: { ring: "border-rose-400", text: "text-rose-300" },
}
const TONE: Record<string, string> = { good: "bg-emerald-500", partial: "bg-amber-400", weak: "bg-rose-500", not_scored: "bg-slate-700" }

function ScoreRing({ score, label, testId }: { score: number; label: string; testId: string }) {
  const b = BAND[scoreBand(score)]
  return (
    <div data-testid={testId} dir="ltr" aria-label={`${label} ${score}/100`} className={`flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-full border-4 ${b.ring}`}>
      <span className={`text-2xl font-black tabular-nums ${b.text}`}>{score}</span>
      <span className="text-[9px] text-slate-500">/100</span>
    </div>
  )
}

export function CandidateInterviewPrepPage() {
  const { isRTL } = useTranslation()
  const t = (ar: string, en: string) => (isRTL ? ar : en)
  const lang = isRTL ? "ar" : "en"

  const [stage, setStage] = useState<Stage>("setup")
  const [roles, setRoles] = useState<RolesInfo | null>(null)
  const [roleKey, setRoleKey] = useState("")
  const [title, setTitle] = useState("")
  const [mode, setMode] = useState<InterviewMode>("mixed")
  const [level, setLevel] = useState<InterviewLevel | "">("")
  const [count, setCount] = useState(5)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [session, setSession] = useState<InterviewSession | null>(null)
  const [question, setQuestion] = useState<InterviewQuestion | null>(null)
  const [answer, setAnswer] = useState("")
  const [last, setLast] = useState<AnswerResult | null>(null)
  const [results, setResults] = useState<QuestionResult[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [note, setNote] = useState("")
  const [practised, setPractised] = useState<string[]>([])
  const [showHint, setShowHint] = useState(false)

  const call = useCallback(
    async (message: string) => {
      const res = await aiService.run(INTERVIEW_FEATURE, message, { language: lang })
      return res.data
    },
    [lang]
  )

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const parsed = parseRoles(await call(buildRoles()))
        if (alive && parsed) setRoles(parsed)
      } catch (err) {
        if (alive) setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
      }
    })()
    return () => {
      alive = false
    }
  }, [call, isRTL])

  const target = roleKey || title.trim()
  const start = (exclude: string[] = []) =>
    guard(async () => {
      const parsed = parseStart(await call(buildStart({ roleKey: roleKey || null, title: title.trim() || undefined, mode, level, count, exclude })))
      if (!parsed) throw { code: "invalid_request" }
      setSession(parsed.session)
      setQuestion(parsed.question)
      setNote(parsed.note)
      setResults([])
      setLast(null)
      setSummary(null)
      setAnswer("")
      setShowHint(false)
      setStage("question")
    })

  const afterAnswer = (parsed: AnswerResult, result: QuestionResult) => {
    setLast(parsed)
    setResults((prev) => [...prev, result])
    setShowHint(false)
    setStage("feedback")
  }

  const submit = () =>
    guard(async () => {
      if (!session || !question || !answer.trim()) return
      const parsed = parseAnswer(await call(buildAnswer(session.plan, question.number - 1, answer, session.title)))
      if (!parsed || !parsed.evaluation) throw { code: "invalid_request" }
      afterAnswer(parsed, toResult(parsed.evaluation))
    })

  const skip = () =>
    guard(async () => {
      if (!session || !question) return
      const parsed = parseAnswer(await call(buildSkip(session.plan, question.number - 1, session.title)))
      if (!parsed) throw { code: "invalid_request" }
      afterAnswer(parsed, { id: question.id, skipped: true })
    })

  const next = () => {
    if (!last?.next) return
    setQuestion(last.next)
    setAnswer("")
    setLast(null)
    setStage("question")
  }

  const finish = () =>
    guard(async () => {
      if (!session) return
      const parsed = parseSummary(await call(buildSummary(session.plan, results, session.title)))
      if (!parsed) throw { code: "invalid_request" }
      setSummary(parsed)
      setPractised((p) => Array.from(new Set([...p, ...session.plan])))
      setStage("summary")
    })

  const reset = () => {
    setStage("setup")
    setSession(null)
    setQuestion(null)
    setLast(null)
    setSummary(null)
    setResults([])
    setAnswer("")
    setError(null)
  }

  const words = wordCount(answer)
  const evaluation: Evaluation | null = last?.evaluation ?? null
  const roleOptions = useMemo(() => roles?.roles ?? [], [roles])

  return (
    <div className="space-y-6 pb-12" dir={isRTL ? "rtl" : "ltr"}>
      <div className="rounded-3xl border border-slate-800/80 bg-gradient-to-br from-[#0c1322]/90 via-[#0a101d]/90 to-[#070b14]/90 p-6 shadow-xl sm:p-8">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
          <Sparkles className="h-3.5 w-3.5" />
          <span>{t("بالذكاء الاصطناعي", "AI-powered")}</span>
        </div>
        <h1 className="mt-2 font-heading text-xl font-extrabold text-white sm:text-2xl">{t("التدريب على المقابلات", "Interview Preparation")}</h1>
        <p className="mt-1 text-xs text-slate-400 sm:text-sm">{t("تدرب على مقابلة وظيفية: سؤال واحد في كل مرة، مع تقييم وملاحظات على إجابتك.", "Practise a job interview: one question at a time, with scoring and feedback on your answer.")}</p>
        <p data-testid="ip-disclaimer" className="mt-3 flex items-start gap-1.5 rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5 text-[11px] text-amber-200/90">
          <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>{DISCLAIMER[lang]}</span>
        </p>
      </div>

      {error && (
        <div role="alert" data-testid="ip-error" className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300">
          <AlertCircle className="mt-px h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {stage === "setup" && (
        <section data-testid="ip-setup" className="space-y-4 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="ip-role" className="mb-1 block text-[11px] font-semibold text-slate-400">
                {t("اختر الدور المستهدف", "Choose a target role")}
              </label>
              <select id="ip-role" data-testid="ip-role" value={roleKey} onChange={(e) => setRoleKey(e.target.value)} className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none">
                <option value="">{t("— أو اكتب المسمى —", "— or type a title —")}</option>
                {roleOptions.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ip-title" className="mb-1 block text-[11px] font-semibold text-slate-400">
                {t("أو اكتب المسمى الوظيفي", "Or type a job title")}
              </label>
              <input id="ip-title" data-testid="ip-title" value={title} maxLength={120} dir="auto" onChange={(e) => setTitle(e.target.value)} placeholder={t("مثال: مطور بايثون مبتدئ", "e.g. Junior Python Developer")} className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none" />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="ip-mode" className="mb-1 block text-[11px] font-semibold text-slate-400">
                {t("نوع المقابلة", "Interview type")}
              </label>
              <select id="ip-mode" data-testid="ip-mode" value={mode} onChange={(e) => setMode(e.target.value as InterviewMode)} className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none">
                <option value="mixed">{t("مختلطة (تقنية + موارد بشرية)", "Mixed (technical + HR)")}</option>
                <option value="technical">{t("تقنية", "Technical")}</option>
                <option value="hr">{t("موارد بشرية / سلوكية", "HR / behavioural")}</option>
              </select>
            </div>
            <div>
              <label htmlFor="ip-level" className="mb-1 block text-[11px] font-semibold text-slate-400">
                {t("المستوى", "Level")}
              </label>
              <select id="ip-level" data-testid="ip-level" value={level} onChange={(e) => setLevel(e.target.value as InterviewLevel | "")} className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none">
                <option value="">{t("تلقائي من المسمى", "Auto from the title")}</option>
                <option value="junior">{t("مبتدئ", "Junior")}</option>
                <option value="mid">{t("متوسط", "Mid-level")}</option>
                <option value="senior">{t("متقدم", "Senior")}</option>
              </select>
            </div>
            <div>
              <label htmlFor="ip-count" className="mb-1 block text-[11px] font-semibold text-slate-400">
                {t("عدد الأسئلة", "Number of questions")}
              </label>
              <select id="ip-count" data-testid="ip-count" value={count} onChange={(e) => setCount(Number(e.target.value))} className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none">
                {(roles?.counts ?? [3, 5, 8]).filter((n) => n >= MIN_COUNT && n <= MAX_COUNT).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button type="button" data-testid="ip-start" onClick={() => void start(practised)} disabled={busy || !target} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-black text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessagesSquare className="h-4 w-4" />}
            {t("ابدأ المقابلة التجريبية", "Start mock interview")}
          </button>
        </section>
      )}

      {(stage === "question" || stage === "feedback") && session && question && (
        <section data-testid="ip-interview" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span className="font-bold text-slate-200" data-testid="ip-role-label">
              {session.roleLabel}
            </span>
            <span data-testid="ip-progress" dir="ltr">
              {t("السؤال", "Question")} {question.number} / {question.total}
            </span>
          </div>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={question.total} aria-valuenow={question.number - (stage === "question" ? 1 : 0)} className="h-1.5 overflow-hidden rounded-full bg-slate-800">
            <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${((question.number - (stage === "question" ? 1 : 0)) / question.total) * 100}%` }} />
          </div>
          {note && <p className="rounded-xl border border-slate-800 bg-slate-900/50 p-2.5 text-[11px] text-slate-400">{note}</p>}

          <div className="space-y-3 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl">
            <div className="flex items-center gap-2 text-[11px]">
              <span className={`rounded-full px-2 py-0.5 font-bold ${question.type === "hr" ? "bg-violet-500/15 text-violet-300" : "bg-sky-500/15 text-sky-300"}`}>{question.type === "hr" ? t("موارد بشرية", "HR") : t("تقني", "Technical")}</span>
              <span className="text-slate-500">{question.topic}</span>
            </div>
            <h2 data-testid="ip-question" dir="auto" className="text-base font-black text-white">
              {question.text}
            </h2>
            <p className="text-[11px] text-slate-500">{question.guidance}</p>

            {stage === "question" && (
              <>
                <textarea
                  data-testid="ip-answer"
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  maxLength={ANSWER_MAX_CHARS}
                  rows={7}
                  dir="auto"
                  aria-label={t("إجابتك", "Your answer")}
                  placeholder={t("اكتب إجابتك هنا...", "Type your answer here...")}
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500" dir="ltr">
                    {words} {t("كلمة", "words")} · {answer.length}/{ANSWER_MAX_CHARS}
                  </span>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void skip()} disabled={busy} className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 hover:border-slate-500 disabled:opacity-50">
                      <SkipForward className="h-3.5 w-3.5" />
                      {t("تخطي", "Skip")}
                    </button>
                    <button type="button" data-testid="ip-submit" onClick={() => void submit()} disabled={busy || !answer.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50">
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      {t("أرسل الإجابة", "Submit answer")}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          {stage === "feedback" && last && (
            <div data-testid="ip-feedback" className="space-y-4 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl">
              {last.skipped || !evaluation ? (
                <p className="text-xs text-slate-300">{t("تخطيت هذا السؤال. لا بأس: يمكنك التدرب عليه لاحقاً.", "You skipped this question. That is fine: you can practise it later.")}</p>
              ) : (
                <>
                  <div className="flex items-center gap-4">
                    <ScoreRing score={evaluation.score} label={t("درجة التدريب", "Practice score")} testId="ip-score" />
                    <div>
                      <h3 className="text-sm font-black text-white">
                        {t("درجة التدريب: ", "Practice score: ")}
                        <span className={BAND[scoreBand(evaluation.score)].text}>{evaluation.label}</span>
                      </h3>
                      <p className="text-[11px] text-amber-200/80">{t("هذه درجة تدريب وليست تقييماً توظيفياً.", "A practice score, not a hiring assessment.")}</p>
                    </div>
                  </div>
                  <ul className="space-y-2.5">
                    {evaluation.criteria.map((c) => (
                      <li key={c.key} data-testid={`ip-criterion-${c.key}`}>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-bold text-slate-200">{c.label}</span>
                          <span className="tabular-nums text-slate-400" dir="ltr">
                            {c.score === null ? t("غير محسوب", "not scored") : `${c.score}/100 · ${c.weight}%`}
                          </span>
                        </div>
                        <div role="progressbar" aria-label={c.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.score ?? 0} className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                          <div className={`h-full rounded-full ${TONE[c.status]}`} style={{ width: `${c.score ?? 0}%` }} />
                        </div>
                        <p dir="auto" className="mt-1 text-[11px] text-slate-500">
                          {c.comment}
                        </p>
                      </li>
                    ))}
                  </ul>
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3">
                      <h4 className="text-xs font-black text-emerald-300">{t("ما أجدته", "What went well")}</h4>
                      {evaluation.strengths.length === 0 && evaluation.covered.length === 0 ? (
                        <p className="mt-1 text-[11px] text-slate-400">{t("لا توجد نقاط قوة واضحة بعد في هذه الإجابة.", "No clear strengths in this answer yet.")}</p>
                      ) : (
                        <ul className="mt-1 space-y-1 text-[11px] text-slate-200">
                          {evaluation.strengths.map((s) => (
                            <li key={s.title} className="flex gap-1.5">
                              <Check className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                              <span dir="auto">{s.title}</span>
                            </li>
                          ))}
                          {evaluation.covered.map((c) => (
                            <li key={c} className="flex gap-1.5 text-emerald-200/90">
                              <Check className="mt-0.5 h-3 w-3 shrink-0" />
                              <span dir="auto">{c}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3">
                      <h4 className="text-xs font-black text-amber-300">{t("للتحسين", "To improve")}</h4>
                      {evaluation.improvements.length === 0 ? (
                        <p className="mt-1 text-[11px] text-slate-400">{t("إجابة قوية. استمر!", "A solid answer. Keep it up!")}</p>
                      ) : (
                        <ul className="mt-1 space-y-1.5 text-[11px] text-slate-200">
                          {evaluation.improvements.map((i) => (
                            <li key={i.title} data-testid="ip-improvement" dir="auto">
                              <b>{i.title}: </b>
                              {i.suggestion}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                  {evaluation.hint && (
                    <div>
                      <button type="button" onClick={() => setShowHint((v) => !v)} aria-expanded={showHint} className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 hover:text-emerald-200">
                        <Lightbulb className="h-3.5 w-3.5" />
                        {showHint ? t("إخفاء مخطط الإجابة القوية", "Hide strong-answer outline") : t("عرض مخطط الإجابة القوية", "Show a strong-answer outline")}
                        <ChevronDown className={`h-3.5 w-3.5 transition ${showHint ? "rotate-180" : ""}`} />
                      </button>
                      {showHint && (
                        <p data-testid="ip-hint" dir="auto" className="mt-1.5 rounded-lg bg-slate-900/70 p-2.5 text-[11px] text-slate-300">
                          {evaluation.hint}
                        </p>
                      )}
                    </div>
                  )}
                </>
              )}
              <div className="flex justify-end">
                {last.next ? (
                  <button type="button" data-testid="ip-next" onClick={next} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400">
                    {t("السؤال التالي", "Next question")}
                    <ArrowRight className={`h-3.5 w-3.5 ${isRTL ? "rotate-180" : ""}`} />
                  </button>
                ) : (
                  <button type="button" data-testid="ip-finish" onClick={() => void finish()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50">
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                    {t("عرض ملخص التدريب", "See practice summary")}
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {stage === "summary" && summary && session && (
        <section data-testid="ip-summary" className="space-y-4">
          <div className="flex flex-col gap-4 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl sm:flex-row sm:items-center">
            <ScoreRing score={summary.overall} label={t("المتوسط", "Average")} testId="ip-summary-score" />
            <div className="space-y-1">
              <h2 className="text-lg font-black text-white">
                {t("ملخص التدريب: ", "Practice summary: ")}
                <span className={BAND[scoreBand(summary.overall)].text}>{summary.label}</span>
              </h2>
              <p className="text-xs text-slate-400">
                {session.roleLabel} · {t(`${summary.answered} من ${summary.total} أسئلة أُجيب عنها`, `${summary.answered} of ${summary.total} questions answered`)}
              </p>
              <p data-testid="ip-summary-disclaimer" className="text-[11px] text-amber-200/80">
                {summary.disclaimer || DISCLAIMER[lang]}
              </p>
            </div>
          </div>
          <ol className="space-y-2">
            {summary.questions.map((q, i) => (
              <li key={q.id} data-testid="ip-summary-question" className="flex items-start justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-3 text-xs">
                <span dir="auto" className="text-slate-200">
                  <b className="text-slate-500">{i + 1}. </b>
                  {q.text}
                </span>
                <span className={`shrink-0 font-black tabular-nums ${q.score === null ? "text-slate-500" : BAND[scoreBand(q.score)].text}`} dir="ltr">
                  {q.score === null ? t("تم التخطي", "Skipped") : `${q.score}/100`}
                </span>
              </li>
            ))}
          </ol>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4">
              <h3 className="text-sm font-black text-emerald-300">{t("نقاط القوة", "Strengths")}</h3>
              {summary.strengths.length === 0 ? (
                <p className="mt-1 text-[11px] text-slate-400">{t("تابع التدريب لتظهر نقاط القوة.", "Keep practising to build clear strengths.")}</p>
              ) : (
                <ul className="mt-1 space-y-1 text-xs text-slate-200">
                  {summary.strengths.map((s) => (
                    <li key={s.key}>
                      {s.label} — <span className="tabular-nums">{s.score}/100</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4">
              <h3 className="text-sm font-black text-amber-300">{t("أولويات التحسين", "Focus areas")}</h3>
              {summary.focus.length === 0 ? (
                <p className="mt-1 text-[11px] text-slate-400">{t("لا توجد نقاط ضعف بارزة.", "No standout weak areas.")}</p>
              ) : (
                <ul className="mt-1 space-y-1.5 text-xs text-slate-200">
                  {summary.focus.map((f) => (
                    <li key={f.key} dir="auto">
                      <b>{f.label}</b> — {f.score}/100. {f.tip}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          {summary.nextSteps.length > 0 && (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h3 className="text-sm font-black text-white">{t("الخطوات التالية", "Next steps")}</h3>
              <ul className="mt-1 list-disc space-y-1 ps-5 text-xs text-slate-300">
                {summary.nextSteps.map((s) => (
                  <li key={s} dir="auto">
                    {s}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" data-testid="ip-again" onClick={() => void start(practised)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {t("تدرب مجدداً بأسئلة جديدة", "Practise again with new questions")}
            </button>
            <button type="button" data-testid="ip-restart" onClick={reset} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-4 py-2 text-xs font-bold text-slate-200 hover:border-emerald-500">
              <RotateCcw className="h-3.5 w-3.5" />
              {t("تغيير الدور أو الإعدادات", "Change role or settings")}
            </button>
          </div>
        </section>
      )}

      {(stage === "question" || stage === "feedback") && (
        <div className="flex justify-end">
          <button type="button" data-testid="ip-quit" onClick={reset} className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500 hover:text-rose-300">
            <RotateCcw className="h-3.5 w-3.5" />
            {t("إنهاء وبدء من جديد", "End and start over")}
          </button>
        </div>
      )}
    </div>
  )
}
