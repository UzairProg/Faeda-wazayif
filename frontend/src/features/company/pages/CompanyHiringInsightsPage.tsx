/**
 * features/company/pages/CompanyHiringInsightsPage.tsx
 *
 * AI Salary and Hiring Insights. Aggregate, read-only market view built from approved FAEDA data and approved benchmark
 * records. Every figure shows its sample size, its source and its date; thin data produces an explanation, not a number;
 * nothing here is a forecast. No candidate or other company is identifiable.
 */
import { useCallback, useEffect, useState } from "react"
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { useTranslation } from "@/i18n"
import { aiService } from "@/features/ai/services/ai.service"
import {
  DEFAULT_FILTERS,
  INSIGHTS_FEATURE,
  ageLabel,
  buildInsights,
  buildOptions,
  confidenceTone,
  errorNotice,
  formatSar,
  monthLabel,
  parseInsights,
  parseOptions,
  salaryBars,
  skillBars,
  statusMessage,
  type ExperienceKey,
  type HiringInsights,
  type InsightsFilters,
  type InsightsOptions,
} from "../services/hiring-insights.logic"
import { AlertCircle, BarChart3, CalendarClock, ExternalLink, Info, Loader2, ShieldAlert, Sparkles, TrendingUp } from "lucide-react"

const TONE = { none: "bg-slate-600/30 text-slate-300", low: "bg-amber-500/15 text-amber-300", mid: "bg-sky-500/15 text-sky-300", good: "bg-emerald-500/15 text-emerald-300" }
const GRID = "#1e293b"
const AXIS = { fill: "#94a3b8", fontSize: 11 }
const TOOLTIP = { contentStyle: { background: "#0b1220", border: "1px solid #1e293b", borderRadius: 12, fontSize: 12 }, labelStyle: { color: "#e2e8f0" }, cursor: { fill: "rgba(148,163,184,0.08)" } }

function Section({ title, icon, children, testId }: { title: string; icon?: React.ReactNode; children: React.ReactNode; testId?: string }) {
  return (
    <section data-testid={testId} className="space-y-3 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl">
      <h2 className="flex items-center gap-2 text-sm font-black text-white">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  )
}

