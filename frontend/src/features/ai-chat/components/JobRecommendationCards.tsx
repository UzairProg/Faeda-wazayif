/**
 * features/ai-chat/components/JobRecommendationCards.tsx
 *
 * Interactive cards for personalised job recommendations inside the FAEDA AI chat. Every value shown comes
 * from the backend's real vacancy rows and its matching engine (nothing is generated here):
 *  - a match score with its colour band,
 *  - why the job was recommended, and things to check,
 *  - matching skills (green) and missing skills (amber),
 *  - "View details" (public job page) and "Apply" (the existing candidate apply page).
 */
import { Link } from "react-router-dom"
import { MapPin, Briefcase, Clock, Banknote, Check, Plus, AlertTriangle, Sparkles, UserCog, ExternalLink } from "lucide-react"
import { ROUTES } from "@/config/routes"
import { GAP_LABELS, matchLevel, type ChatLang } from "../services/ai-chat.logic"
import type { JobRecommendations, RecommendedJob } from "../types/ai-chat.types"

interface Props {
  data: JobRecommendations
  lang: ChatLang
  /** Called when a link inside a card is followed (the widget closes itself). */
  onNavigate: () => void
}

const LEVEL_STYLE: Record<ReturnType<typeof matchLevel>, { ring: string; text: string; label: Record<ChatLang, string> }> = {
  strong: { ring: "#00a884", text: "text-emerald-300", label: { ar: "تطابق قوي", en: "Strong match", hi: "मज़बूत मिलान" } },
  good: { ring: "#38bdf8", text: "text-sky-300", label: { ar: "تطابق جيد", en: "Good match", hi: "अच्छा मिलान" } },
  partial: { ring: "#f59e0b", text: "text-amber-300", label: { ar: "تطابق جزئي", en: "Partial match", hi: "आंशिक मिलान" } },
  low: { ring: "#94a3b8", text: "text-slate-300", label: { ar: "تطابق ضعيف", en: "Weak match", hi: "कमज़ोर मिलान" } },
  none: { ring: "#475569", text: "text-slate-300", label: { ar: "أحدث وظيفة", en: "Latest job", hi: "नवीनतम नौकरी" } },
}

function ScoreRing({ score, lang }: { score: number | null; lang: ChatLang }) {
  const level = matchLevel(score)
  const style = LEVEL_STYLE[level]
  const radius = 17
  const circumference = 2 * Math.PI * radius
  const filled = score === null ? 0 : (circumference * score) / 100
  return (
    <div className="flex flex-col items-center shrink-0 w-14" data-testid="job-score" data-level={level}>
      <div className="relative w-12 h-12">
        <svg viewBox="0 0 40 40" className="w-12 h-12 -rotate-90" aria-hidden>
          <circle cx="20" cy="20" r={radius} fill="none" stroke="#2a3942" strokeWidth="4" />
          <circle
            cx="20" cy="20" r={radius} fill="none" stroke={style.ring} strokeWidth="4" strokeLinecap="round"
            strokeDasharray={`${filled} ${circumference}`}
          />
        </svg>
        <span className={`absolute inset-0 flex items-center justify-center text-[11px] font-bold ${style.text}`}>
          {score === null ? "–" : `${score}%`}
        </span>
      </div>
      <span className={`text-[9.5px] leading-tight text-center mt-0.5 ${style.text}`}>{style.label[lang]}</span>
    </div>
  )
}

