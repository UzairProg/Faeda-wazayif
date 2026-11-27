/**
 * features/candidate/pages/CandidateSkillGapPage.tsx
 *
 * AI Skill Gap Analysis. The candidate's profile skills are compared with a target career or a REAL published FAEDA
 * vacancy (whose own requirements are used). The page shows matching and missing skills grouped by importance, practical
 * learning directions and a personalised roadmap. Skills can be edited to try "what if I learn this?"; nothing is saved
 * to the profile unless the candidate presses "Save to my profile". The analysis is learning guidance only: completing
 * the roadmap does not guarantee an interview or a job.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { useTranslation } from "@/i18n"
import { aiService } from "@/features/ai/services/ai.service"
import { useCandidateJobs } from "../hooks/useCandidateJobs"
import { useCandidateProfile } from "../hooks/useCandidateProfile"
import {
  DISCLAIMER,
  IMPORTANCE_ORDER,
  SKILL_CHARS,
  SKILL_GAP_FEATURE,
  addSkill,
  buildAnalyze,
  buildCareers,
  errorNotice,
  formatWeeks,
  matchBand,
  parseCareers,
  parseSkillGap,
  removeSkill,
  sameSkills,
  statusMessage,
  type CareerOption,
  type Gap,
  type GapStatus,
  type GapTarget,
  type Importance,
  type SkillGapAnalysis,
} from "../services/skill-gap.logic"
import { AlertCircle, ArrowDown, Check, Clock, Loader2, Plus, Route, Save, ShieldAlert, Sparkles, Target, Wrench, X } from "lucide-react"

const BAND = { high: { ring: "border-emerald-400", text: "text-emerald-300" }, mid: { ring: "border-amber-400", text: "text-amber-300" }, low: { ring: "border-rose-400", text: "text-rose-300" } }
const IMP: Record<Importance, { box: string; badge: string }> = {
  essential: { box: "border-rose-500/25 bg-rose-500/5", badge: "bg-rose-500/15 text-rose-300" },
  important: { box: "border-amber-500/25 bg-amber-500/5", badge: "bg-amber-500/15 text-amber-300" },
  nice: { box: "border-slate-700 bg-slate-900/50", badge: "bg-slate-600/30 text-slate-300" },
}

export function CandidateSkillGapPage() {
  const { isRTL } = useTranslation()
  const t = (ar: string, en: string) => (isRTL ? ar : en)
  const lang = isRTL ? "ar" : "en"

  const [careers, setCareers] = useState<CareerOption[]>([])
  const [kind, setKind] = useState<"career" | "vacancy">("career")
  const [careerKey, setCareerKey] = useState("")
  const [jobId, setJobId] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<GapStatus | null>(null)
  const [analysis, setAnalysis] = useState<SkillGapAnalysis | null>(null)
  const [skills, setSkills] = useState<string[]>([])
  const [newSkill, setNewSkill] = useState("")
  const [saved, setSaved] = useState<string | null>(null)
  const [searchParams] = useSearchParams()

  const { jobs } = useCandidateJobs({ page: 1, page_size: 50 })
  const { updateSkills } = useCandidateProfile()
  const jobOptions = useMemo(() => jobs.slice(0, 50), [jobs])

  const call = useCallback(async (message: string) => (await aiService.run(SKILL_GAP_FEATURE, message, { language: lang })).data, [lang])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const list = parseCareers(await call(buildCareers()))
        if (alive && list) {
          setCareers(list)
          const wanted = searchParams.get("career") // arriving from Career Guidance: open that direction straight away
          const chosen = wanted && list.some((c) => c.key === wanted) ? wanted : ""
          setCareerKey((k) => chosen || k || list[0].key)
          if (chosen) void run(null, { type: "career", key: chosen })
        }
      } catch (err) {
        if (alive) setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
      }
    })()
    return () => {
      alive = false
    }
  }, [call, isRTL])

  const target = (): GapTarget | null => (kind === "career" ? (careerKey ? { type: "career", key: careerKey } : null) : jobId ? { type: "vacancy", jobId: Number(jobId) } : null)

  const run = async (override: string[] | null, forced?: GapTarget) => {
    const tg = forced ?? target()
    if (!tg || busy) return
    setBusy(true)
    setError(null)
    setSaved(null)
    try {
      const parsed = parseSkillGap(await call(buildAnalyze(tg, override)))
      if (!parsed) throw { code: "ai_error" }
      setStatus(parsed.status)
      setAnalysis(parsed.analysis)
      if (parsed.analysis) setSkills(parsed.analysis.currentSkills)
    } catch (err) {
      setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
    } finally {
      setBusy(false)
    }
  }

  const iKnowThis = (g: Gap) => {
    const next = addSkill(skills, g.suggestedSkill)
    setSkills(next)
    void run(next)
  }
  const add = () => {
    if (!newSkill.trim()) return
    setSkills((s) => addSkill(s, newSkill))
    setNewSkill("")
  }
  const saveToProfile = async () => {
    try {
      await updateSkills.mutateAsync({ skills })
      await run(null) // re-read the profile so the page shows exactly what was saved
      setSaved(t("تم حفظ المهارات في ملفك الشخصي.", "Your skills were saved to your profile."))
    } catch {
      setSaved(null)
      setError(errorNotice(undefined, isRTL))
    }
  }

  const dirty = analysis ? !sameSkills(skills, analysis.currentSkills) : false
  const profileDiffers = analysis ? !sameSkills(skills, analysis.profileSkills) : false
  const band = analysis ? BAND[matchBand(analysis.summary.matchPercent)] : BAND.low
  const canRun = kind === "career" ? Boolean(careerKey) : Boolean(jobId)

  return (
    <div className="space-y-6 pb-12" dir={isRTL ? "rtl" : "ltr"}>
      <div className="rounded-3xl border border-slate-800/80 bg-gradient-to-br from-[#0c1322]/90 via-[#0a101d]/90 to-[#070b14]/90 p-6 shadow-xl sm:p-8">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
          <Sparkles className="h-3.5 w-3.5" />
          <span>{t("بالذكاء الاصطناعي", "AI-powered")}</span>
        </div>
        <h1 className="mt-2 font-heading text-xl font-extrabold text-white sm:text-2xl">{t("تحليل فجوة المهارات", "Skill Gap Analysis")}</h1>
        <p className="mt-1 text-xs text-slate-400 sm:text-sm">{t("قارن مهاراتك بمسار مهني أو بوظيفة حقيقية واحصل على خارطة تعلم مخصصة لك.", "Compare your skills with a career or a real vacancy and get a personalised learning roadmap.")}</p>
        <p data-testid="sg-disclaimer" className="mt-3 flex items-start gap-1.5 rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5 text-[11px] text-amber-200/90">
          <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>{DISCLAIMER[lang]}</span>
        </p>
      </div>

      <section className="space-y-3 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl">
        <div role="tablist" className="inline-flex rounded-xl border border-slate-800 p-1 text-xs font-bold">
          {(["career", "vacancy"] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} data-testid={`sg-kind-${k}`} onClick={() => setKind(k)} className={`rounded-lg px-3 py-1.5 transition ${kind === k ? "bg-emerald-500 text-slate-950" : "text-slate-400 hover:text-white"}`}>
              {k === "career" ? t("مسار مهني", "Target career") : t("وظيفة حقيقية في فائدة", "Real FAEDA vacancy")}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          {kind === "career" ? (
            <div>
              <label htmlFor="sg-career" className="mb-1 block text-[11px] font-semibold text-slate-400">
                {t("المسار المهني المستهدف", "Target career")}
              </label>
              <select id="sg-career" data-testid="sg-career" value={careerKey} onChange={(e) => setCareerKey(e.target.value)} className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none">
                {careers.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
              {careers.find((c) => c.key === careerKey)?.summary && <p className="mt-1 text-[11px] text-slate-500">{careers.find((c) => c.key === careerKey)?.summary}</p>}
            </div>
          ) : (
            <div>
              <label htmlFor="sg-job" className="mb-1 block text-[11px] font-semibold text-slate-400">
                {t("اختر وظيفة منشورة (تُستخدم متطلباتها الفعلية)", "Pick a published vacancy (its real requirements are used)")}
              </label>
              <select id="sg-job" data-testid="sg-job" value={jobId} onChange={(e) => setJobId(e.target.value)} className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none">
                <option value="">{t("— اختر وظيفة —", "— Select a vacancy —")}</option>
                {jobOptions.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button type="button" data-testid="sg-analyze" onClick={() => void run(null)} disabled={busy || !canRun} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-black text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Target className="h-4 w-4" />}
            {t("حلّل مهاراتي", "Analyse my skills")}
          </button>
        </div>
      </section>

      {error && (
        <div role="alert" data-testid="sg-error" className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300">
          <AlertCircle className="mt-px h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {status && status !== "ok" && (
        <div data-testid="sg-status" className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs font-semibold text-slate-300">
          {statusMessage(status, isRTL)}
        </div>
      )}

      {analysis && (
        <div data-testid="sg-result" className="space-y-5">
          <section className="flex flex-col gap-4 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl sm:flex-row sm:items-center">
            <div data-testid="sg-score" dir="ltr" aria-label={t(`تغطية المهارات ${analysis.summary.matchPercent}%`, `Skills coverage ${analysis.summary.matchPercent}%`)} className={`flex h-24 w-24 shrink-0 flex-col items-center justify-center self-center rounded-full border-4 ${band.ring}`}>
              <span className={`text-3xl font-black tabular-nums ${band.text}`}>{analysis.summary.matchPercent}%</span>
              <span className="text-[9px] text-slate-500">{t("تغطية المهارات", "skills coverage")}</span>
            </div>
            <div className="flex-1 space-y-1.5">
              <h2 className="text-lg font-black text-white">
                {analysis.target.label}
                {analysis.target.type === "vacancy" && <span className="ms-2 rounded-full bg-sky-500/15 px-2 py-0.5 align-middle text-[10px] font-bold text-sky-300">{t("وظيفة حقيقية", "Real vacancy")}</span>}
              </h2>
              {analysis.target.company && (
                <p className="text-xs text-slate-400">
                  {analysis.target.company}
                  {analysis.target.town ? ` · ${analysis.target.town}` : ""}
                  {analysis.target.experience ? ` · ${analysis.target.experience}` : ""}
                </p>
              )}
              <p className="text-xs text-slate-300">{analysis.summary.label}</p>
              <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                {IMPORTANCE_ORDER.map((k) => (
                  <span key={k} className={`rounded-full px-2 py-0.5 font-bold ${IMP[k].badge}`}>
                    {analysis.importanceLabels[k]}: {analysis.summary.counts[k].have}/{analysis.summary.counts[k].total}
                  </span>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">{analysis.explanation}</p>
            </div>
          </section>

          <section data-testid="sg-skills" className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <h3 className="text-sm font-black text-white">{t("مهاراتك", "Your skills")}</h3>
            <p className="mt-0.5 text-[11px] text-slate-500">{analysis.usedOverride ? t("تعرض هذه القائمة تعديلاتك التجريبية.", "This list shows your what-if edits.") : t("هذه مهارات ملفك الشخصي.", "These are the skills on your profile.")}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {skills.length === 0 && <span className="text-[11px] text-slate-500">{t("لا توجد مهارات بعد.", "No skills yet.")}</span>}
              {skills.map((s) => (
                <span key={s} data-testid="sg-skill-chip" className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
                  <bdi>{s}</bdi>
                  <button type="button" onClick={() => setSkills((l) => removeSkill(l, s))} aria-label={t(`إزالة ${s}`, `Remove ${s}`)} className="rounded-full p-0.5 hover:bg-emerald-500/20">
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <input data-testid="sg-new-skill" value={newSkill} maxLength={SKILL_CHARS} dir="auto" onChange={(e) => setNewSkill(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} placeholder={t("أضف مهارة", "Add a skill")} className="min-w-[10rem] flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none" />
              <button type="button" onClick={add} disabled={!newSkill.trim()} className="inline-flex items-center gap-1 rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-200 hover:border-emerald-500 disabled:opacity-50">
                <Plus className="h-3.5 w-3.5" />
                {t("إضافة", "Add")}
              </button>
              <button type="button" data-testid="sg-reanalyze" onClick={() => void run(skills)} disabled={busy || !dirty} className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400 disabled:opacity-50">
                <Sparkles className="h-3.5 w-3.5" />
                {t("أعد التحليل بهذه المهارات", "Re-analyse with these skills")}
              </button>
              <button type="button" data-testid="sg-save" onClick={() => void saveToProfile()} disabled={updateSkills.isPending || !profileDiffers} className="inline-flex items-center gap-1 rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-200 hover:border-emerald-500 disabled:opacity-50">
                {updateSkills.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                {t("حفظ في ملفي الشخصي", "Save to my profile")}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">{t("الحفظ يستبدل قائمة مهارات ملفك بالقائمة أعلاه. التعديل التجريبي وحده لا يغيّر ملفك.", "Saving replaces your profile's skills with the list above. A what-if edit alone never changes your profile.")}</p>
            {saved && (
              <p role="status" data-testid="sg-saved" className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-emerald-300">
                <Check className="h-3.5 w-3.5" />
                {saved}
              </p>
            )}
          </section>

          {analysis.matched.length > 0 && (
            <section data-testid="sg-matched" className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4">
              <h3 className="text-sm font-black text-emerald-300">{t("مهارات مطابقة", "Matching skills")}</h3>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {analysis.matched.map((m) => (
                  <span key={m.key} className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
                    <Check className="h-3 w-3" />
                    <bdi>{m.label}</bdi>
                    <span className="font-medium opacity-70">· {analysis.importanceLabels[m.importance]}</span>
                  </span>
                ))}
              </div>
            </section>
          )}

          <section data-testid="sg-gaps" className="space-y-3">
            <h3 className="text-sm font-black text-white">{t("الفجوات حسب الأهمية", "Gaps by importance")}</h3>
            {IMPORTANCE_ORDER.map((k) => {
              const list = analysis.gaps[k]
              if (list.length === 0) return null
              return (
                <div key={k} data-testid={`sg-gaps-${k}`} className={`rounded-2xl border p-4 ${IMP[k].box}`}>
                  <h4 className="flex items-center gap-2 text-xs font-black text-white">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] ${IMP[k].badge}`}>{analysis.importanceLabels[k]}</span>
                    {t(`${list.length} مهارات ناقصة`, `${list.length} missing`)}
                  </h4>
                  <ul className="mt-3 grid gap-3 md:grid-cols-2">
                    {list.map((g) => (
                      <li key={g.key} data-testid="sg-gap" className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <b dir="auto" className="text-white">
                            {g.label}
                          </b>
                          {g.partial && <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-300">{t("مغطاة جزئياً", "Partly covered")}</span>}
                        </div>
                        <p dir="auto" className="text-[11px] text-slate-500">
                          {g.why}
                        </p>
                        {g.note && (
                          <p dir="auto" className="text-[11px] text-sky-300/90">
                            {g.note}
                          </p>
                        )}
                        <ul dir="auto" className="list-disc space-y-0.5 ps-4 text-[11px] text-slate-300">
                          {g.learn.map((l) => (
                            <li key={l}>{l}</li>
                          ))}
                        </ul>
                        <p dir="auto" className="rounded-md bg-slate-900/70 px-2 py-1 text-[11px] text-slate-400">
                          <Wrench className="me-1 inline h-3 w-3" />
                          {g.practice}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                            <Clock className="h-3 w-3" />
                            {formatWeeks(g.weeks, isRTL)}
                          </span>
                          <button type="button" data-testid="sg-i-know" onClick={() => iKnowThis(g)} disabled={busy} className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] font-bold text-slate-200 hover:border-emerald-500 disabled:opacity-50">
                            {t("أعرف هذه المهارة", "I already know this")}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
            {IMPORTANCE_ORDER.every((k) => analysis.gaps[k].length === 0) && <p className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-emerald-300">{t("لا توجد فجوات ظاهرة بحسب قائمتك الحالية. استمر في بناء مشاريع تثبت هذه المهارات.", "No gaps found for your current list. Keep building projects that show these skills.")}</p>}
          </section>

          {analysis.roadmap.phases.length > 0 && (
            <section data-testid="sg-roadmap" className="space-y-3 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-black text-white">
                  <Route className="h-4 w-4 text-emerald-400" />
                  {t("خارطة التعلم الخاصة بك", "Your learning roadmap")}
                </h3>
                <span data-testid="sg-total-weeks" className="text-[11px] font-bold text-slate-300">
                  {t("الوقت التقديري الإجمالي: ", "Estimated total: ")}
                  {formatWeeks(analysis.roadmap.totalWeeks, isRTL)}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">{analysis.roadmap.note}</p>
              <ol className="space-y-4">
                {analysis.roadmap.phases.map((p) => (
                  <li key={p.number} data-testid="sg-phase" className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 dir="auto" className="text-xs font-black text-emerald-300">
                          {p.title}
                        </h4>
                        <p dir="auto" className="text-[11px] text-slate-500">
                          {p.goal}
                        </p>
                      </div>
                      <span className="text-[11px] text-slate-400">{formatWeeks(p.weeks, isRTL)}</span>
                    </div>
                    <ol className="space-y-2">
                      {p.steps.map((s) => (
                        <li key={s.key} data-testid="sg-step" className="flex gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-[11px] font-black text-emerald-300">{s.order}</span>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <b dir="auto" className="text-white">
                                {s.skill}
                              </b>
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${IMP[s.importance].badge}`}>{analysis.importanceLabels[s.importance]}</span>
                              <span className="text-[11px] text-slate-500">{formatWeeks(s.weeks, isRTL)}</span>
                            </div>
                            {s.after.length > 0 && (
                              <p dir="auto" className="flex items-center gap-1 text-[11px] text-slate-500">
                                <ArrowDown className="h-3 w-3" />
                                {t("بعد: ", "After: ")}
                                {s.after.join("، ")}
                              </p>
                            )}
                            {s.buildsOn.length > 0 && (
                              <p dir="auto" className="text-[11px] text-sky-300/90">
                                {t("يبني على ما تعرفه: ", "Builds on what you know: ")}
                                {s.buildsOn.join("، ")}
                              </p>
                            )}
                            {s.note && (
                              <p dir="auto" className="text-[11px] text-sky-300/90">
                                {s.note}
                              </p>
                            )}
                            <ul dir="auto" className="list-disc space-y-0.5 ps-4 text-[11px] text-slate-300">
                              {s.learn.map((l) => (
                                <li key={l}>{l}</li>
                              ))}
                            </ul>
                            <p dir="auto" className="text-[11px] text-slate-400">
                              <Wrench className="me-1 inline h-3 w-3" />
                              {s.practice}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ol>
                    <p dir="auto" className="text-[11px] font-semibold text-slate-400">
                      {p.milestone}
                    </p>
                  </li>
                ))}
              </ol>
              {analysis.roadmap.capstone && (
                <div data-testid="sg-capstone" className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-emerald-100">
                  <b>{t("مشروع ختامي مقترح: ", "Suggested capstone project: ")}</b>
                  {analysis.roadmap.capstone}
                </div>
              )}
              <p data-testid="sg-roadmap-disclaimer" className="flex items-start gap-1.5 text-[11px] text-amber-200/80">
                <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" />
                <span dir="auto">{analysis.roadmap.disclaimer || DISCLAIMER[lang]}</span>
              </p>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