export function CompanyHiringInsightsPage() {
  const { isRTL } = useTranslation()
  const t = (ar: string, en: string) => (isRTL ? ar : en)
  const lang = isRTL ? "ar" : "en"
  const [options, setOptions] = useState<InsightsOptions | null>(null)
  const [filters, setFilters] = useState<InsightsFilters>(DEFAULT_FILTERS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<HiringInsights | null>(null)

  const call = useCallback(async (message: string) => (await aiService.run(INSIGHTS_FEATURE, message, { language: lang })).data, [lang])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const o = parseOptions(await call(buildOptions()))
        if (alive && o) setOptions(o)
      } catch (err) {
        if (alive) setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
      }
    })()
    return () => {
      alive = false
    }
  }, [call, isRTL])

  const run = async () => {
    if (!filters.role.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const parsed = parseInsights(await call(buildInsights(filters)))
      if (!parsed) throw { code: "ai_error" }
      setData(parsed)
    } catch (err) {
      setData(null)
      setError(errorNotice((err as { code?: string } | null)?.code, isRTL))
    } finally {
      setBusy(false)
    }
  }
  const set = <K extends keyof InsightsFilters>(k: K, v: InsightsFilters[K]) => setFilters((f) => ({ ...f, [k]: v }))
  const input = "w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2.5 text-xs text-white focus:border-emerald-500 focus:outline-none"

  const ok = data && data.status === "ok"
  const loc = ok ? salaryBars(data.salary?.byLocation ?? []) : null
  const exp = ok ? salaryBars(data.salary?.byExperience ?? []) : null
  const adv = ok ? data.salary?.advertised ?? null : null

  return (
    <div className="space-y-6 pb-12" dir={isRTL ? "rtl" : "ltr"}>
      <div className="rounded-3xl border border-slate-800 bg-[#090e1a] p-6 shadow-xl">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
          <Sparkles className="h-3.5 w-3.5" />
          <span>{t("بالذكاء الاصطناعي", "AI-powered")}</span>
        </div>
        <h1 className="mt-2 text-xl font-black text-white sm:text-2xl">{t("رؤى الرواتب والتوظيف", "Salary & Hiring Insights")}</h1>
        <p className="mt-1 text-xs text-slate-400">{t("مراجع الرواتب والمهارات المطلوبة ونشاط التوظيف من بيانات معتمدة، مع المصادر وتواريخ التحديث وحدود البيانات.", "Salary benchmarks, in-demand skills and hiring activity from approved data, with sources, update dates and data limits.")}</p>
        <p data-testid="hi-disclaimer" className="mt-3 flex items-start gap-1.5 rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5 text-[11px] text-amber-200/90">
          <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>{data?.disclaimer || t("رؤى من بيانات سابقة ومعتمدة؛ وليست توقعات أو ضمانات.", "Insights from past and approved data; not forecasts or guarantees.")}</span>
        </p>
      </div>

      <form
        className="space-y-3 rounded-3xl border border-slate-800 bg-[#090e1a] p-5 shadow-xl"
        onSubmit={(e) => {
          e.preventDefault()
          void run()
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="hi-role" className="mb-1 block text-[11px] font-semibold text-slate-400">{t("الدور الوظيفي", "Role")}</label>
            <input id="hi-role" data-testid="hi-role" list="hi-roles" value={filters.role} maxLength={100} onChange={(e) => set("role", e.target.value)} placeholder={t("مثال: مهندس برمجيات", "e.g. Software Engineer")} className={input} />
            <datalist id="hi-roles">{options?.roles.map((r) => <option key={r} value={r} />)}</datalist>
          </div>
          <div>
            <label htmlFor="hi-location" className="mb-1 block text-[11px] font-semibold text-slate-400">{t("الموقع", "Location")}</label>
            <select id="hi-location" data-testid="hi-location" value={filters.location} onChange={(e) => set("location", e.target.value)} className={input}>
              <option value="Saudi Arabia">{t("المملكة العربية السعودية", "Saudi Arabia")}</option>
              {options?.cities.map((c) => <option key={c.key} value={c.label}>{c.label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="hi-industry" className="mb-1 block text-[11px] font-semibold text-slate-400">{t("القطاع / التخصص", "Industry / specialization")}</label>
            <input id="hi-industry" data-testid="hi-industry" list="hi-industries" value={filters.industry} maxLength={60} onChange={(e) => set("industry", e.target.value)} placeholder={t("اختياري", "Optional")} className={input} />
            <datalist id="hi-industries">{options?.industries.map((r) => <option key={r} value={r} />)}</datalist>
          </div>
          <div>
            <label htmlFor="hi-experience" className="mb-1 block text-[11px] font-semibold text-slate-400">{t("الخبرة", "Experience")}</label>
            <select id="hi-experience" data-testid="hi-experience" value={filters.experience} onChange={(e) => set("experience", e.target.value as ExperienceKey)} className={input}>
              {(options?.experience.length ? options.experience : [{ key: "any" as ExperienceKey, label: t("أي خبرة", "Any experience") }]).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
            </select>
          </div>
        </div>
        <button type="submit" data-testid="hi-run" disabled={!filters.role.trim() || busy} className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-black text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BarChart3 className="h-4 w-4" />}
          {t("إظهار الرؤى", "Generate insights")}
        </button>
      </form>

      {error && (
        <div role="alert" data-testid="hi-error" className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300">
          <AlertCircle className="mt-px h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {data && data.status !== "ok" && (
        <div data-testid="hi-status" className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs text-slate-300">
          <p className="font-semibold">{data.message || statusMessage(data.status, isRTL)}</p>
          {data.suggestions.length > 0 && <ul className="list-disc space-y-0.5 ps-5 text-slate-400">{data.suggestions.map((s) => <li key={s}>{s}</li>)}</ul>}
        </div>
      )}

      {ok && (
        <div data-testid="hi-result" className="space-y-5">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]" data-testid="hi-filters">
            {[data.filters.role, data.filters.location, data.filters.industry, data.filters.experienceLabel].filter(Boolean).map((x) => (
              <span key={x} className="rounded-full bg-slate-800 px-2.5 py-0.5 font-bold text-slate-200"><bdi>{x}</bdi></span>
            ))}
            <span className="text-slate-500">· {t("حُدّثت", "Generated")} {data.generatedAt}</span>
          </div>

          {data.lowSample && (
            <p data-testid="hi-lowsample" className="flex items-start gap-1.5 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-200/90">
              <Info className="mt-px h-3.5 w-3.5 shrink-0" />
              {t("العينة صغيرة (أقل من 3 وظائف مطابقة)؛ لن تُعرض أرقام لا تدعمها بيانات كافية.", "The sample is small (fewer than 3 matching vacancies); figures that the data cannot support are not shown.")}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="hi-cards">
            {data.cards.map((c) => (
              <div key={c.key} data-card={c.key} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <p className="text-[11px] font-semibold text-slate-400">{c.label}</p>
                <p className="mt-1 text-2xl font-black text-white tabular-nums" dir="ltr">
                  {c.value === null ? "—" : formatSar(c.value)}
                  {c.value !== null && c.unit && <span className="ms-1 text-[11px] font-semibold text-slate-400">{c.unit}</span>}
                </p>
                {c.detail && <p className="mt-0.5 text-[11px] text-slate-500" dir="auto">{c.detail}</p>}
                <p className="mt-1 text-[10px] text-slate-600">{t(`العينة: ${c.sample}`, `Sample: ${c.sample}`)}</p>
              </div>
            ))}
          </div>

          {data.confidence && (
            <div data-testid="hi-confidence" className="flex flex-wrap items-start gap-3 rounded-2xl border border-slate-800 bg-slate-900/40 p-4 text-xs">
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${TONE[confidenceTone(data.confidence.level)]}`}>{t("الموثوقية: ", "Confidence: ")}{data.confidence.label}</span>
              <ul dir="auto" className="min-w-0 flex-1 list-disc space-y-0.5 ps-4 text-slate-400">
                {data.confidence.reasons.map((r) => <li key={r}>{r}</li>)}
                {data.unstatedExperienceExcluded > 0 && <li>{t(`${data.unstatedExperienceExcluded} وظيفة لا تذكر الخبرة استُبعدت من هذا المرشح.`, `${data.unstatedExperienceExcluded} vacancy(ies) with no stated experience were left out by this filter.`)}</li>}
              </ul>
              <p dir="auto" className="w-full text-[11px] text-slate-500">{data.confidence.note}</p>
            </div>
          )}

          <Section testId="hi-salary" title={t("مرجع الرواتب", "Salary benchmark")} icon={<BarChart3 className="h-4 w-4 text-emerald-400" />}>
            {adv ? (
              <div className="space-y-3">
                <p className="text-xs text-slate-300">
                  {t("الوسيط المعلن", "Median advertised")} <b className="text-white" dir="ltr">{formatSar(adv.median)} {data.salary!.currency}</b> {t("شهرياً؛ الـ50% الوسطى", "per month; middle 50%")} <b className="text-white" dir="ltr">{formatSar(adv.low)}–{formatSar(adv.high)}</b>
                  <span className="text-slate-500"> · {t(`من ${adv.n} وظيفة`, `from ${adv.n} vacancies`)} · {t("أحدثها", "newest")} {ageLabel(adv.newestDays, isRTL)}</span>
                </p>
                <div role="img" aria-label={t(`النطاق المعلن ${adv.observedMin} إلى ${adv.observedMax}، الوسيط ${adv.median}`, `Advertised range ${adv.observedMin} to ${adv.observedMax}, median ${adv.median}`)} className="space-y-1" dir="ltr">
                  <div className="relative h-3 rounded-full bg-slate-800">
                    {(() => {
                      const span = Math.max(1, adv.observedMax - adv.observedMin)
                      const pos = (v: number) => `${Math.min(100, Math.max(0, ((v - adv.observedMin) / span) * 100))}%`
                      return (
                        <>
                          <div className="absolute inset-y-0 rounded-full bg-emerald-500/40" style={{ left: pos(adv.low), width: `${Math.max(1.5, ((adv.high - adv.low) / span) * 100)}%` }} />
                          <div className="absolute -top-1 h-5 w-0.5 bg-white" style={{ left: pos(adv.median) }} />
                        </>
                      )
                    })()}
                  </div>
                  <div className="flex justify-between text-[10px] text-slate-500"><span>{formatSar(adv.observedMin)}</span><span>{formatSar(adv.observedMax)}</span></div>
                </div>
                <p className="text-[11px] text-slate-500">{t("الشريط يمتد من أدنى إلى أعلى راتب معلن؛ المظلل هو الـ50% الوسطى والخط الأبيض هو الوسيط.", "The bar spans the lowest to highest advertised salary; the shaded part is the middle 50% and the white line is the median.")}</p>
                {adv.mix.length > 0 && <p className="text-[11px] text-slate-400">{t("تطابق الدور: ", "Role match: ")}{adv.mix.map((m) => `${m.label}: ${m.count}`).join(" · ")}</p>}
              </div>
            ) : (
              <p data-testid="hi-salary-empty" dir="auto" className="rounded-xl bg-slate-900/50 p-3 text-xs text-slate-300">{data.salary?.message}</p>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <div data-testid="hi-chart-location">
                <h3 className="mb-1 text-xs font-bold text-slate-300">{t("الوسيط حسب المدينة (ريال/شهر)", "Median by city (SAR/month)")}</h3>
                {loc && loc.bars.length > 0 ? (
                  <div role="img" aria-label={t("مخطط الوسيط حسب المدينة", "Median salary by city chart")} className="h-56" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={loc.bars} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke={GRID} vertical={false} />
                        <XAxis dataKey="name" tick={AXIS} interval={0} />
                        <YAxis tick={AXIS} width={48} />
                        <Tooltip {...TOOLTIP} formatter={(v) => [`${formatSar(Number(v))} SAR`, t("الوسيط", "Median")]} />
                        <Bar dataKey="value" fill="#10b981" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                          <LabelList dataKey="value" position="top" fill="#e2e8f0" fontSize={10} formatter={(v) => formatSar(Number(v))} />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">{t("لا توجد مدينة بها 3 وظائف براتب معلن على الأقل.", "No city has at least 3 vacancies with a stated salary.")}</p>
                )}
                {loc && loc.insufficient.length > 0 && <p className="mt-1 text-[11px] text-slate-500">{t("بيانات غير كافية: ", "Not enough data: ")}{loc.insufficient.map((r) => `${r.label} (${r.withSalary}/${r.vacancies})`).join("، ")}</p>}
              </div>
              <div data-testid="hi-chart-experience">
                <h3 className="mb-1 text-xs font-bold text-slate-300">{t("الوسيط حسب الخبرة (ريال/شهر)", "Median by experience (SAR/month)")}</h3>
                {exp && exp.bars.length > 0 ? (
                  <div role="img" aria-label={t("مخطط الوسيط حسب الخبرة", "Median salary by experience chart")} className="h-56" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={exp.bars} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke={GRID} vertical={false} />
                        <XAxis dataKey="name" tick={AXIS} interval={0} />
                        <YAxis tick={AXIS} width={48} />
                        <Tooltip {...TOOLTIP} formatter={(v) => [`${formatSar(Number(v))} SAR`, t("الوسيط", "Median")]} />
                        <Bar dataKey="value" fill="#38bdf8" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                          <LabelList dataKey="value" position="top" fill="#e2e8f0" fontSize={10} formatter={(v) => formatSar(Number(v))} />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">{t("لا يوجد مستوى خبرة به 3 وظائف براتب معلن على الأقل.", "No experience level has at least 3 vacancies with a stated salary.")}</p>
                )}
                {exp && exp.insufficient.length > 0 && <p className="mt-1 text-[11px] text-slate-500">{t("بيانات غير كافية: ", "Not enough data: ")}{exp.insufficient.map((r) => `${r.label} (${r.withSalary}/${r.vacancies})`).join("، ")}</p>}
              </div>
            </div>
            <p className="text-[11px] text-slate-500">{t("أرقام شهرية إجمالية بالريال السعودي، من نطاقات معلنة وليست رواتب فعلية. (n = عدد الوظائف التي تذكر الراتب)", "Gross monthly SAR from advertised ranges, not actual pay. (n = vacancies that state a salary)")}</p>
          </Section>

          <Section testId="hi-benchmarks" title={t("سجلات مرجعية معتمدة", "Approved benchmark records")} icon={<ShieldAlert className="h-4 w-4 text-sky-400" />}>
            {data.benchmarks.records.length === 0 ? (
              <p className="text-xs text-slate-400">{t("لا يوجد سجل مرجعي معتمد يطابق هذه المرشحات.", "No approved benchmark record matches these filters.")}</p>
            ) : (
              <div className="grid gap-3 lg:grid-cols-2">
                {data.benchmarks.records.map((r, i) => (
                  <article key={`${r.source}-${i}`} data-testid="hi-bench" className="space-y-1 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
                    <h3 className="font-black text-white"><bdi>{r.role}</bdi> <span className="font-medium text-slate-500">· {r.location} · {r.experience} {t("سنة", "yrs")}</span></h3>
                    <p className="text-lg font-black text-emerald-300 tabular-nums" dir="ltr">{formatSar(r.low)}–{formatSar(r.high)} SAR <span className="text-[11px] font-semibold text-slate-400">({t("الوسيط", "median")} {formatSar(r.median)})</span></p>
                    <p className="text-slate-300" dir="auto">{t("المصدر: ", "Source: ")}<b>{r.source}</b> · {r.provider}</p>
                    <p className="flex items-center gap-1 text-slate-400"><CalendarClock className="h-3 w-3" />{t("نُشر: ", "Published: ")}{r.published} · {ageLabel(r.ageDays, isRTL)} · {r.status}</p>
                    <p className="text-slate-500" dir="auto">{r.methodology}</p>
                    <p className="text-[11px] text-slate-400" dir="auto">
                      {t("الطلب: ", "Demand: ")}{r.demandLevel} · {t("توافر المواهب: ", "Talent availability: ")}{r.talentAvailability} · {t("المنافسة: ", "Competition: ")}{r.hiringCompetition}
                    </p>
                    {r.url && <a href={r.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-300 hover:text-sky-200"><ExternalLink className="h-3 w-3" />{r.url}</a>}
                  </article>
                ))}
              </div>
            )}
            {data.benchmarks.note && <p dir="auto" className="text-[11px] text-slate-500">{data.benchmarks.note}</p>}
            {data.benchmarks.skipped.length > 0 && (
              <details className="text-[11px] text-slate-500">
                <summary className="cursor-pointer font-semibold text-slate-400">{t("سجلات لم تُستخدم", "Records not used")} ({data.benchmarks.skipped.length})</summary>
                <ul className="mt-1 list-disc space-y-0.5 ps-5">{data.benchmarks.skipped.map((s, i) => <li key={i}><bdi>{s.record}</bdi>: {s.reason}</li>)}</ul>
              </details>
            )}
          </Section>

          <Section testId="hi-skills" title={t("المهارات المطلوبة", "Skills in demand")} icon={<TrendingUp className="h-4 w-4 text-emerald-400" />}>
            {data.skills && data.skills.top.length > 0 ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <div role="img" aria-label={t("مخطط المهارات المطلوبة", "Skills in demand chart")} className="h-72" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={skillBars(data.skills.top)} layout="vertical" margin={{ top: 4, right: 36, left: 8, bottom: 0 }}>
                      <CartesianGrid stroke={GRID} horizontal={false} />
                      <XAxis type="number" domain={[0, 100]} tick={AXIS} unit="%" />
                      <YAxis type="category" dataKey="name" tick={AXIS} width={92} interval={0} />
                      <Tooltip {...TOOLTIP} formatter={(v, _n, p) => [`${v}% (${(p as { payload?: { n?: number } }).payload?.n ?? 0} ${t("وظيفة", "vacancies")})`, t("الحصة", "Share")]} />
                      <Bar dataKey="value" fill="#10b981" radius={[0, 6, 6, 0]} isAnimationActive={false}>
                        <LabelList dataKey="value" position="right" fill="#e2e8f0" fontSize={10} formatter={(v) => `${v}%`} />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs" data-testid="hi-skills-table">
                    <thead className="text-[11px] text-slate-500">
                      <tr><th className="py-1 text-start font-semibold">{t("المهارة", "Skill")}</th><th className="text-start font-semibold">{t("وظائف", "Vacancies")}</th><th className="text-start font-semibold">{t("مرشحون نشطون", "Active candidates")}</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800 text-slate-300">
                      {data.skills.top.map((s) => (
                        <tr key={s.skill}>
                          <td className="py-1.5 font-semibold"><bdi>{s.skill}</bdi></td>
                          <td className="tabular-nums" dir="ltr">{s.vacancies} · {s.sharePercent}%</td>
                          <td className="tabular-nums text-slate-400">{s.candidates === null ? t("أقل من 5", "fewer than 5") : s.candidates}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p dir="auto" className="mt-2 text-[11px] text-slate-500">{data.skills.supplyNote}</p>
                </div>
              </div>
            ) : (
              <p data-testid="hi-skills-empty" dir="auto" className="rounded-xl bg-slate-900/50 p-3 text-xs text-slate-300">{data.skills?.message}</p>
            )}
            {data.skills && data.skills.top.length > 0 && <p className="text-[11px] text-slate-500">{t(`النسبة من ${data.skills.withSkills} وظيفة تذكر المهارات المطلوبة (من ${data.skills.vacanciesConsidered} مطابقة).`, `Share of the ${data.skills.withSkills} vacancies that list required skills (of ${data.skills.vacanciesConsidered} matching).`)}</p>}
          </Section>

          {data.trends && (
            <Section testId="hi-trends" title={t("نشاط التوظيف في فائدة", "Hiring activity on FAEDA")} icon={<CalendarClock className="h-4 w-4 text-sky-400" />}>
              <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
                <div data-testid="hi-chart-months">
                  <h3 className="mb-1 text-xs font-bold text-slate-300">{t("الوظائف المنشورة شهرياً (آخر 6 أشهر)", "Vacancies posted per month (last 6 months)")}</h3>
                  <div role="img" aria-label={t("مخطط الوظائف المنشورة شهرياً", "Vacancies posted per month chart")} className="h-56" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.trends.postingsByMonth.map((m) => ({ name: monthLabel(m.month, isRTL), matching: m.matching, all: m.allVacancies }))} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke={GRID} vertical={false} />
                        <XAxis dataKey="name" tick={AXIS} />
                        <YAxis tick={AXIS} allowDecimals={false} width={32} />
                        <Tooltip {...TOOLTIP} />
                        <Bar dataKey="matching" name={t("مطابقة", "Matching")} fill="#10b981" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                          <LabelList dataKey="matching" position="top" fill="#e2e8f0" fontSize={10} />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <p data-testid="hi-all-months" className="mt-1 text-[11px] text-slate-500" dir="auto">
                    {t("كل وظائف فائدة المنشورة: ", "All FAEDA vacancies posted: ")}
                    {data.trends.postingsByMonth.map((m) => `${monthLabel(m.month, isRTL)} ${m.allVacancies}`).join(" · ")}
                  </p>
                </div>
                <dl className="space-y-2 text-xs" data-testid="hi-activity">
                  <div className="rounded-xl bg-slate-900/60 p-3"><dt className="text-[11px] text-slate-400">{t("آخر 90 يوماً / الـ90 السابقة", "Last 90 days / the 90 before")}</dt><dd className="text-lg font-black text-white tabular-nums" dir="ltr">{data.trends.last90Days} / {data.trends.previous90Days}</dd></div>
                  <div className="rounded-xl bg-slate-900/60 p-3"><dt className="text-[11px] text-slate-400">{t("الطلبات لكل وظيفة (وسيط)", "Applications per vacancy (median)")}</dt><dd className="text-lg font-black text-white tabular-nums" dir="ltr">{data.trends.competition.medianApplications ?? "—"}</dd></div>
                  <div className="rounded-xl bg-slate-900/60 p-3"><dt className="text-[11px] text-slate-400">{t("مكان العمل", "Workplace")}</dt><dd className="text-slate-200">{t(`حضوري ${data.trends.workplace.onsite} · هجين ${data.trends.workplace.hybrid} · عن بعد ${data.trends.workplace.remote}`, `On-site ${data.trends.workplace.onsite} · Hybrid ${data.trends.workplace.hybrid} · Remote ${data.trends.workplace.remote}`)}</dd></div>
                </dl>
              </div>
              <p data-testid="hi-noforecast" dir="auto" className="text-[11px] font-semibold text-amber-200/80">{data.trends.note}</p>
            </Section>
          )}

          <Section testId="hi-sources" title={t("المصادر وتواريخ التحديث", "Data sources and update dates")} icon={<CalendarClock className="h-4 w-4 text-emerald-400" />}>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-[11px] text-slate-500">
                  <tr><th className="py-1 text-start font-semibold">{t("المصدر", "Source")}</th><th className="text-start font-semibold">{t("السجلات", "Records")}</th><th className="text-start font-semibold">{t("آخر تحديث", "Newest data")}</th><th className="text-start font-semibold">{t("الاستخدام", "Used for")}</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-800 align-top text-slate-300">
                  {data.sources.map((s) => (
                    <tr key={s.id} data-source={s.id}>
                      <td className="py-2 pe-3"><b dir="auto">{s.name}</b><br /><span className="text-[11px] text-slate-500" dir="auto">{s.type}{s.provider ? ` · ${s.provider}` : ""}</span>{s.url && <a href={s.url} target="_blank" rel="noopener noreferrer" className="ms-1 text-[11px] text-sky-300">↗</a>}</td>
                      <td className="pe-3 tabular-nums">{s.records ?? "—"}</td>
                      <td className="pe-3">{s.published ? `${s.published} · ` : ""}{s.newestDays === null ? "—" : ageLabel(s.newestDays, isRTL)}</td>
                      <td dir="auto" className="text-slate-400">{s.usedFor || s.note || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>

          <Section testId="hi-limits" title={t("حدود البيانات وعدم اليقين", "Data limits and uncertainty")} icon={<Info className="h-4 w-4 text-amber-300" />}>
            <ul dir="auto" className="list-disc space-y-1 ps-5 text-xs text-slate-300">{data.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
            <details className="text-[11px] text-slate-500">
              <summary className="cursor-pointer font-semibold text-slate-400">{t("كيف تُحسب الأرقام؟", "How are the figures calculated?")}</summary>
              <ul dir="auto" className="mt-1 list-disc space-y-0.5 ps-5">{data.howCalculated.map((l) => <li key={l}>{l}</li>)}</ul>
            </details>
          </Section>
        </div>
      )}
    </div>
  )
}
