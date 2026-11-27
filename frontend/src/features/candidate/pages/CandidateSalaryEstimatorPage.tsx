/**
 * features/candidate/pages/CandidateSalaryEstimatorPage.tsx
 *
 * AI Market Value Calculator (salary estimator). The candidate enters a job title, location, years of experience,
 * industry and skills; the server builds an estimated monthly RANGE from approved benchmark records and from salary
 * ranges advertised in published FAEDA vacancies, and the page shows the range in SAR, the factors behind it, the
 * sources with their freshness, the confidence and the limitations. With too little data there is NO figure.
 * Nothing here is an offer or a promise of pay.
 */
import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "@/i18n"
import { aiService } from "@/features/ai/services/ai.service"
import {
  DISCLAIMER,
  MARKET_VALUE_FEATURE,
  MAX_YEARS,
  addSkill,
  ageText,
  buildEstimate,
  buildOptions,
  confidenceTone,
  errorNotice,
  formProblemMessage,
  formatMoney,
  medianPosition,
  parseEstimate,
  parseOptions,
  removeSkill,
  validateForm,
  type MarketEstimate,
  type MarketOptions,
  type SourceInfo,
} from "../services/market-value.logic"
import { AlertCircle, BadgeCheck, CalendarClock, Check, ExternalLink, Info, Landmark, Loader2, Plus, ShieldAlert, Sparkles, X } from "lucide-react"

const TONE = { low: { text: "text-rose-300", badge: "bg-rose-500/15 text-rose-300" }, mid: { text: "text-amber-300", badge: "bg-amber-500/15 text-amber-300" }, good: { text: "text-emerald-300", badge: "bg-emerald-500/15 text-emerald-300" } }

