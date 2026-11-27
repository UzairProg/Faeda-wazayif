/**
 * features/company/components/AiCandidateRecommendations.tsx
 *
 * "AI Candidate Recommendations" for the company dashboard (Talent Discovery page).
 * The employer picks one of THEIR OWN vacancies; the server ranks the candidates this company is authorised
 * to see and explains each match from the candidate's profile data. The panel only displays what the server
 * returns: it shows no contact details, makes no shortlist/reject decision and changes no application status.
 * The final hiring decision always stays with the employer.
 */
import { useMemo, useState } from "react"
import { Sparkles, Loader2, AlertCircle, ShieldCheck, BadgeCheck, MapPin, Briefcase, GraduationCap, Check, AlertTriangle, ExternalLink, ChevronDown, Info } from "lucide-react"
import { aiService } from "@/features/ai/services/ai.service"
import { useCompanyJobs } from "../hooks/useCompanyJobs"
import {
  CANDIDATE_FEATURE,
  buildCandidateRequest,
  countText,
  errorNotice,
  factorTone,
  parseCandidateRecommendations,
  scoreBand,
  selectableJobs,
  statusMessage,
  type CandidateMatch,
  type CandidateRecommendations,
  type ScoreFactor,
  type CandidateScope,
} from "../services/candidate-recommendations.logic"

interface Props {
  isRtl: boolean
  /** Opens the full profile through the existing, access-checked profile endpoint. Resolves false if not permitted. */
  onViewProfile: (candidateId: number) => Promise<boolean>
}

const TONE_BAR: Record<string, string> = {
  good: "bg-emerald-500",
  mid: "bg-amber-400",
  low: "bg-slate-500",
  muted: "bg-slate-700",
}

