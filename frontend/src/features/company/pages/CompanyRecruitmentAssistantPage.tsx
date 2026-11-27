/**
 * features/company/pages/CompanyRecruitmentAssistantPage.tsx
 *
 * AI Recruitment Assistant. The employer picks one of THEIR OWN vacancies; the page summarises the applications to that
 * vacancy (qualifications, matching and missing skills, things a person should double-check) and shows an explainable
 * SUGGESTED shortlist. It is read-only: there are no accept / reject / contact buttons here. The original application
 * opens through the existing, ownership-checked application screen, and every decision stays with the employer.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { ROUTES } from "@/config/routes"
import { useTranslation } from "@/i18n"
import { aiService } from "@/features/ai/services/ai.service"
import { companyService } from "../services/company.service"
import { EmployerCandidateModal } from "../components/EmployerCandidateModal"
import type { CompanyTalentDetail } from "../types/company.types"
import {
  DEFAULT_SHORTLIST,
  DEFAULT_THRESHOLD,
  DISCLAIMER,
  RECRUITMENT_FEATURE,
  buildAnalyze,
  buildVacancies,
  errorNotice,
  filterApplicants,
  parseAnalysis,
  parseVacancies,
  scoreBand,
  statusMessage,
  tierCounts,
  tierLabel,
  type ApplicantSummary,
  type RecruitmentAnalysis,
  type TierFilter,
  type VacancyOption,
} from "../services/recruitment-assistant.logic"
import { AlertCircle, AlertTriangle, BadgeCheck, Check, ChevronDown, ExternalLink, FileText, Info, Loader2, MapPin, ShieldAlert, Sparkles, UserCheck } from "lucide-react"

const BAND = { strong: "bg-emerald-500", good: "bg-sky-500", fair: "bg-amber-400", low: "bg-slate-500" }
const TIER_STYLE: Record<string, string> = {
  suggested: "bg-emerald-500/15 text-emerald-300",
  needs_review: "bg-amber-500/15 text-amber-300",
  lower_match: "bg-slate-600/30 text-slate-300",
  unavailable: "bg-rose-500/10 text-rose-300",
}
const FLAG_STYLE = { high: "text-rose-300", medium: "text-amber-300", low: "text-slate-400" }

export function CompanyRecruitmentAssistantPage() {
  const { isRTL } = useTranslation()
  const t = (ar: string, en: string) => (isRTL ? ar : en)
  const lang = isRTL ? "ar" : "en"

  const [vacancies, setVacancies] = useState<VacancyOption[]>([])
  const [jobId, setJobId] = useState("")
  const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD)
  const [size, setSize] = useState(DEFAULT_SHORTLIST)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<RecruitmentAnalysis | null>(null)
  const [filter, setFilter] = useState<TierFilter>("all")
  const [open, setOpen] = useState<number | null>(null)
  const [opening, setOpening] = useState<number | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)
  const [candidate, setCandidate] = useState<CompanyTalentDetail | null>(null)

  const call = useCallback(async (message: string) => (await aiService.run(RECRUITMENT_FEATURE, message, { language: lang })).data, [lang])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const list = parseVacancies(await call(buildVacancies()))
        if (alive && list) setVacancies(list)
      } catch (err) {
        if (alive) setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
      }
    })()
    return () => {
      alive = false
    }
  }, [call, isRTL])

  const run = async () => {
    if (!jobId || busy) return
    setBusy(true)
    setError(null)
    setData(null)
    setOpen(null)
    setFilter("all")
    try {
      const parsed = parseAnalysis(await call(buildAnalyze(Number(jobId), threshold, size)))
      if (!parsed) throw { code: "ai_error" }
      setData(parsed)
    } catch (err) {
      setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
    } finally {
      setBusy(false)
    }
  }

  // The original application opens through the existing endpoint, which checks company ownership again.
  const openOriginal = async (a: ApplicantSummary) => {
    setOpening(a.applicationId)
    setOpenError(null)
    try {
      const full = await companyService.getApplicationDetail(a.applicationId)
      if (!full?.candidate) throw new Error("none")
      setCandidate(full.candidate)
    } catch {
      setOpenError(t("تعذر فتح الطلب الأصلي. قد لا يكون متاحاً لك.", "Could not open the original application. It may not be available to you."))
    } finally {
      setOpening(null)
    }
  }

  const apps = data?.applications ?? []
  const counts = useMemo(() => tierCounts(apps), [apps])
  const shown = filterApplicants(apps, filter)
  const selectedJob = vacancies.find((v) => String(v.id) === jobId)

  const filters: TierFilter[] = ["all", "suggested", "needs_review", "lower_match", "unavailable"]
  const filterLabel = (f: TierFilter) => (f === "all" ? t("الكل", "All") : tierLabel(f, isRTL))

  return (
    <div className="space-y-6 pb-12" dir={isRTL ? "rtl" : "ltr"}>
      <div className="rounded-3xl border border-slate-800 bg-[#090e1a] p-6 shadow-xl">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
          <Sparkles className="h-3.5 w-3.5" />
          <span>{t("بالذكاء الاصطناعي", "AI-powered")}</span>
        </div>
        <h1 className="mt-2 text-xl font-black text-white sm:text-2xl">{t("مساعد التوظيف", "Recruitment Assistant")}</h1>
        <p className="mt-1 text-xs text-slate-400">{t("اختر إحدى وظائفك لتلخيص الطلبات وإبراز المطابقة وما يحتاج مراجعة، مع قائمة مرشحين مقترحة قابلة للتفسير.", "Pick one of your vacancies to summarise its applications, highlight the match and what needs a human look, with an explainable suggested shortlist.")}</p>
        <p data-testid="ra-disclaimer" className="mt-3 flex items-start gap-1.5 rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5 text-[11px] text-amber-200/90">
          <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>{data?.disclaimer || DISCLAIMER[lang]}</span>
        </p>
      </div>

      <section className="space-y-3 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <div>
            <label htmlFor="ra-job" className="mb-1 block text-[11px] font-semibold text-slate-400">
              {t("الوظيفة", "Vacancy")}
            </label>
            <select id="ra-job" data-testid="ra-job" value={jobId} onChange={(e) => setJobId(e.target.value)} className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none">
              <option value="">{vacancies.length ? t("اختر وظيفة", "Select a vacancy") : t("لا توجد وظائف بعد", "You have no vacancies yet")}</option>
              {vacancies.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title} — {t(`${v.applications} طلب`, `${v.applications} application${v.applications === 1 ? "" : "s"}`)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ra-threshold" className="mb-1 block text-[11px] font-semibold text-slate-400">
              {t("حد التطابق للاقتراح", "Suggestion threshold")}
            </label>
            <input id="ra-threshold" data-testid="ra-threshold" type="number" min={0} max={100} value={threshold} onChange={(e) => setThreshold(Number(e.target.value) || 0)} className="w-24 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none" />
          </div>
          <div>
            <label htmlFor="ra-size" className="mb-1 block text-[11px] font-semibold text-slate-400">
              {t("أقصى عدد", "Max suggestions")}
            </label>
            <input id="ra-size" data-testid="ra-size" type="number" min={1} max={15} value={size} onChange={(e) => setSize(Math.max(1, Math.min(15, Number(e.target.value) || 1)))} className="w-20 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none" />
          </div>
        </div>
        <button type="button" data-testid="ra-analyze" onClick={() => void run()} disabled={!jobId || busy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-black text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
          {t("لخّص الطلبات", "Summarise applications")}
        </button>
        {selectedJob && selectedJob.status && selectedJob.status !== "approved" && <p className="text-[11px] text-slate-500">{t(`حالة الوظيفة: ${selectedJob.status}`, `Vacancy status: ${selectedJob.status}`)}</p>}
      </section>

      {error && (
        <div role="alert" data-testid="ra-error" className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300">
          <AlertCircle className="mt-px h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {openError && (
        <div role="alert" data-testid="ra-open-error" className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-3 text-xs font-semibold text-amber-300">
          {openError}
        </div>
      )}

      {data && data.status !== "ok" && (
        <div data-testid="ra-status" className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs font-semibold text-slate-300">
          {statusMessage(data.status, isRTL)}
        </div>
      )}

      {data && data.status === "ok" && data.job && (
        <div data-testid="ra-result" className="space-y-5">
          <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-black text-white">
                {data.job.title} <span className="font-medium text-slate-500">· {data.job.town}</span>
              </h2>
              <Link to={`${ROUTES.COMPANY.APPLICATIONS}?job=${data.job.id}`} className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 hover:text-emerald-200">
                <ExternalLink className="h-3 w-3" />
                {t("فتح شاشة الطلبات لهذه الوظيفة", "Open the applications screen for this vacancy")}
              </Link>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {data.job.requirements.skills.map((s) => (
                <span key={s} className="rounded-full bg-sky-500/15 px-2 py-0.5 font-bold text-sky-300">
                  <bdi>{s}</bdi>
                </span>
              ))}
              {data.job.requirements.experience && <span className="rounded-full bg-slate-700/50 px-2 py-0.5 text-slate-300">{t("الخبرة: ", "Experience: ")}{data.job.requirements.experience}</span>}
              {data.job.requirements.education && <span className="rounded-full bg-slate-700/50 px-2 py-0.5 text-slate-300">{t("التعليم: ", "Education: ")}{data.job.requirements.education}</span>}
            </div>
            <p data-testid="ra-overview" className="text-[11px] text-slate-400">
              {t(`${data.overview.total} طلباً · ${data.overview.summarised} ملخّص · ${data.overview.suggested} مقترح · ${data.overview.needsReview} يحتاج مراجعة`, `${data.overview.total} applications · ${data.overview.summarised} summarised · ${data.overview.suggested} suggested · ${data.overview.needsReview} need review`)}
              {data.overview.teamApplications > 0 && <> · {t(`${data.overview.teamApplications} طلب فريق (لم يُلخَّص)`, `${data.overview.teamApplications} team application(s), not summarised`)}</>}
              {data.overview.truncated && <> · {t("عُرضت أول 200 فقط", "only the first 200 shown")}</>}
            </p>
            <div data-testid="ra-shortlist" className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3">
              <h3 className="flex items-center gap-1.5 text-xs font-black text-emerald-300">
                <UserCheck className="h-3.5 w-3.5" />
                {t("قائمة مقترحة (اقتراح فقط)", "Suggested shortlist (a suggestion only)")}
              </h3>
              <p dir="auto" className="mt-1 text-[11px] text-slate-400">
                {data.shortlist.rule}
              </p>
              {data.shortlist.applicationIds.length === 0 ? (
                <p className="mt-1 text-[11px] text-slate-400">{t("لا يوجد متقدم يستوفي الشروط حالياً. راجع الطلبات يدوياً.", "No applicant meets the rule right now. Review the applications yourself.")}</p>
              ) : (
                <ol className="mt-1.5 list-decimal space-y-0.5 ps-5 text-xs text-slate-200">
                  {data.shortlist.applicationIds.map((id) => {
                    const a = apps.find((x) => x.applicationId === id)
                    return a ? (
                      <li key={id}>
                        <bdi>{a.name}</bdi> <span className="text-slate-500">— {a.score}/100</span>
                      </li>
                    ) : null
                  })}
                </ol>
              )}
              <p dir="auto" className="mt-1.5 text-[11px] font-semibold text-amber-200/80">
                {data.employerControl}
              </p>
            </div>
          </section>

          <div role="tablist" className="flex flex-wrap gap-1.5">
            {filters.map((f) => (
              <button key={f} type="button" role="tab" aria-selected={filter === f} data-testid={`ra-filter-${f}`} onClick={() => setFilter(f)} className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${filter === f ? "bg-emerald-500 text-slate-950" : "border border-slate-700 text-slate-300 hover:border-emerald-500"}`}>
                {filterLabel(f)} ({counts[f]})
              </button>
            ))}
          </div>

          <ol className="grid gap-4 lg:grid-cols-2">
            {shown.map((a, i) => {
              const isOpen = open === a.applicationId
              return (
                <li key={a.applicationId} data-testid="ra-card" data-application={a.applicationId} className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="flex flex-wrap items-center gap-2 text-sm font-black text-white">
                        <span className="text-slate-500">{i + 1}.</span>
                        {a.unavailable ? t("حساب غير متاح", "Account unavailable") : <bdi>{a.name}</bdi>}
                        {a.isVerified && <BadgeCheck className="h-4 w-4 text-emerald-400" aria-label={t("موثق", "Verified")} />}
                      </h3>
                      {!a.unavailable && a.headline && <p className="truncate text-xs text-slate-400">{a.headline}</p>}
                      {!a.unavailable && a.city && (
                        <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
                          <MapPin className="h-3 w-3" />
                          {a.city}
                        </p>
                      )}
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${TIER_STYLE[a.tier]}`}>{tierLabel(a.tier, isRTL)}</span>
                  </div>

                  {a.score !== null && (
                    <div className="flex items-center gap-2">
                      <div role="progressbar" aria-label={t("درجة التطابق", "Match score")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={a.score} className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800">
                        <div className={`h-full rounded-full ${BAND[scoreBand(a.score)]}`} style={{ width: `${a.score}%` }} />
                      </div>
                      <span className="text-[11px] font-bold tabular-nums text-slate-300" dir="ltr">
                        {a.score}/100
                      </span>
                    </div>
                  )}

                  <p dir="auto" data-testid="ra-summary" className="text-xs text-slate-300">
                    {a.summary}
                  </p>

                  {!a.unavailable && (a.matchedSkills.length > 0 || a.relatedSkills.length > 0 || a.missingSkills.length > 0) && (
                    <div className="flex flex-wrap gap-1.5">
                      {a.matchedSkills.map((s) => (
                        <span key={`m-${s}`} className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                          ✓ <bdi>{s}</bdi>
                        </span>
                      ))}
                      {a.relatedSkills.map((s) => (
                        <span key={`r-${s}`} className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                          ≈ <bdi>{s}</bdi>
                        </span>
                      ))}
                      {a.missingSkills.map((s) => (
                        <span key={`x-${s}`} className="rounded-full bg-slate-700/50 px-2 py-0.5 text-[10px] font-bold text-slate-400 line-through">
                          <bdi>{s}</bdi>
                        </span>
                      ))}
                    </div>
                  )}

                  {a.reviewFlags.length > 0 && (
                    <div data-testid="ra-flags">
                      <p className="mb-1 text-[11px] font-bold text-slate-400">{t("يحتاج نظرة بشرية:", "Needs a human look:")}</p>
                      <ul dir="auto" className="space-y-1">
                        {a.reviewFlags.map((f) => (
                          <li key={f.code} data-flag={f.code} className={`flex gap-1.5 text-[11px] ${FLAG_STYLE[f.severity]}`}>
                            {f.severity === "high" ? <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> : <Info className="mt-0.5 h-3 w-3 shrink-0" />}
                            <span>{f.text}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {a.note && (
                    <p dir="auto" className="rounded-md bg-slate-950/50 px-2 py-1 text-[11px] text-slate-400">
                      <FileText className="me-1 inline h-3 w-3" />
                      {t("ملاحظة المتقدم: ", "Applicant's note: ")}“{a.note}”
                    </p>
                  )}

                  {!a.unavailable && a.factors.length > 0 && (
                    <div>
                      <button type="button" aria-expanded={isOpen} data-testid="ra-why" onClick={() => setOpen(isOpen ? null : a.applicationId)} className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 hover:text-emerald-200">
                        <ChevronDown className={`h-3.5 w-3.5 transition ${isOpen ? "rotate-180" : ""}`} />
                        {isOpen ? t("إخفاء سبب الدرجة", "Hide why this score") : t("لماذا هذه الدرجة؟", "Why this score?")}
                      </button>
                      {isOpen && (
                        <div className="mt-2 space-y-2 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
                          {a.factors.map((f) => (
                            <div key={f.key}>
                              <div className="flex justify-between gap-2 text-[11px]">
                                <b className="text-slate-200">{f.label}</b>
                                <span className="tabular-nums text-slate-400" dir="ltr">
                                  {f.status === "not_scored" ? t("غير محسوب", "not scored") : `${f.points} / ${f.weight}`}
                                </span>
                              </div>
                              <div role="progressbar" aria-label={f.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={f.fit ?? 0} className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                                <div className="h-full rounded-full bg-emerald-500" style={{ width: `${f.fit ?? 0}%` }} />
                              </div>
                              <p dir="auto" className="mt-0.5 text-[11px] text-slate-500">
                                {f.detail}
                              </p>
                            </div>
                          ))}
                          {a.scoreCap !== null && <p className="text-[11px] text-amber-300">{t(`الدرجة محدودة بـ ${a.scoreCap} لأن الخبرة أقل من الحد الأدنى المذكور.`, `The score is capped at ${a.scoreCap} because experience is under the stated minimum.`)}</p>}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button type="button" data-testid="ra-open" onClick={() => void openOriginal(a)} disabled={opening === a.applicationId} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-200 transition hover:border-emerald-500 hover:text-emerald-300 disabled:opacity-60">
                      {opening === a.applicationId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
                      {t("فتح الطلب الأصلي", "Open original application")}
                    </button>
                  </div>
                </li>
              )
            })}
          </ol>
          {shown.length === 0 && <p className="text-xs text-slate-500">{t("لا توجد طلبات في هذه الفئة.", "No applications in this group.")}</p>}

          {data.criteria && (
            <details className="rounded-xl border border-slate-800 bg-slate-900/40 p-3 text-xs text-slate-300">
              <summary className="cursor-pointer font-bold text-slate-200">
                <Check className="me-1 inline h-3.5 w-3.5 text-emerald-400" />
                {t("كيف يُحسب التطابق؟", "How is the match calculated?")}
              </summary>
              <ul dir="auto" className="mt-2 space-y-1">
                {data.criteria.items.map((c) => (
                  <li key={c.key}>
                    <b>{c.label}</b> · {t("الوزن", "weight")} {c.weight}: <span className="text-slate-400">{c.description}</span>
                  </li>
                ))}
              </ul>
              <p dir="auto" className="mt-2 text-slate-500">
                {data.criteria.note}
              </p>
            </details>
          )}
        </div>
      )}

      <EmployerCandidateModal isOpen={Boolean(candidate)} onClose={() => setCandidate(null)} candidate={candidate} isRtl={isRTL} />
    </div>
  )
}
