/**
 * features/candidate/pages/CandidateResumeAnalyzerPage.tsx
 *
 * AI Resume Analyzer. The candidate uploads a PDF or DOCX resume (and optionally a target job); the server reads
 * it in memory, scores it with visible checks and returns strengths, areas to improve and what is missing.
 * The file is discarded right after the analysis: nothing is saved, and the candidate's stored CV and profile are
 * never changed. Suggestions are advice to review (and copy); the original resume is never edited.
 */
import { useMemo, useRef, useState } from "react"
import { useTranslation } from "@/i18n"
import { aiService } from "@/features/ai/services/ai.service"
import { useCandidateJobs } from "../hooks/useCandidateJobs"
import {
  ACCEPT,
  MAX_RESUME_BYTES,
  MAX_TARGET_DESCRIPTION,
  MAX_TARGET_TITLE,
  checkFile,
  errorNotice,
  formatSize,
  parseAnalysis,
  scoreBand,
  sectionLabel,
  suggestionsText,
  type ResumeAnalysis,
  type ResumeCategory,
} from "../services/resume-analyzer.logic"
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  ClipboardCopy,
  FileText,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  UploadCloud,
} from "lucide-react"

const BAND: Record<string, { ring: string; text: string }> = {
  excellent: { ring: "border-emerald-400", text: "text-emerald-300" },
  good: { ring: "border-sky-400", text: "text-sky-300" },
  fair: { ring: "border-amber-400", text: "text-amber-300" },
  low: { ring: "border-rose-400", text: "text-rose-300" },
}
const BAR: Record<string, string> = { pass: "bg-emerald-500", partial: "bg-amber-400", fail: "bg-rose-500" }
const SEVERITY: Record<string, string> = {
  high: "bg-rose-500/15 text-rose-300",
  medium: "bg-amber-500/15 text-amber-300",
  low: "bg-slate-600/30 text-slate-300",
}

