/**
 * features/candidate/pages/CandidateCareerGuidancePage.tsx
 *
 * AI Career Guidance. From the candidate's profile (skills, education, experience level) plus optional interests and
 * a career goal, the page suggests career directions as interactive cards: why each may be relevant, skills worth
 * developing, practical next steps and REAL published vacancies in that direction. Other directions can be explored
 * on demand. Incomplete profiles are handled, and everything is presented as a suggestion, never a guarantee.
 */
import { useCallback, useEffect, useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { ROUTES } from "@/config/routes"
import { useTranslation } from "@/i18n"
import { aiService } from "@/features/ai/services/ai.service"
import { addSkill, removeSkill, sameSkills } from "../services/skill-gap.logic"
import {
  CAREER_GUIDANCE_FEATURE,
  DISCLAIMER,
  TEXT_MAX,
  buildExplore,
  buildGuide,
  errorNotice,
  fitTone,
  formatWeeks,
  parseExplore,
  parseGuidance,
  type Direction,
  type Guidance,
} from "../services/career-guidance.logic"
import { AlertCircle, Briefcase, Check, ChevronDown, Compass, Info, Loader2, MapPin, Plus, RefreshCw, Route, ShieldAlert, Sparkles, UserCog, Wrench, X } from "lucide-react"

const TONE: Record<string, { bar: string; badge: string }> = {
  strong: { bar: "bg-emerald-500", badge: "bg-emerald-500/15 text-emerald-300" },
  good: { bar: "bg-sky-500", badge: "bg-sky-500/15 text-sky-300" },
  explore: { bar: "bg-amber-400", badge: "bg-amber-500/15 text-amber-300" },
  stretch: { bar: "bg-slate-500", badge: "bg-slate-600/30 text-slate-300" },
}

export function CandidateCareerGuidancePage() {
  const { isRTL } = useTranslation()
  const t = (ar: string, en: string) => (isRTL ? ar : en)
  const lang = isRTL ? "ar" : "en"
  const navigate = useNavigate()

  const [interests, setInterests] = useState("")
  const [goal, setGoal] = useState("")
  const [skills, setSkills] = useState<string[]>([])
  const [newSkill, setNewSkill] = useState("")
  const [data, setData] = useState<Guidance | null>(null)
  const [extra, setExtra] = useState<Record<string, Direction>>({})
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [loadingKey, setLoadingKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const call = useCallback(async (message: string) => (await aiService.run(CAREER_GUIDANCE_FEATURE, message, { language: lang })).data, [lang])

  const run = useCallback(
    async (override: string[] | null) => {
      setBusy(true)
      setError(null)
      try {
        const parsed = parseGuidance(await call(buildGuide({ skills: override, interests, goal })))
        if (!parsed) throw { code: "ai_error" }
        setData(parsed)
        setExtra({})
        setSkills(parsed.inputs.skills)
        setOpen(parsed.directions[0]?.key ?? null)
      } catch (err) {
        setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
      } finally {
        setBusy(false)
      }
    },
    [call, interests, goal, isRTL]
  )

  useEffect(() => {
    void run(null) // first look: straight from the profile
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang])

  const explore = async (key: string) => {
    if (extra[key]) {
      setOpen(open === key ? null : key)
      return
    }
    setLoadingKey(key)
    setError(null)
    try {
      const d = parseExplore(await call(buildExplore(key, { skills: data?.inputs.usedOverride ? skills : null, interests, goal })))
      if (!d) throw { code: "ai_error" }
      setExtra((prev) => ({ ...prev, [key]: d }))
      setOpen(key)
    } catch (err) {
      setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
    } finally {
      setLoadingKey(null)
    }
  }

  const add = () => {
    if (!newSkill.trim()) return
    setSkills((s) => addSkill(s, newSkill))
    setNewSkill("")
  }
  const dirty = data ? !sameSkills(skills, data.inputs.skills) : false

  const card = (d: Direction, rank?: number) => {
    const tone = TONE[fitTone(d.score)]
    const isOpen = open === d.key
    return (
      <article key={d.key} data-testid="cg-card" data-career={d.key} className="rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl">
        <button type="button" data-testid="cg-card-toggle" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : d.key)} className="flex w-full items-start gap-3 text-start">
          {rank !== undefined && <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-sm font-black text-emerald-300">{rank}</span>}
          <span className="min-w-0 flex-1 space-y-1.5">
            <span className="flex flex-wrap items-center gap-2">
              <span dir="auto" className="text-base font-black text-white">
                {d.label}
              </span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${tone.badge}`}>{d.fit}</span>
            </span>
            <span dir="auto" className="block text-xs text-slate-400">
              {d.summary}
            </span>
            <span className="flex items-center gap-2">
              <span role="progressbar" aria-label={t("مدى الملاءمة", "Relevance")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={d.score} className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800">
                <span className={`block h-full rounded-full ${tone.bar}`} style={{ width: `${d.score}%` }} />
              </span>
              <span className="text-[11px] font-bold tabular-nums text-slate-300" dir="ltr">
                {d.score}/100
              </span>
            </span>
            <span className="block text-[10px] text-slate-500">{t("الملاءمة تقيس تطابق هذا المسار مع ما شاركته، وليست فرصة الحصول على وظيفة.", "Relevance measures how well this direction fits what you shared, not your chance of getting a job.")}</span>
          </span>
          <ChevronDown className={`mt-1 h-4 w-4 shrink-0 text-slate-500 transition ${isOpen ? "rotate-180" : ""}`} />
        </button>

        <ul dir="auto" className="mt-3 space-y-1">
          {d.why.slice(0, isOpen ? 5 : 2).map((w) => (
            <li key={w} className="flex gap-1.5 text-xs text-slate-300">
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>{w}</span>
            </li>
          ))}
        </ul>
        {d.matchedSkills.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {d.matchedSkills.map((s) => (
              <span key={s} className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                ✓ <bdi>{s}</bdi>
              </span>
            ))}
            {d.partlyMatched.map((s) => (
              <span key={s} className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                ≈ <bdi>{s}</bdi>
              </span>
            ))}
          </div>
        )}
        {d.detailed && !isOpen && (
          <p className="mt-2 flex items-center gap-1 text-[11px] text-slate-500">
            <Briefcase className="h-3 w-3" />
            {t(`${d.vacancyCount} وظيفة منشورة مرتبطة`, `${d.vacancyCount} related published vacanc${d.vacancyCount === 1 ? "y" : "ies"}`)}
          </p>
        )}

        {isOpen && d.detailed && (
          <div data-testid="cg-detail" className="mt-4 space-y-4 border-t border-slate-800 pt-4">
            <div>
              <h4 className="text-xs font-black text-white">{t("لماذا هذه الدرجة؟", "How this relevance was worked out")}</h4>
              <ul className="mt-2 space-y-2">
                {d.factors.map((f) => (
                  <li key={f.key} data-testid={`cg-factor-${f.key}`}>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-slate-200">{f.label}</span>
                      <span className="tabular-nums text-slate-400" dir="ltr">
                        {f.fit === null ? t("غير محسوب", "not scored") : `${f.fit}/100 · ${f.weight}%`}
                      </span>
                    </div>
                    <div role="progressbar" aria-label={f.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={f.fit ?? 0} className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div className={`h-full rounded-full ${f.fit === null ? "bg-slate-700" : "bg-emerald-500"}`} style={{ width: `${f.fit ?? 0}%` }} />
                    </div>
                    <p dir="auto" className="mt-0.5 text-[11px] text-slate-500">
                      {f.detail}
                    </p>
                  </li>
                ))}
              </ul>
            </div>

            {d.skillsToDevelop.length > 0 && (
              <div data-testid="cg-develop">
                <h4 className="text-xs font-black text-white">{t("مهارات مفيدة لتطويرها", "Useful skills to develop")}</h4>
                <ul className="mt-2 grid gap-2 md:grid-cols-2">
                  {d.skillsToDevelop.map((g) => (
                    <li key={g.label} className="space-y-1 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs">
                      <b dir="auto" className="text-white">
                        {g.label}
                      </b>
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
                      <p dir="auto" className="text-[11px] text-slate-400">
                        <Wrench className="me-1 inline h-3 w-3" />
                        {g.practice}
                      </p>
                      <p className="text-[11px] text-slate-500">{formatWeeks(g.weeks, isRTL)}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {d.nextSteps.length > 0 && (
              <div data-testid="cg-steps">
                <h4 className="text-xs font-black text-white">{t("خطوات عملية تالية", "Practical next steps")}</h4>
                <ol dir="auto" className="mt-2 list-decimal space-y-1 ps-5 text-xs text-slate-300">
                  {d.nextSteps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </div>
            )}

            <div data-testid="cg-vacancies">
              <h4 className="flex items-center gap-1.5 text-xs font-black text-white">
                <Briefcase className="h-3.5 w-3.5 text-emerald-400" />
                {t("وظائف حقيقية في فائدة", "Real FAEDA vacancies")}
                <span className="font-medium text-slate-500">({d.vacancyCount})</span>
              </h4>
              {d.vacancies.length === 0 ? (
                <p className="mt-1 text-[11px] text-slate-500">{t("لا توجد وظائف منشورة مطابقة الآن. تحقق لاحقاً أو استكشف مساراً قريباً.", "No published vacancy matches right now. Check back later or explore a related direction.")}</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {d.vacancies.map((v) => (
                    <li key={v.id} data-testid="cg-vacancy">
                      <Link to={ROUTES.CANDIDATE.JOB_DETAIL(v.id)} className="block rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs transition hover:border-emerald-500">
                        <span className="flex flex-wrap items-center gap-2">
                          <b dir="auto" className="text-white">
                            {v.title}
                          </b>
                          {v.match === "skills" && <span className="rounded-full bg-slate-600/30 px-2 py-0.5 text-[10px] text-slate-300">{t("تطابق مهارات", "Skills match")}</span>}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
                          {v.company}
                          {v.town && (
                            <>
                              <MapPin className="h-3 w-3" />
                              {v.town}
                            </>
                          )}
                        </span>
                        {(v.youHave.length > 0 || v.youMiss.length > 0) && (
                          <span className="mt-1 flex flex-wrap gap-1">
                            {v.youHave.map((s) => (
                              <span key={`h-${s}`} className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                                ✓ <bdi>{s}</bdi>
                              </span>
                            ))}
                            {v.youMiss.map((s) => (
                              <span key={`m-${s}`} className="rounded-full bg-slate-700/50 px-2 py-0.5 text-[10px] font-bold text-slate-400">
                                <bdi>{s}</bdi>
                              </span>
                            ))}
                          </span>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {d.marketSkills.length > 0 && (
                <p dir="auto" className="mt-2 text-[11px] text-slate-500">
                  {t("المهارات الأكثر ذكراً في هذه الوظائف: ", "Skills these vacancies list most: ")}
                  {d.marketSkills.map((m) => `${m.skill} (${m.count})`).join("، ")}
                </p>
              )}
            </div>

            <button type="button" data-testid="cg-skill-gap" onClick={() => navigate(`${ROUTES.CANDIDATE.SKILL_GAP}?career=${encodeURIComponent(d.skillGapTarget)}`)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-bold text-slate-200 hover:border-emerald-500">
              <Route className="h-3.5 w-3.5" />
              {t("خارطة تعلم لهذا المسار (تحليل فجوة المهارات)", "Learning roadmap for this direction (Skill Gap Analysis)")}
            </button>
          </div>
        )}
      </article>
    )
  }

  return (
    <div className="space-y-6 pb-12" dir={isRTL ? "rtl" : "ltr"}>
      <div className="rounded-3xl border border-slate-800/80 bg-gradient-to-br from-[#0c1322]/90 via-[#0a101d]/90 to-[#070b14]/90 p-6 shadow-xl sm:p-8">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
          <Sparkles className="h-3.5 w-3.5" />
          <span>{t("بالذكاء الاصطناعي", "AI-powered")}</span>
        </div>
        <h1 className="mt-2 font-heading text-xl font-extrabold text-white sm:text-2xl">{t("الإرشاد المهني", "Career Guidance")}</h1>
        <p className="mt-1 text-xs text-slate-400 sm:text-sm">{t("اكتشف مسارات مهنية تناسب مهاراتك واهتماماتك، مع أسباب الاقتراح وخطوات عملية ووظائف حقيقية.", "Discover career directions that fit your skills and interests, with the reasons, practical steps and real vacancies.")}</p>
        <p data-testid="cg-disclaimer" className="mt-3 flex items-start gap-1.5 rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5 text-[11px] text-amber-200/90">
          <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>{data?.disclaimer || DISCLAIMER[lang]}</span>
        </p>
      </div>

      <section className="space-y-3 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="cg-interests" className="mb-1 block text-[11px] font-semibold text-slate-400">
              {t("اهتماماتك (اختياري)", "Your interests (optional)")}
            </label>
            <input id="cg-interests" data-testid="cg-interests" value={interests} maxLength={TEXT_MAX} dir="auto" onChange={(e) => setInterests(e.target.value)} placeholder={t("مثال: الذكاء الاصطناعي", "e.g. Artificial Intelligence")} className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none" />
          </div>
          <div>
            <label htmlFor="cg-goal" className="mb-1 block text-[11px] font-semibold text-slate-400">
              {t("هدفك المهني (اختياري)", "Your career goal (optional)")}
            </label>
            <input id="cg-goal" data-testid="cg-goal" value={goal} maxLength={TEXT_MAX} dir="auto" onChange={(e) => setGoal(e.target.value)} placeholder={t("مثال: أريد العمل كعالم بيانات", "e.g. I want to work as a data scientist")} className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none" />
          </div>
        </div>
        {data && (
          <div data-testid="cg-skills">
            <p className="mb-1 text-[11px] font-semibold text-slate-400">{data.inputs.usedOverride ? t("المهارات المستخدمة (تعديل تجريبي)", "Skills used (what-if edit)") : t("المهارات من ملفك الشخصي", "Skills from your profile")}</p>
            <div className="flex flex-wrap gap-1.5">
              {skills.length === 0 && <span className="text-[11px] text-slate-500">{t("لا توجد مهارات بعد.", "No skills yet.")}</span>}
              {skills.map((s) => (
                <span key={s} data-testid="cg-skill-chip" className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
                  <bdi>{s}</bdi>
                  <button type="button" onClick={() => setSkills((l) => removeSkill(l, s))} aria-label={t(`إزالة ${s}`, `Remove ${s}`)} className="rounded-full p-0.5 hover:bg-emerald-500/20">
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <input data-testid="cg-new-skill" value={newSkill} maxLength={40} dir="auto" onChange={(e) => setNewSkill(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} placeholder={t("أضف مهارة (مثال: تعلم الآلة بمستوى أساسي)", "Add a skill (e.g. basic Machine Learning)")} className="min-w-[10rem] flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none" />
              <button type="button" onClick={add} disabled={!newSkill.trim()} className="inline-flex items-center gap-1 rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-200 hover:border-emerald-500 disabled:opacity-50">
                <Plus className="h-3.5 w-3.5" />
                {t("إضافة", "Add")}
              </button>
            </div>
          </div>
        )}
        <button type="button" data-testid="cg-update" onClick={() => void run(dirty || data?.inputs.usedOverride ? skills : null)} disabled={busy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-black text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {t("حدّث الاقتراحات", "Update suggestions")}
        </button>
      </section>

      {error && (
        <div role="alert" data-testid="cg-error" className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300">
          <AlertCircle className="mt-px h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {data && (
        <>
          {data.completeness.missing.length > 0 && (
            <section data-testid="cg-completeness" className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-black text-white">
                  <UserCog className="h-4 w-4 text-emerald-400" />
                  {t("اكتمال المعلومات", "How complete your information is")}
                </h3>
                <span className="text-xs font-bold tabular-nums text-slate-300" dir="ltr">
                  {data.completeness.percent}%
                </span>
              </div>
              <div role="progressbar" aria-label={t("اكتمال المعلومات", "Information completeness")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={data.completeness.percent} className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
                <div className="h-full rounded-full bg-emerald-500" style={{ width: `${data.completeness.percent}%` }} />
              </div>
              <ul dir="auto" className="mt-2 space-y-1 text-[11px] text-slate-400">
                {data.completeness.missing.map((m) => (
                  <li key={m.key} className="flex gap-1.5">
                    <Info className="mt-0.5 h-3 w-3 shrink-0 text-amber-300" />
                    {m.hint}
                  </li>
                ))}
              </ul>
              <Link to={ROUTES.CANDIDATE.PROFILE} className="mt-2 inline-block text-[11px] font-bold text-emerald-300 hover:text-emerald-200">
                {t("حدّث ملفك الشخصي", "Update your profile")} →
              </Link>
            </section>
          )}

          {data.message && (
            <div data-testid="cg-message" className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs font-semibold text-slate-300">
              {data.message}
            </div>
          )}

          {data.fieldVacancies.length > 0 && (
            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h3 className="text-sm font-black text-white">{t("وظائف منشورة في المجال الذي ذكرته", "Published vacancies in the field you described")}</h3>
              <ul className="mt-2 space-y-1.5 text-xs">
                {data.fieldVacancies.map((v) => (
                  <li key={v.id}>
                    <Link to={ROUTES.CANDIDATE.JOB_DETAIL(v.id)} className="text-emerald-300 hover:text-emerald-200">
                      {v.title} {v.town && <span className="text-slate-500">· {v.town}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {data.directions.length > 0 && (
            <section data-testid="cg-directions" className="space-y-3">
              <h2 className="flex items-center gap-1.5 text-sm font-black text-white">
                <Compass className="h-4 w-4 text-emerald-400" />
                {t("مسارات مهنية مقترحة", "Suggested career directions")}
              </h2>
              <div className="grid gap-4 lg:grid-cols-2">{data.directions.map((d, i) => card(d, i + 1))}</div>
            </section>
          )}

          {Object.values(extra).length > 0 && (
            <section data-testid="cg-explored" className="space-y-3">
              <div className="grid gap-4 lg:grid-cols-2">{Object.values(extra).map((d) => card(d))}</div>
            </section>
          )}

          {data.others.filter((o) => !extra[o.key]).length > 0 && (
            <section data-testid="cg-others" className="space-y-3">
              <h2 className="text-sm font-black text-white">{data.directions.length ? t("مسارات أخرى يمكنك استكشافها", "Other directions you can explore") : t("المسارات المتاحة للاستكشاف", "Directions available to explore")}</h2>
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {data.others
                  .filter((o) => !extra[o.key])
                  .map((o) => (
                    <div key={o.key} data-testid="cg-other" className="space-y-1.5 rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <b dir="auto" className="text-sm text-white">
                          {o.label}
                        </b>
                        {o.score !== null && <span className="text-[11px] tabular-nums text-slate-500">{o.score}/100</span>}
                      </div>
                      <p dir="auto" className="text-[11px] text-slate-400">
                        {o.summary}
                      </p>
                      <button type="button" data-testid="cg-explore" onClick={() => void explore(o.key)} disabled={loadingKey === o.key} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-[11px] font-bold text-slate-200 hover:border-emerald-500 disabled:opacity-60">
                        {loadingKey === o.key ? <Loader2 className="h-3 w-3 animate-spin" /> : <Compass className="h-3 w-3" />}
                        {t("استكشف هذا المسار", "Explore this direction")}
                      </button>
                    </div>
                  ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}