export function CandidateSalaryEstimatorPage() {
  const { isRTL } = useTranslation()
  const t = (ar: string, en: string) => (isRTL ? ar : en)
  const lang = isRTL ? "ar" : "en"

  const [options, setOptions] = useState<MarketOptions | null>(null)
  const [title, setTitle] = useState("")
  const [location, setLocation] = useState("")
  const [years, setYears] = useState("")
  const [industry, setIndustry] = useState("")
  const [skills, setSkills] = useState<string[]>([])
  const [newSkill, setNewSkill] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [result, setResult] = useState<MarketEstimate | null>(null)

  const call = useCallback(async (message: string) => (await aiService.run(MARKET_VALUE_FEATURE, message, { language: lang })).data, [lang])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const o = parseOptions(await call(buildOptions()))
        if (!alive || !o) return
        setOptions(o)
        setSkills((s) => (s.length ? s : o.profile.skills))
        setYears((y) => (y !== "" || o.profile.years === null ? y : String(o.profile.years)))
        setIndustry((i) => i || o.profile.industry)
        const city = o.cities.find((c) => c.label.toLowerCase() === o.profile.location.toLowerCase() || c.key === o.profile.location.toLowerCase())
        setLocation((l) => l || (city ? city.label : ""))
      } catch (err) {
        if (alive) setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
      }
    })()
    return () => {
      alive = false
    }
  }, [call, isRTL])

  const run = async () => {
    const form = { title, location, years, industry, skills }
    const problem = validateForm(form)
    setFormError(problem ? formProblemMessage(problem, isRTL) : null)
    if (problem || busy) return
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const parsed = parseEstimate(await call(buildEstimate(form)))
      if (!parsed) throw { code: "ai_error" }
      setResult(parsed)
    } catch (err) {
      setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
    } finally {
      setBusy(false)
    }
  }

  const add = () => {
    setSkills((s) => addSkill(s, newSkill))
    setNewSkill("")
  }

  const sources: SourceInfo[] = result?.sources.length ? result.sources : options?.sources ?? []
  const e = result?.estimate ?? null
  const cur = result?.currency ?? "SAR"
  const tone = result?.confidence ? TONE[confidenceTone(result.confidence.level)] : TONE.low

  const input = "w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
  return (
    <div className="space-y-6 pb-12" dir={isRTL ? "rtl" : "ltr"}>
      <div className="rounded-3xl border border-slate-800/80 bg-gradient-to-br from-[#0c1322]/90 via-[#0a101d]/90 to-[#070b14]/90 p-6 shadow-xl sm:p-8">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
          <Sparkles className="h-3.5 w-3.5" />
          <span>{t("بالذكاء الاصطناعي", "AI-powered")}</span>
        </div>
        <h1 className="mt-2 font-heading text-xl font-extrabold text-white sm:text-2xl">{t("مقدّر الراتب (القيمة السوقية)", "Salary Estimator (Market Value)")}</h1>
        <p className="mt-1 text-xs text-slate-400 sm:text-sm">{t("احصل على نطاق راتب شهري تقديري من مصادر معتمدة ووظائف منشورة، مع شرح العوامل والمصادر وحدود التقدير.", "Get an estimated monthly salary range from approved sources and published vacancies, with the factors, sources and limits explained.")}</p>
        <p data-testid="sv-disclaimer" className="mt-3 flex items-start gap-1.5 rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5 text-[11px] text-amber-200/90">
          <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>{result?.disclaimer || options?.disclaimer || DISCLAIMER[lang]}</span>
        </p>
      </div>

      <section className="space-y-3 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="sv-title" className="mb-1 block text-[11px] font-semibold text-slate-400">
              {t("المسمى الوظيفي", "Job title")}
            </label>
            <input id="sv-title" data-testid="sv-title" value={title} maxLength={100} dir="auto" onChange={(e2) => setTitle(e2.target.value)} placeholder={t("مثال: مطور بايثون", "e.g. Python Developer")} className={input} />
          </div>
          <div>
            <label htmlFor="sv-location" className="mb-1 block text-[11px] font-semibold text-slate-400">
              {t("الموقع", "Location")}
            </label>
            <select id="sv-location" data-testid="sv-location" value={location} onChange={(e2) => setLocation(e2.target.value)} className={input}>
              <option value="">{t("المملكة العربية السعودية (أي مدينة)", "Saudi Arabia (any city)")}</option>
              {(options?.cities ?? []).map((c) => (
                <option key={c.key} value={c.label}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="sv-years" className="mb-1 block text-[11px] font-semibold text-slate-400">
              {t("سنوات الخبرة", "Years of experience")}
            </label>
            <input id="sv-years" data-testid="sv-years" type="number" inputMode="decimal" min={0} max={MAX_YEARS} step="0.5" value={years} onChange={(e2) => setYears(e2.target.value)} className={input} />
          </div>
          <div>
            <label htmlFor="sv-industry" className="mb-1 block text-[11px] font-semibold text-slate-400">
              {t("القطاع (اختياري)", "Industry (optional)")}
            </label>
            <input id="sv-industry" data-testid="sv-industry" value={industry} maxLength={60} dir="auto" onChange={(e2) => setIndustry(e2.target.value)} placeholder={t("مثال: التقنية المالية", "e.g. Fintech")} className={input} />
          </div>
        </div>
        <div>
          <p className="mb-1 text-[11px] font-semibold text-slate-400">{t("المهارات", "Skills")}</p>
          <div className="flex flex-wrap gap-1.5">
            {skills.length === 0 && <span className="text-[11px] text-slate-500">{t("لا توجد مهارات بعد.", "No skills yet.")}</span>}
            {skills.map((s) => (
              <span key={s} data-testid="sv-skill-chip" className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
                <bdi>{s}</bdi>
                <button type="button" onClick={() => setSkills((l) => removeSkill(l, s))} aria-label={t(`إزالة ${s}`, `Remove ${s}`)} className="rounded-full p-0.5 hover:bg-emerald-500/20">
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            <input data-testid="sv-new-skill" value={newSkill} maxLength={40} dir="auto" onChange={(e2) => setNewSkill(e2.target.value)} onKeyDown={(e2) => e2.key === "Enter" && (e2.preventDefault(), add())} placeholder={t("أضف مهارة", "Add a skill")} className={input} />
            <button type="button" onClick={add} disabled={!newSkill.trim()} className="inline-flex items-center gap-1 rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-200 hover:border-emerald-500 disabled:opacity-50">
              <Plus className="h-3.5 w-3.5" />
              {t("إضافة", "Add")}
            </button>
          </div>
        </div>
        {formError && (
          <p role="alert" data-testid="sv-form-error" className="text-[11px] font-semibold text-rose-300">
            {formError}
          </p>
        )}
        <button type="button" data-testid="sv-estimate" onClick={() => void run()} disabled={busy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-black text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Landmark className="h-4 w-4" />}
          {t("قدّر النطاق", "Estimate my range")}
        </button>
      </section>

      {error && (
        <div role="alert" data-testid="sv-error" className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300">
          <AlertCircle className="mt-px h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && result.status === "ok" && e && result.confidence && (
        <div data-testid="sv-result" className="space-y-5">
          <section className="space-y-4 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold text-slate-400">
                  {result.input.title} · {result.input.location} · {t(`${result.input.years} سنوات خبرة`, `${result.input.years} yrs experience`)}
                </p>
                <p data-testid="sv-range" className="mt-1 text-2xl font-black text-white sm:text-3xl" dir="ltr">
                  {formatMoney(e.low, cur, isRTL)} – {formatMoney(e.high, cur, isRTL)}
                </p>
                <p className="text-xs text-slate-400">
                  {t("شهرياً (إجمالي) · الوسيط التقريبي ", "per month (gross) · approximate median ")}
                  <span dir="ltr">{formatMoney(e.median, cur, isRTL)}</span>
                </p>
              </div>
              <span data-testid="sv-confidence" className={`rounded-full px-3 py-1 text-xs font-black ${tone.badge}`}>
                {t("الثقة: ", "Confidence: ")}
                {result.confidence.label}
              </span>
            </div>
            <div dir="ltr" aria-label={t("النطاق التقديري", "Estimated range")} className="relative h-3 rounded-full bg-slate-800">
              <div className="absolute inset-y-0 rounded-full bg-emerald-500/70" style={{ left: "0%", right: "0%" }} />
              <div className="absolute -top-1 h-5 w-1 rounded bg-white" style={{ left: `calc(${medianPosition(e)}% - 2px)` }} title={t("الوسيط", "Median")} />
            </div>
            <p className="text-[11px] text-slate-500">
              {t("النطاق الملاحَظ في البيانات: ", "Range seen in the records: ")}
              <span dir="ltr">
                {formatMoney(e.observedMin, cur, isRTL)} – {formatMoney(e.observedMax, cur, isRTL)}
              </span>
              {" · "}
              {t(`${e.sampleSize} سجلاً مقارناً`, `${e.sampleSize} comparable record${e.sampleSize === 1 ? "" : "s"}`)}
            </p>
            <p dir="auto" className="text-[11px] text-slate-400">
              <Info className="me-1 inline h-3 w-3" />
              {t("بُني النطاق من ", "Built from ")}
              {result.basis}. {result.periodNote}
            </p>
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
              <ul dir="auto" className="space-y-1 text-[11px] text-slate-300">
                {result.confidence.reasons.map((r) => (
                  <li key={r} className="flex gap-1.5">
                    <Info className={`mt-0.5 h-3 w-3 shrink-0 ${tone.text}`} />
                    {r}
                  </li>
                ))}
              </ul>
              <p dir="auto" className="mt-1.5 text-[11px] text-slate-500">
                {result.confidence.note}
              </p>
            </div>
            {result.crossCheck && (
              <p dir="auto" data-testid="sv-crosscheck" className="text-[11px] text-slate-400">
                <b>{result.crossCheck.source}</b> ({result.crossCheck.role}): <span dir="ltr">{formatMoney(result.crossCheck.low, cur, isRTL)} – {formatMoney(result.crossCheck.high, cur, isRTL)}</span>. {result.crossCheck.note}
              </p>
            )}
          </section>

          <section data-testid="sv-factors" className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <h3 className="text-sm font-black text-white">{t("العوامل المؤثرة في التقدير", "Factors that shaped the estimate")}</h3>
            <ul className="mt-2 space-y-2.5">
              {result.factors.map((f) => (
                <li key={f.key} data-testid={`sv-factor-${f.key}`} className="text-xs">
                  <b className="text-slate-200">{f.label}</b>
                  <p dir="auto" className="text-[11px] text-slate-400">
                    {f.detail}
                  </p>
                  {f.skills.length > 0 && (
                    <ul dir="auto" className="mt-0.5 space-y-0.5 text-[11px] text-slate-500">
                      {f.skills.map((s) => (
                        <li key={s.skill}>
                          <bdi>{s.skill}</bdi>: {t(`مذكورة في ${s.listing} وظيفة`, `listed in ${s.listing} vacancies`)}
                          {s.observedDifferencePercent !== null && <> · {t("فرق ملحوظ في الوسيط", "observed median difference")} {s.observedDifferencePercent > 0 ? "+" : ""}{s.observedDifferencePercent}%</>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {f.effect && (
                    <p dir="auto" className="text-[11px] text-slate-600">
                      {f.effect}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {result.sampleVacancies.length > 0 && (
            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h3 className="text-sm font-black text-white">{t("أمثلة على الوظائف المقارنة", "Examples of comparable vacancies")}</h3>
              <ul className="mt-2 space-y-1 text-[11px] text-slate-300">
                {result.sampleVacancies.map((v, i) => (
                  <li key={`${v.title}-${i}`} dir="auto" className="flex flex-wrap justify-between gap-2">
                    <span>
                      {v.title} <span className="text-slate-500">· {v.town}</span>
                    </span>
                    <span className="tabular-nums text-slate-400" dir="ltr">
                      {formatMoney(v.min, cur, isRTL)} – {formatMoney(v.max, cur, isRTL)} · {ageText(v.ageDays, isRTL)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {result && (result.status === "insufficient_data" || result.status === "unsupported_location") && (
        <section data-testid="sv-insufficient" className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <h3 className="flex items-center gap-1.5 text-sm font-black text-white">
            <Info className="h-4 w-4 text-amber-300" />
            {result.status === "unsupported_location" ? t("لا نملك بيانات لهذا الموقع", "No data for this location") : t("لا توجد بيانات كافية للتقدير", "Not enough data to estimate")}
          </h3>
          <p dir="auto" className="text-xs text-slate-300">
            {result.message}
          </p>
          <p className="text-[11px] text-slate-500">{t("لم نعرض أي رقم لأن اختلاق أرقام غير مقبول.", "No figure is shown, because inventing numbers would be misleading.")}</p>
          {result.suggestions.length > 0 && (
            <ul dir="auto" className="list-disc space-y-0.5 ps-5 text-[11px] text-slate-400">
              {result.suggestions.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section data-testid="sv-sources" className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
        <h3 className="flex items-center gap-1.5 text-sm font-black text-white">
          <BadgeCheck className="h-4 w-4 text-emerald-400" />
          {t("مصادر البيانات وحداثتها", "Benchmark sources and data freshness")}
        </h3>
        <ul className="mt-2 space-y-2.5">
          {sources.map((s) => (
            <li key={s.id} data-testid="sv-source" className="rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <b dir="auto" className="text-white">
                  {s.name}
                </b>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${s.approved ? "bg-emerald-500/15 text-emerald-300" : "bg-slate-600/30 text-slate-300"}`}>{s.approved ? t("معتمد", "Approved") : t("غير مستخدم", "Not used")}</span>
              </div>
              <p dir="auto" className="text-[11px] text-slate-400">
                {s.type}
                {s.provider ? ` · ${s.provider}` : ""}
                {s.published ? ` · ${t("نُشر", "published")} ${s.published}` : ""}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[11px] text-slate-500">
                <span>{t(`${s.records} سجل`, `${s.records} record${s.records === 1 ? "" : "s"}`)}</span>
                <span className="inline-flex items-center gap-1">
                  <CalendarClock className="h-3 w-3" />
                  {t("الأحدث: ", "newest: ")}
                  {ageText(s.newestDays, isRTL)}
                </span>
                {s.url && (
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200">
                    <ExternalLink className="h-3 w-3" />
                    {t("المصدر", "source")}
                  </a>
                )}
              </p>
              {s.note && (
                <p dir="auto" className="mt-0.5 text-[11px] text-slate-500">
                  {s.note}
                </p>
              )}
            </li>
          ))}
        </ul>
        {result && result.skipped.length > 0 && (
          <details className="mt-2 text-[11px] text-slate-500">
            <summary className="cursor-pointer font-semibold text-slate-400">{t("سجلات مرجعية لم تُستخدم", "Benchmark records that were not used")}</summary>
            <ul dir="auto" className="mt-1 list-disc space-y-0.5 ps-5">
              {result.skipped.map((s, i) => (
                <li key={`${s.record}-${i}`}>
                  {s.record}: {s.reason}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {(result?.limitations.length || options?.limitations.length) ? (
        <section data-testid="sv-limitations" className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4">
          <h3 className="flex items-center gap-1.5 text-sm font-black text-amber-300">
            <ShieldAlert className="h-4 w-4" />
            {t("حدود التقدير وعدم اليقين", "Limitations and uncertainty")}
          </h3>
          <ul dir="auto" className="mt-2 space-y-1.5 text-[11px] text-slate-300">
            {(result?.limitations.length ? result.limitations : options?.limitations ?? []).map((l) => (
              <li key={l} className="flex gap-1.5">
                <Check className="mt-0.5 h-3 w-3 shrink-0 text-amber-300" />
                {l}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