function CategoryCard({ c, isRtl }: { c: ResumeCategory; isRtl: boolean }) {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  const [open, setOpen] = useState(false)
  const band = scoreBand(c.score)
  return (
    <div data-testid={`ra-category-${c.key}`} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-white">{c.label}</h3>
        <span className={`text-sm font-black tabular-nums ${BAND[band].text}`} dir="ltr">
          {c.score}/100
        </span>
      </div>
      <div role="progressbar" aria-label={c.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.score} className="mt-2 h-2 overflow-hidden rounded-full bg-slate-800">
        <div className={`h-full rounded-full ${c.score >= 70 ? "bg-emerald-500" : c.score >= 50 ? "bg-amber-400" : "bg-rose-500"}`} style={{ width: `${c.score}%` }} />
      </div>
      <p className="mt-1.5 text-[11px] text-slate-500" dir="auto">
        {t(`يساهم بـ ${c.points} من 100 نقطة (الوزن ${c.weight}%)`, `Contributes ${c.points} of 100 points (weight ${c.weight}%)`)}
      </p>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 hover:text-emerald-200"
      >
        <ChevronDown className={`h-3.5 w-3.5 transition ${open ? "rotate-180" : ""}`} />
        {open ? t("إخفاء التفاصيل", "Hide details") : t("لماذا هذه الدرجة؟", "Why this score?")}
      </button>
      {open && (
        <ul className="mt-2 space-y-2.5">
          {c.checks.map((k) => (
            <li key={k.id} data-testid={`ra-check-${k.id}`}>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-slate-200">{k.label}</span>
                <span className="tabular-nums text-slate-400" dir="ltr">
                  {Math.round(k.earned)} / {k.max}
                </span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label={k.label} aria-valuemin={0} aria-valuemax={k.max} aria-valuenow={Math.round(k.earned)}>
                <div className={`h-full rounded-full ${BAR[k.status]}`} style={{ width: `${k.max ? (k.earned / k.max) * 100 : 0}%` }} />
              </div>
              <p dir="auto" className="mt-1 text-[11px] text-slate-500">
                {k.evidence}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function CandidateResumeAnalyzerPage() {
  const { isRTL } = useTranslation()
  const t = (ar: string, en: string) => (isRTL ? ar : en)
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [jobId, setJobId] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ResumeAnalysis | null>(null)
  const [copied, setCopied] = useState(false)
  const [dragging, setDragging] = useState(false)

  const { jobs } = useCandidateJobs({ page: 1, page_size: 50 })
  const jobOptions = useMemo(() => jobs.slice(0, 50), [jobs])

  const choose = (f: File | null | undefined) => {
    setError(null)
    setResult(null)
    if (!f) return
    const problem = checkFile(f)
    if (problem) {
      setFile(null)
      setFileError(errorNotice(problem, isRTL))
      if (inputRef.current) inputRef.current.value = ""
      return
    }
    setFileError(null)
    setFile(f)
  }

  const clearFile = () => {
    setFile(null)
    setFileError(null)
    setResult(null)
    if (inputRef.current) inputRef.current.value = ""
  }

  const analyse = async () => {
    if (!file || busy) return
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const raw = await aiService.analyzeResume(file, {
        language: isRTL ? "ar" : "en",
        targetTitle: title.trim() || undefined,
        targetDescription: description.trim() || undefined,
        jobId: jobId ? Number(jobId) : null,
      })
      const parsed = parseAnalysis(raw)
      if (!parsed) throw { code: "ai_error" }
      setResult(parsed)
    } catch (err) {
      setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!result) return
    try {
      await navigator.clipboard.writeText(suggestionsText(result, isRTL))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  const band = result ? scoreBand(result.score) : "low"

  return (
    <div className="space-y-6 pb-12" dir={isRTL ? "rtl" : "ltr"}>
      <div className="rounded-3xl border border-slate-800/80 bg-gradient-to-br from-[#0c1322]/90 via-[#0a101d]/90 to-[#070b14]/90 p-6 shadow-xl sm:p-8">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
          <Sparkles className="h-3.5 w-3.5" />
          <span>{t("بالذكاء الاصطناعي", "AI-powered")}</span>
        </div>
        <h1 className="mt-2 font-heading text-xl font-extrabold text-white sm:text-2xl">{t("محلل السيرة الذاتية", "Resume Analyzer")}</h1>
        <p className="mt-1 text-xs text-slate-400 sm:text-sm">
          {t("ارفع سيرتك الذاتية لتحصل على تقييم واضح ومفسَّر مع اقتراحات لتحسينها بحسب الوظيفة التي تستهدفها.", "Upload your resume for a clear, explained assessment with suggestions tailored to the job you are aiming for.")}
        </p>
        <p className="mt-3 flex items-start gap-1.5 text-[11px] text-slate-400">
          <Lock className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span>
            {t(
              "تُحلَّل سيرتك داخل الذاكرة فقط ثم تُحذف فوراً: لا نحفظ الملف أو نصه، ولا نغيّر سيرتك أو ملفك الشخصي المحفوظ.",
              "Your resume is analysed in memory and discarded right away: we do not save the file or its text, and we never change your saved CV or profile."
            )}
          </span>
        </p>
      </div>

      <section className="space-y-4 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl">
        <div
          data-testid="ra-dropzone"
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            choose(e.dataTransfer.files?.[0])
          }}
          className={`flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-6 text-center transition ${dragging ? "border-emerald-400 bg-emerald-500/5" : "border-slate-700"}`}
        >
          <UploadCloud className="h-8 w-8 text-emerald-400" />
          {file ? (
            <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-slate-200">
              <FileText className="h-4 w-4 text-emerald-400" />
              <bdi data-testid="ra-filename" className="font-bold">
                {file.name}
              </bdi>
              <span className="text-slate-500">({formatSize(file.size)})</span>
              <button type="button" onClick={clearFile} aria-label={t("إزالة الملف", "Remove file")} className="rounded-md p-1 text-slate-400 hover:text-rose-300">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <p className="text-xs text-slate-300">{t("اسحب الملف هنا أو اختره من جهازك", "Drag your file here or choose it from your device")}</p>
          )}
          <p className="text-[11px] text-slate-500">{t(`PDF أو DOCX، حتى ${MAX_RESUME_BYTES / (1024 * 1024)} ميجابايت`, `PDF or DOCX, up to ${MAX_RESUME_BYTES / (1024 * 1024)} MB`)}</p>
          <input ref={inputRef} data-testid="ra-file" type="file" accept={ACCEPT} className="hidden" onChange={(e) => choose(e.target.files?.[0])} />
          <button type="button" onClick={() => inputRef.current?.click()} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-200 transition hover:border-emerald-500 hover:text-emerald-300">
            {file ? t("اختيار ملف آخر", "Choose another file") : t("اختيار ملف", "Choose file")}
          </button>
        </div>
        {fileError && (
          <div role="alert" data-testid="ra-file-error" className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300">
            <AlertCircle className="mt-px h-4 w-4 shrink-0" />
            <span>{fileError}</span>
          </div>
        )}

        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4">
          <h2 className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
            <Target className="h-4 w-4 text-emerald-400" />
            {t("الوظيفة المستهدفة (اختياري)", "Target job (optional)")}
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-500">{t("لنقارن سيرتك بمتطلبات وظيفة محددة ونقترح تحسينات مناسبة لها.", "We compare your resume with a specific job and tailor the suggestions to it.")}</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="ra-job" className="mb-1 block text-[11px] font-semibold text-slate-400">
                {t("اختر وظيفة منشورة", "Pick a published job")}
              </label>
              <select
                id="ra-job"
                data-testid="ra-job"
                value={jobId}
                onChange={(e) => setJobId(e.target.value)}
                className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="">{t("— بدون —", "— None —")}</option>
                {jobOptions.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ra-title" className="mb-1 block text-[11px] font-semibold text-slate-400">
                {t("أو اكتب المسمى الوظيفي", "Or type a job title")}
              </label>
              <input
                id="ra-title"
                data-testid="ra-title"
                value={title}
                maxLength={MAX_TARGET_TITLE}
                onChange={(e) => setTitle(e.target.value)}
                dir="auto"
                placeholder={t("مثال: مطور واجهات خلفية", "e.g. Backend Developer")}
                className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>
          <label htmlFor="ra-desc" className="mb-1 mt-3 block text-[11px] font-semibold text-slate-400">
            {t("وصف الوظيفة أو متطلباتها (اختياري)", "Job description or requirements (optional)")}
          </label>
          <textarea
            id="ra-desc"
            data-testid="ra-desc"
            value={description}
            maxLength={MAX_TARGET_DESCRIPTION}
            onChange={(e) => setDescription(e.target.value)}
            dir="auto"
            rows={3}
            disabled={Boolean(jobId)}
            placeholder={t("الصق المتطلبات: المهارات والخبرة...", "Paste the requirements: skills, experience...")}
            className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none disabled:opacity-50"
          />
        </div>

        <button
          type="button"
          data-testid="ra-analyze"
          onClick={analyse}
          disabled={!file || busy}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-black text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {busy ? t("جاري التحليل...", "Analysing...") : t("حلّل سيرتي", "Analyse my resume")}
        </button>

        {error && (
          <div role="alert" data-testid="ra-error" className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300">
            <AlertCircle className="mt-px h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {result && (
        <div data-testid="ra-result" className="space-y-5">
          <section className="flex flex-col gap-4 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl sm:flex-row sm:items-center">
            <div
              data-testid="ra-score"
              aria-label={t(`التقييم ${result.score} من 100`, `Score ${result.score} out of 100`)}
              className={`flex h-24 w-24 shrink-0 flex-col items-center justify-center self-center rounded-full border-4 ${BAND[band].ring}`}
            >
              <span className={`text-3xl font-black tabular-nums ${BAND[band].text}`}>{result.score}</span>
              <span className="text-[10px] text-slate-500">/100</span>
            </div>
            <div className="flex-1 space-y-1.5">
              <h2 className="text-lg font-black text-white">
                {t("جودة السيرة الذاتية: ", "Resume quality: ")}
                <span className={BAND[band].text}>{result.label}</span>
              </h2>
              <p dir="auto" className="text-xs text-slate-400">
                {result.method}
              </p>
              <div className="flex flex-wrap gap-1.5 pt-1 text-[11px]">
                {result.extracted.sections.map((s) => (
                  <span key={s} className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-bold text-emerald-300">
                    {sectionLabel(s, isRTL)}
                  </span>
                ))}
                {result.extracted.estimatedYears !== null && (
                  <span className="rounded-full bg-sky-500/15 px-2 py-0.5 font-bold text-sky-300">
                    {t(`خبرة مقدّرة ~${result.extracted.estimatedYears} سنة`, `~${result.extracted.estimatedYears} yrs experience`)}
                  </span>
                )}
                {result.extracted.truncated && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-bold text-amber-300">{t("حُللت الصفحات الأولى فقط", "Only the first pages were analysed")}</span>}
              </div>
            </div>
          </section>

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {result.categories.map((c) => (
              <CategoryCard key={c.key} c={c} isRtl={isRTL} />
            ))}
          </div>

          {result.target && (
            <section data-testid="ra-target" className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
                <Target className="h-4 w-4 text-emerald-400" />
                {t("التوافق مع الوظيفة المستهدفة", "Fit with the target job")}
                {result.target.title && <bdi className="text-slate-400">— {result.target.title}</bdi>}
              </h3>
              {result.target.requiredSkills.length > 0 && (
                <p className="mt-1 text-[11px] text-slate-500">
                  {t("المهارات المطلوبة: ", "Required skills: ")}
                  <bdi>{result.target.requiredSkills.join("، ")}</bdi>
                </p>
              )}
              <ul className="mt-2 space-y-1">
                {result.target.checks.map((c) => (
                  <li key={c.id} className="flex items-start gap-1.5 text-xs text-slate-300">
                    {c.status === "pass" ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />}
                    <span dir="auto">
                      <b className="text-slate-200">{c.label}: </b>
                      {c.evidence}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <section data-testid="ra-strengths" className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4">
              <h3 className="text-sm font-black text-emerald-300">{t("نقاط القوة", "Strengths")}</h3>
              {result.strengths.length === 0 ? (
                <p className="mt-2 text-xs text-slate-400">{t("لم نجد نقاط قوة واضحة بعد. ابدأ بالاقتراحات المقابلة.", "No clear strengths yet. Start with the suggestions.")}</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {result.strengths.map((s) => (
                    <li key={`${s.category}-${s.title}`} className="flex items-start gap-1.5 text-xs text-slate-200">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span dir="auto">
                        <b>{s.title}</b>
                        {s.detail && s.detail !== s.title ? ` — ${s.detail}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section data-testid="ra-improvements" className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-black text-amber-300">{t("مجالات التحسين", "Areas to improve")}</h3>
                <button type="button" onClick={copy} data-testid="ra-copy" className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2 py-1 text-[11px] font-bold text-slate-200 hover:border-emerald-500">
                  <ClipboardCopy className="h-3.5 w-3.5" />
                  {copied ? t("تم النسخ", "Copied") : t("نسخ الاقتراحات", "Copy suggestions")}
                </button>
              </div>
              {result.improvements.length === 0 ? (
                <p className="mt-2 text-xs text-slate-400">{t("لا توجد اقتراحات مهمة. سيرتك في حالة جيدة.", "No important suggestions. Your resume is in good shape.")}</p>
              ) : (
                <ol className="mt-2 space-y-3">
                  {result.improvements.map((i) => (
                    <li key={`${i.category}-${i.title}`} data-testid="ra-improvement" className="text-xs text-slate-200">
                      <div className="flex flex-wrap items-center gap-2">
                        <b>{i.title}</b>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${SEVERITY[i.severity]}`}>
                          {i.severity === "high" ? t("مهم", "Important") : i.severity === "medium" ? t("متوسط", "Medium") : t("بسيط", "Minor")}
                        </span>
                      </div>
                      {i.detail && (
                        <p dir="auto" className="text-[11px] text-slate-500">
                          {i.detail}
                        </p>
                      )}
                      <p dir="auto" className="mt-0.5 text-slate-300">
                        {i.suggestion}
                      </p>
                      {i.example && (
                        <p dir="auto" className="mt-0.5 rounded-md bg-slate-900/70 px-2 py-1 text-[11px] text-slate-400">
                          {t("مثال: ", "Example: ")}
                          {i.example}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>

          {result.missing.length > 0 && (
            <section data-testid="ra-missing" className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h3 className="text-sm font-black text-white">{t("معلومات ناقصة أو غير واضحة", "Missing or unclear information")}</h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {result.missing.map((m) => (
                  <li key={`${m.category}-${m.title}`} className="rounded-full bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-300" title={m.detail}>
                    {m.title}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {result.extracted.skills.length > 0 && (
            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h3 className="text-sm font-black text-white">{t("المهارات التي تعرّفنا عليها", "Skills we recognised")}</h3>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {result.extracted.skills.map((s) => (
                  <span key={s} className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-bold text-sky-300">
                    {s}
                  </span>
                ))}
              </div>
            </section>
          )}

          <p className="flex items-start gap-1.5 text-[11px] text-slate-500">
            <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-500/70" />
            <span dir="auto">{result.notice}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setResult(null)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-200 hover:border-emerald-500">
              <Trash2 className="h-3.5 w-3.5" />
              {t("مسح النتيجة", "Clear result")}
            </button>
            <button type="button" onClick={analyse} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-200 hover:border-emerald-500 disabled:opacity-50">
              <RefreshCw className="h-3.5 w-3.5" />
              {t("إعادة التحليل", "Re-run analysis")}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