/** Transparent breakdown: each criterion with how well it fit (bar), the points it earned out of its weight, and why. */
function ScoreBreakdown({ factors, score, cap, isRtl }: { factors: ScoreFactor[]; score: number; cap: number | null; isRtl: boolean }) {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  const raw = factors.reduce((n, f) => n + (f.status === "not_scored" ? 0 : f.points), 0)
  return (
    <div data-testid="ai-candidate-breakdown" className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
      {factors.map((f) => (
        <div key={f.key} data-testid={`factor-${f.key}`}>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className={`font-bold ${f.status === "not_scored" ? "text-slate-500" : "text-slate-200"}`}>{f.label}</span>
            <span className="tabular-nums text-slate-400" dir="ltr">
              {f.status === "not_scored" ? t("غير محسوب", "not scored") : `${f.points} / ${f.weight}`}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={f.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={f.fit ?? 0}
            className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800"
          >
            <div className={`h-full rounded-full ${TONE_BAR[factorTone(f.status)]}`} style={{ width: `${f.fit ?? 0}%` }} />
          </div>
          <p dir="auto" className="mt-1 text-[11px] text-slate-500">
            {f.detail}
          </p>
        </div>
      ))}
      <p className="border-t border-slate-800 pt-2 text-[11px] text-slate-400" dir="auto">
        {cap !== null
          ? t(
              `مجموع النقاط ${raw}، لكن الخبرة أقل من الحد الأدنى المطلوب فلا يتجاوز التقييم ${cap}.`,
              `Points add up to ${raw}, but experience is under the stated minimum, so the score is capped at ${cap}.`
            )
          : t(`مجموع النقاط = ${score} من 100.`, `Points add up to ${score} out of 100.`)}
      </p>
    </div>
  )
}

const BAND_STYLES: Record<string, string> = {
  strong: "border-emerald-500/40 text-emerald-300",
  good: "border-sky-500/40 text-sky-300",
  partial: "border-amber-500/40 text-amber-300",
  low: "border-slate-600 text-slate-400",
}

export function AiCandidateRecommendations({ isRtl, onViewProfile }: Props) {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  const jobsQuery = useCompanyJobs({ page_size: 100 })
  const jobs = useMemo(() => selectableJobs(jobsQuery.data?.jobs ?? []), [jobsQuery.data])

  const [jobId, setJobId] = useState<string>("")
  const [scope, setScope] = useState<CandidateScope>("all")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<CandidateRecommendations | null>(null)
  const [openingId, setOpeningId] = useState<number | null>(null)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const toggle = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const [profileNotice, setProfileNotice] = useState<string | null>(null)

  const run = async () => {
    if (!jobId || busy) return
    setBusy(true)
    setError(null)
    setProfileNotice(null)
    setResult(null)
    setExpanded(new Set())
    try {
      const res = await aiService.run(CANDIDATE_FEATURE, buildCandidateRequest(Number(jobId), scope), {
        language: isRtl ? "ar" : "en",
      })
      const parsed = parseCandidateRecommendations(res.data)
      if (!parsed) throw { code: "ai_error" }
      setResult(parsed)
    } catch (err) {
      setError(errorNotice((err as { code?: string } | null)?.code, isRtl))
    } finally {
      setBusy(false)
    }
  }

  const open = async (c: CandidateMatch) => {
    setOpeningId(c.candidateId)
    setProfileNotice(null)
    const ok = await onViewProfile(c.candidateId)
    if (!ok) {
      setProfileNotice(t("هذا الملف غير متاح لك حالياً بحسب إعدادات خصوصية المرشح.", "This profile is not available to you, based on the candidate's privacy settings."))
    }
    setOpeningId(null)
  }

  const statusText = result && result.status !== "ok" ? statusMessage(result.status, result.job?.title ?? "", isRtl) : ""

  return (
    <section
      data-testid="ai-candidates-panel"
      className="rounded-3xl border border-emerald-500/20 bg-[#090e1a] p-5 shadow-xl space-y-4"
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 rounded-xl bg-emerald-500/10 p-2 text-emerald-400">
          <Sparkles className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-base font-black text-white">{t("ترشيحات المرشحين بالذكاء الاصطناعي", "AI Candidate Recommendations")}</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            {t(
              "اختر إحدى وظائفك لنعرض لك أنسب المرشحين المتاحين لك، مع شرح سبب كل ترشيح.",
              "Pick one of your vacancies and see the best-matching candidates you are allowed to view, with the reasons for each match."
            )}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
        <div>
          <label htmlFor="ai-candidates-job" className="mb-1.5 block text-xs font-semibold text-slate-400">
            {t("الوظيفة:", "Vacancy:")}
          </label>
          <select
            id="ai-candidates-job"
            data-testid="ai-candidates-job"
            value={jobId}
            onChange={(e) => setJobId(e.target.value)}
            disabled={jobsQuery.isLoading}
            className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3.5 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
          >
            <option value="">
              {jobsQuery.isLoading
                ? t("جاري تحميل وظائفك...", "Loading your vacancies...")
                : jobs.length === 0
                  ? t("لا توجد وظائف منشورة بعد", "You have no vacancies yet")
                  : t("اختر وظيفة", "Select a vacancy")}
            </option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title}
                {j.town ? ` — ${j.town}` : ""}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ai-candidates-scope" className="mb-1.5 block text-xs font-semibold text-slate-400">
            {t("المرشحون:", "Candidates:")}
          </label>
          <select
            id="ai-candidates-scope"
            value={scope}
            onChange={(e) => setScope(e.target.value as CandidateScope)}
            className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3.5 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
          >
            <option value="all">{t("الجميع", "Everyone")}</option>
            <option value="applied">{t("المتقدمون لهذه الوظيفة", "Applied to this job")}</option>
            <option value="pool">{t("من بقية الكفاءات", "From the talent pool")}</option>
          </select>
        </div>
        <button
          type="button"
          data-testid="ai-candidates-run"
          onClick={run}
          disabled={!jobId || busy}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-black text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {busy ? t("جاري التحليل...", "Analysing...") : t("اعثر على مرشحين", "Find matching candidates")}
        </button>
      </div>

      <p className="flex items-start gap-1.5 text-[11px] text-slate-500">
        <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-500/70" />
        <span>
          {t(
            "تعتمد الترشيحات على المهارات والخبرة والمستوى التعليمي والمجال والمدينة فقط، وتحترم إعدادات خصوصية المرشحين. القرار النهائي للتوظيف لك وحدك.",
            "Recommendations use only skills, experience, education level, field and city, and respect each candidate's privacy settings. The final hiring decision is always yours."
          )}
        </span>
      </p>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300">
          <AlertCircle className="mt-px h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {profileNotice && (
        <div role="status" className="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-500/10 p-3 text-xs font-semibold text-amber-300">
          <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
          <span>{profileNotice}</span>
        </div>
      )}

      {result && statusText && (
        <div data-testid="ai-candidates-status" className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs font-semibold text-slate-300">
          {statusText}
        </div>
      )}

      {result?.status === "ok" && result.job && (
        <div data-testid="ai-candidates-results" className="space-y-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 text-xs text-slate-300">
            <div className="font-bold text-white">{result.job.title}</div>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-slate-400">
              {result.job.requiredSkills.length > 0 && (
                <span>
                  {t("المهارات المطلوبة: ", "Required skills: ")}
                  <bdi>{result.job.requiredSkills.join("، ")}</bdi>
                </span>
              )}
              {result.job.experience && (
                <span>
                  {t("الخبرة: ", "Experience: ")}
                  <bdi>{result.job.experience}</bdi>
                </span>
              )}
            </div>
            <div className="mt-1 text-slate-500">
              {countText(result.candidates.length, result.poolSize, isRtl)}
            </div>
          </div>

          <ol className="grid gap-3 lg:grid-cols-2">
            {result.candidates.map((c, i) => (
              <li
                key={c.candidateId}
                data-testid="ai-candidate-card"
                className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
              >
                <div className="flex items-start gap-3">
                  <div
                    aria-label={t(`نسبة التطابق ${c.score}%`, `Match ${c.score}%`)}
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 text-sm font-black ${BAND_STYLES[scoreBand(c.score)]}`}
                  >
                    {c.score}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-black text-white">
                        <span className="text-slate-500">{i + 1}. </span>
                        {c.name}
                      </h3>
                      {c.isVerified && <BadgeCheck className="h-4 w-4 text-emerald-400" aria-label={t("موثق", "Verified")} />}
                      {c.source === "applied" && (
                        <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                          {t("تقدّم لهذه الوظيفة", "Applied to this job")}
                        </span>
                      )}
                    </div>
                    {c.headline && <p className="truncate text-xs text-slate-400">{c.headline}</p>}
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      {c.city && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3" />
                          {c.city}
                        </span>
                      )}
                      {c.yearsOfExperience && (
                        <span className="inline-flex items-center gap-1">
                          <Briefcase className="h-3 w-3" />
                          <bdi>{c.yearsOfExperience}</bdi>
                        </span>
                      )}
                      {c.education && (
                        <span className="inline-flex items-center gap-1">
                          <GraduationCap className="h-3 w-3" />
                          {c.education}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {(c.matchedSkills.length > 0 || c.relatedSkills.length > 0 || c.missingSkills.length > 0) && (
                  <div className="flex flex-wrap gap-1.5">
                    {c.matchedSkills.map((s) => (
                      <span key={`m-${s}`} className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                        ✓ {s}
                      </span>
                    ))}
                    {c.relatedSkills.map((s) => (
                      <span key={`r-${s}`} className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                        ≈ {s}
                      </span>
                    ))}
                    {c.missingSkills.map((s) => (
                      <span key={`x-${s}`} className="rounded-full bg-slate-700/50 px-2 py-0.5 text-[10px] font-bold text-slate-400 line-through">
                        {s}
                      </span>
                    ))}
                  </div>
                )}

                {c.reasons.length > 0 && (
                  <div>
                    <p className="mb-1 text-[11px] font-bold text-slate-400">{t("لماذا هو مطابق:", "Why this match:")}</p>
                    <ul className="space-y-1">
                      {c.reasons.map((r) => (
                        <li key={r} className="flex items-start gap-1.5 text-xs text-slate-300">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          <span dir="auto">{r}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {c.cautions.length > 0 && (
                  <ul className="space-y-1">
                    {c.cautions.map((r) => (
                      <li key={r} className="flex items-start gap-1.5 text-xs text-amber-300/90">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span dir="auto">{r}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {c.factors.length > 0 && (
                  <div>
                    <button
                      type="button"
                      data-testid="ai-candidate-breakdown-toggle"
                      aria-expanded={expanded.has(c.candidateId)}
                      onClick={() => toggle(c.candidateId)}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 hover:text-emerald-200"
                    >
                      <ChevronDown className={`h-3.5 w-3.5 transition ${expanded.has(c.candidateId) ? "rotate-180" : ""}`} />
                      {expanded.has(c.candidateId) ? t("إخفاء تفاصيل التقييم", "Hide score breakdown") : t("كيف حُسب التقييم؟", "How was this score calculated?")}
                    </button>
                    {expanded.has(c.candidateId) && (
                      <div className="mt-2">
                        <ScoreBreakdown factors={c.factors} score={c.score} cap={c.scoreCap} isRtl={isRtl} />
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  data-testid="ai-candidate-view"
                  onClick={() => open(c)}
                  disabled={openingId === c.candidateId}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-200 transition hover:border-emerald-500 hover:text-emerald-300 disabled:opacity-60"
                >
                  {openingId === c.candidateId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
                  {t("عرض الملف الكامل", "View full profile")}
                </button>
              </li>
            ))}
          </ol>

          {result.criteria && (
            <details data-testid="ai-candidates-criteria" className="rounded-xl border border-slate-800 bg-slate-900/40 p-3 text-xs text-slate-300">
              <summary className="flex cursor-pointer items-center gap-1.5 font-bold text-slate-200">
                <Info className="h-3.5 w-3.5 text-emerald-400" />
                {t("كيف يعمل التطابق؟ (معايير التقييم)", "How does matching work? (scoring criteria)")}
              </summary>
              <ul className="mt-2 space-y-1.5">
                {result.criteria.items.map((i) => (
                  <li key={i.key} dir="auto">
                    <span className="font-bold text-slate-200">{i.label}</span>
                    <span className="text-slate-500"> · {t("الوزن الأساسي", "base weight")} {i.weight}</span>
                    <div className="text-slate-400">{i.description}</div>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-slate-500" dir="auto">
                {t(
                  "عندما لا تتوفر بيانات لمعيار ما في الملف أو الوظيفة يُستبعد من الحساب وتُعاد معايرة الأوزان الباقية.",
                  "When the profile or the vacancy has no data for a criterion, it is left out and the remaining weights are rescaled."
                )}
              </p>
              {result.criteria.note && (
                <p className="mt-1 text-slate-500" dir="auto">
                  {result.criteria.note}
                </p>
              )}
            </details>
          )}

          {result.notice && (
            <p data-testid="ai-candidates-notice" className="flex items-start gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" />
              <span>{result.notice}</span>
            </p>
          )}
        </div>
      )}
    </section>
  )
}
