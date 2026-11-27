/**
 * features/ai/components/AiSmartSearch.tsx
 *
 * Natural-language smart search. The user types a normal sentence (Arabic or English); the server turns it into
 * structured filters, queries the real FAEDA database for what this account is allowed to see, and returns rows
 * shaped for the existing cards. This component shows the understood filters, then the results in the existing
 * job card (candidates) or talent card (companies). Nothing is invented: no results means no cards.
 */
import { useState } from "react"
import { Search, Sparkles, Loader2, AlertCircle, Info } from "lucide-react"
import { aiService } from "../services/ai.service"
import { CandidateJobCard } from "@/features/candidate/components/jobs/CandidateJobCard"
import { TalentCard } from "@/features/company/components/TalentCard"
import type { CandidateJobItem } from "@/features/candidate/types/candidate.types"
import type { CompanyTalentItem } from "@/features/company/types/company.types"
import {
  EXAMPLES,
  MAX_QUERY_CHARS,
  SMART_SEARCH_FEATURE,
  chipTone,
  cleanQuery,
  emptyMessage,
  errorNotice,
  parseSmartSearch,
  resultCountText,
  type SmartSearchResult,
  type SmartSearchTarget,
} from "../services/smart-search.logic"

interface Props {
  /** Candidates search jobs; companies search the candidates they are authorised to see. */
  target: SmartSearchTarget
  isRtl: boolean
  onApplyClick?: (job: CandidateJobItem) => void
  onViewTalent?: (talent: CompanyTalentItem) => void
}

const CHIP_STYLES: Record<string, string> = {
  role: "bg-emerald-500/15 text-emerald-300",
  skills: "bg-sky-500/15 text-sky-300",
  place: "bg-violet-500/15 text-violet-300",
  work: "bg-amber-500/15 text-amber-300",
  exp: "bg-rose-500/15 text-rose-300",
}

export function AiSmartSearch({ target, isRtl, onApplyClick, onViewTalent }: Props) {
  const t = (ar: string, en: string) => (isRtl ? ar : en)
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<SmartSearchResult | null>(null)
  const examples = EXAMPLES[target][isRtl ? "ar" : "en"]

  const run = async (raw?: string) => {
    const query = cleanQuery(raw ?? text)
    if (!query || busy) return
    if (raw !== undefined) setText(query)
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const res = await aiService.run(SMART_SEARCH_FEATURE, query, { language: isRtl ? "ar" : "en" })
      const parsed = parseSmartSearch(res.data)
      if (!parsed) throw { code: "ai_error" }
      setResult(parsed)
    } catch (err) {
      setError(errorNotice((err as { code?: string } | null)?.code, isRtl))
    } finally {
      setBusy(false)
    }
  }

  const message = result ? emptyMessage(result, isRtl) : ""

  return (
    <section data-testid="smart-search" className="space-y-3 rounded-3xl border border-emerald-500/20 bg-[#090e1a] p-5 shadow-xl">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 rounded-xl bg-emerald-500/10 p-2 text-emerald-400">
          <Sparkles className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-base font-black text-white">{t("البحث الذكي", "Smart Search")}</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            {target === "jobs"
              ? t("اكتب ما تبحث عنه بلغتك: المسمى، المدينة، الخبرة، نوع الدوام أو المهارات.", "Describe what you want in your own words: title, city, experience, employment type or skills.")
              : t("صف المرشح الذي تبحث عنه: المجال، المدينة، الخبرة أو المهارات. تظهر لك فقط الملفات المتاحة لك.", "Describe the candidate you need: field, city, experience or skills. Only profiles you are allowed to see are searched.")}
          </p>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void run()
        }}
        className="flex flex-col gap-2 sm:flex-row"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            data-testid="smart-search-input"
            type="text"
            dir="auto"
            value={text}
            maxLength={MAX_QUERY_CHARS}
            onChange={(e) => setText(e.target.value)}
            placeholder={examples[0]}
            aria-label={t("البحث الذكي", "Smart search")}
            className="w-full rounded-xl border border-slate-800 bg-slate-900 py-2.5 pe-3.5 ps-10 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          data-testid="smart-search-run"
          disabled={busy || !cleanQuery(text)}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-black text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          {busy ? t("جاري البحث...", "Searching...") : t("بحث", "Search")}
        </button>
      </form>

      <div className="flex flex-wrap gap-2">
        {examples.map((ex) => (
          <button
            key={ex}
            type="button"
            onClick={() => void run(ex)}
            disabled={busy}
            className="rounded-full border border-slate-700 px-3 py-1 text-[11px] text-slate-300 transition hover:border-emerald-500 hover:text-emerald-300 disabled:opacity-50"
          >
            {ex}
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300">
          <AlertCircle className="mt-px h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div data-testid="smart-search-result" className="space-y-3">
          {result.filters.length > 0 && (
            <div data-testid="smart-search-filters" className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="flex items-center gap-1 text-slate-500">
                <Info className="h-3.5 w-3.5" />
                {t("فهمت طلبك كالتالي:", "I understood your request as:")}
              </span>
              {result.filters.map((f, i) => (
                <span key={`${f.key}-${i}`} data-filter-key={f.key} className={`rounded-full px-2.5 py-0.5 font-bold ${CHIP_STYLES[chipTone(f.key)]}`}>
                  <span className="font-medium opacity-70">{f.label}: </span>
                  <bdi>{f.value}</bdi>
                </span>
              ))}
            </div>
          )}

          {result.status === "ok" ? (
            <>
              <p data-testid="smart-search-count" className="text-xs font-semibold text-slate-300">
                {resultCountText(result.total, isRtl)}
                {result.total > result.items.length && (
                  <span className="text-slate-500">{t(` (عرض أول ${result.items.length})`, ` (showing the first ${result.items.length})`)}</span>
                )}
              </p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {result.target === "jobs"
                  ? (result.items as unknown as CandidateJobItem[]).map((job) => (
                      <CandidateJobCard key={job.id} job={job} onApplyClick={onApplyClick} />
                    ))
                  : (result.items as unknown as CompanyTalentItem[]).map((c) => (
                      <TalentCard key={c.id} talent={c} onView={(x) => onViewTalent?.(x)} isRtl={isRtl} />
                    ))}
              </div>
            </>
          ) : (
            <div data-testid="smart-search-empty" className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs font-semibold text-slate-300">
              {message}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