function JobCard({ job, lang, onNavigate }: { job: RecommendedJob; lang: ChatLang; onNavigate: () => void }) {
  const L = (ar: string, en: string, hi: string) => (lang === "ar" ? ar : lang === "hi" ? hi : en)
  const meta: { icon: typeof MapPin; text: string }[] = [
    { icon: MapPin, text: job.town },
    { icon: Briefcase, text: [job.jobType, job.workplace].filter(Boolean).join(" · ") },
    { icon: Clock, text: job.experienceRequired },
    { icon: Banknote, text: job.salary },
  ].filter((m) => m.text)

  return (
    <article className="rounded-xl bg-[#1f2c34] border border-white/10 p-3 space-y-2.5 shadow-sm" data-testid="job-card" data-job-id={job.jobId}>
      <div className="flex items-start gap-2.5">
        <ScoreRing score={job.score} lang={lang} />
        <div className="min-w-0 flex-1">
          <h4 dir="auto" className="text-[13px] font-bold text-white leading-snug break-words text-start">{job.title}</h4>
          {job.company && (
            <p dir="auto" className="text-[11.5px] text-sky-300 mt-0.5 break-words text-start">{job.company}</p>
          )}
          <ul className="mt-1.5 space-y-0.5">
            {meta.map((m, i) => (
              <li key={i} className="flex items-start gap-1.5 text-[11px] text-slate-300">
                <m.icon className="w-3 h-3 mt-0.5 shrink-0 text-slate-400" />
                <span dir="auto" className="break-words min-w-0">{m.text}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {job.reasons.length > 0 && job.personalised && (
        <div>
          <div className="text-[10.5px] font-semibold text-emerald-300 mb-1 flex items-center gap-1">
            <Sparkles className="w-3 h-3" />
            {L("لماذا رُشّحت لك", "Why it was recommended", "क्यों सुझाया गया")}
          </div>
          <ul className="space-y-0.5">
            {job.reasons.map((r, i) => (
              <li key={i} dir="auto" className="flex items-start gap-1.5 text-[11px] text-slate-200 leading-snug">
                <Check className="w-3 h-3 mt-0.5 shrink-0 text-emerald-400" />
                <span className="min-w-0 break-words text-start">{r}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {job.personalised && (job.matchedSkills.length > 0 || job.missingSkills.length > 0) && (
        <div className="space-y-1.5">
          {job.matchedSkills.length > 0 && (
            <div>
              <div className="text-[10.5px] font-semibold text-slate-300 mb-1">{L("مهارات متطابقة", "Matching skills", "मिलते कौशल")}</div>
              <div className="flex flex-wrap gap-1" data-testid="matched-skills">
                {job.matchedSkills.map((s) => (
                  <span key={s} dir="ltr" className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 text-[10.5px]">
                    <Check className="w-2.5 h-2.5" />
                    {s}
                  </span>
                ))}
              </div>
            </div>
          )}
          {job.missingSkills.length > 0 && (
            <div>
              <div className="text-[10.5px] font-semibold text-slate-300 mb-1">{L("مهارات ناقصة", "Missing skills", "छूटे कौशल")}</div>
              <div className="flex flex-wrap gap-1" data-testid="missing-skills">
                {job.missingSkills.map((s) => (
                  <span key={s} dir="ltr" className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-amber-400/40 text-amber-200 text-[10.5px]">
                    <Plus className="w-2.5 h-2.5" />
                    {s}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {job.cautions.length > 0 && (
        <ul className="space-y-0.5">
          {job.cautions.map((c, i) => (
            <li key={i} dir="auto" className="flex items-start gap-1.5 text-[11px] text-amber-200/90 leading-snug">
              <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0 text-amber-300" />
              <span className="min-w-0 break-words text-start">{c}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex gap-2 pt-0.5">
        <Link
          to={ROUTES.JOBS.DETAIL(String(job.jobId))}
          onClick={onNavigate}
          data-testid="view-details"
          className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-full border border-white/15 text-slate-100 hover:bg-white/10 text-[11.5px] font-semibold"
        >
          {L("عرض التفاصيل", "View details", "विवरण देखें")}
          <ExternalLink className="w-3 h-3" />
        </Link>
        <Link
          to={ROUTES.CANDIDATE.JOB_DETAIL(job.jobId)}
          onClick={onNavigate}
          data-testid="apply"
          className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-full bg-[#00a884] hover:bg-[#06cf9c] text-white text-[11.5px] font-bold"
        >
          {L("قدّم الآن", "Apply", "आवेदन करें")}
        </Link>
      </div>
    </article>
  )
}

export function JobRecommendationCards({ data, lang, onNavigate }: Props) {
  const L = (ar: string, en: string, hi: string) => (lang === "ar" ? ar : lang === "hi" ? hi : en)
  const gaps = data.gaps.map((g) => GAP_LABELS[g]?.[lang]).filter(Boolean)
  const showTip = gaps.length > 0 && (data.status === "profile_partial" || data.status === "profile_incomplete" || data.status === "no_matches")

  return (
    <div className="space-y-2 w-full" data-testid="job-recommendations" data-status={data.status}>
      {data.recommendations.map((job) => (
        <JobCard key={job.jobId} job={job} lang={lang} onNavigate={onNavigate} />
      ))}
      {showTip && (
        <div className="rounded-xl border border-sky-400/30 bg-sky-500/10 px-3 py-2.5 text-[11.5px] text-sky-100 space-y-1.5" data-testid="profile-tip">
          <div className="flex items-start gap-1.5">
            <UserCog className="w-3.5 h-3.5 mt-0.5 shrink-0 text-sky-300" />
            <span className="leading-snug">
              {L("لترشيحات أدق، أضف إلى ملفك: ", "For more accurate matches, add to your profile: ", "अधिक सटीक सुझावों के लिए प्रोफ़ाइल में जोड़ें: ")}
              <b>{gaps.join(lang === "ar" ? "، " : ", ")}</b>
            </span>
          </div>
          <Link
            to={ROUTES.CANDIDATE.PROFILE}
            onClick={onNavigate}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-sky-400/20 hover:bg-sky-400/30 text-sky-100 font-semibold"
          >
            {L("إكمال الملف المهني", "Complete my profile", "प्रोफ़ाइल पूरी करें")}
          </Link>
        </div>
      )}
    </div>
  )
}
