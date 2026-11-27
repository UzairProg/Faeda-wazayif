"""
AI Salary and Hiring Insights for the company dashboard (deterministic, aggregate, explainable; the model is never called).

Everything shown is computed from stored records and every figure carries its sample size and its source:
  * FAEDA published (approved) vacancies: advertised salary ranges, required skills, posting dates, workplace and job type,
    and how many applications each received (counts only).
  * Admin-approved benchmark records (`market_insights`): used only when verified, non-demo, sourced, dated and in SAR,
    exactly like the candidate Market Value Calculator. Each record's own provenance, publication date and stated
    demand / availability / competition levels are shown with it.
  * The count of active candidates who list a skill, shown only when at least MIN_SUPPLY people list it (small counts are
    never shown, so no individual can be singled out).

What it never does: forecast or predict. Trends are plain historical counts of what was posted on FAEDA; they are not market
forecasts and the page says so. A statistic is shown only when its sample reaches MIN_SAMPLE; otherwise the page explains
what is missing instead of producing a number. No candidate, applicant or other company's vacancy is exposed.

Message protocol (JSON through the AI gateway, feature "hiring_insights", companies only):
    {"action": "options"}
    {"action": "insights", "role": "Software Engineer", "location": "Saudi Arabia", "industry": "", "experience": "any|entry|mid|senior"}
"""
import json
import logging
import re
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Tuple

from services.ai.job_recommendations import parse_skill_list, parse_years
from services.ai.job_search import CITY_AR, CITY_GROUPS, _has_phrase, normalize
from services.ai.market_value import (
    ACCEPTED_STATUS, BENCH_MAX_DAYS, CURRENCY, DEV_WORDS, MIN_COMPARABLES, STALE_DAYS, TECH_TOKENS, TIER_LABEL,
    BUNDLED_SEED_REASON, _confidence, _published_date, is_bundled_seed, _title_tier, resolve_location, role_family, sources_overview, title_tokens, weighted_quantile,
)

logger = logging.getLogger("faeda.ai.hiringinsights")

MIN_SAMPLE = MIN_COMPARABLES       # a statistic needs at least this many records
MIN_SUPPLY = 5                     # candidate counts below this are never shown
TOP_SKILLS = 12
MONTHS = 6
MAX_JOBS = 3000
BANDS = {"any": None, "entry": (0.0, 2.0), "mid": (3.0, 5.0), "senior": (6.0, float("inf"))}
BAND_LABEL = {"any": ("Any experience", "أي خبرة"), "entry": ("Entry level (0–2 years)", "مبتدئ (0–2 سنة)"),
              "mid": ("Mid level (3–5 years)", "متوسط (3–5 سنوات)"), "senior": ("Senior (6+ years)", "متقدم (6+ سنوات)")}

LIMITATIONS = {
    "en": ["Salary figures are ranges employers advertised on FAEDA, treated as gross monthly SAR. They are not payroll data and not what people were finally paid.",
           "Hiring activity is what was posted and applied for on FAEDA, not the whole Saudi labour market. Counts are history, not forecasts: nothing here predicts future pay, demand or hiring.",
           "A figure appears only when at least 3 records support it. With small samples the range is wide and can change a lot when a single vacancy is added.",
           "Approved benchmark records are shown with their own source and date; a record is used only when it is verified, sourced, dated and in SAR. No other salary data was added or assumed.",
           "Candidate counts reflect FAEDA's talent pool only, are shown only when at least 5 people list a skill, and are never broken down to individuals."],
    "ar": ["أرقام الرواتب هي نطاقات أعلنتها الجهات في فائدة وتُعامل كمبالغ شهرية إجمالية بالريال. وليست بيانات رواتب فعلية ولا ما دُفع في النهاية.",
           "نشاط التوظيف هو ما نُشر وقُدّم عليه في فائدة وليس سوق العمل السعودي كله. الأعداد تاريخ وليست توقعات: لا شيء هنا يتنبأ بالأجور أو الطلب أو التوظيف مستقبلاً.",
           "لا يظهر رقم إلا إذا دعمته 3 سجلات على الأقل. مع العينات الصغيرة يكون النطاق واسعاً وقد يتغير كثيراً بإضافة وظيفة واحدة.",
           "تُعرض السجلات المرجعية المعتمدة مع مصدرها وتاريخها؛ ولا يُستخدم السجل إلا إذا كان موثقاً ومنسوباً لمصدر ومؤرخاً وبالريال. لم تُضَف أو تُفترض أي بيانات رواتب أخرى.",
           "أعداد المرشحين تخص قاعدة المواهب في فائدة فقط، وتظهر فقط عندما يذكر المهارة 5 أشخاص على الأقل، ولا تُفصَّل أبداً إلى أفراد."],
}
DISCLAIMER = {
    "en": "Insights from the sources below. They describe past postings and approved records; they are not forecasts or guarantees, and not a recommendation to set any particular salary.",
    "ar": "رؤى من المصادر أدناه. وهي تصف إعلانات سابقة وسجلات معتمدة؛ وليست توقعات أو ضمانات ولا توصية بتحديد راتب معين.",
}
NO_FORECAST = {"en": "No forecasts: trends are counts of what was already posted, shown as they are.", "ar": "لا توقعات: الاتجاهات هي أعداد ما نُشر فعلاً وتُعرض كما هي."}


def _t(lang: str, en: str, ar: str) -> str:
    return ar if lang == "ar" else en


def _clean(value, limit: int) -> str:
    return " ".join(re.sub(r"<[^>]*>", " ", str(value or "")).split())[:limit]


def _round(x: float, step: int = 100) -> int:
    return int(round(x / step) * step)


# ----------------------------------------------------------------- reading the filters
def parse_filters(body: dict) -> Optional[dict]:
    role = _clean(body.get("role"), 100)
    toks, spec = title_tokens(role)
    if not role or not toks:
        return None
    experience = str(body.get("experience") or "any").lower()
    if experience not in BANDS:
        return None
    location = _clean(body.get("location"), 60)
    industry = _clean(body.get("industry"), 60)
    loc = resolve_location(location)
    family = "software" if (role_family(role) or "software" in toks or ((toks & TECH_TOKENS) and "dev" in toks)) else ""
    return {"role": role, "tokens": toks, "specific": spec, "family": family, "loc": loc, "industry": industry,
            "industry_tokens": [t for t in normalize(industry).split() if len(t) > 2], "experience": experience}


def _city_key(town: str) -> str:
    n = normalize(town)
    for cid, (_name, names) in CITY_GROUPS.items():
        if cid != "remote" and any(_has_phrase(n, normalize(x)) or normalize(x) in n for x in names):
            return cid
    return ""


def _band_ok(rng: Optional[Tuple[float, float]], band: str) -> Optional[bool]:
    """True/False for a stated experience range, None when the vacancy states none."""
    if BANDS[band] is None:
        return True
    if rng is None:
        return None
    lo, hi = BANDS[band]
    return rng[0] <= hi and rng[1] >= lo


# ----------------------------------------------------------------- data
def _load_vacancies(now: datetime) -> List[dict]:
    from services.job import Jobs
    rows = Jobs.query.filter(Jobs.status == "approved").order_by(Jobs.date_posted.desc()).limit(MAX_JOBS).all()
    out = []
    for j in rows:
        posted = j.date_posted or now
        has_salary = bool(j.salary_min and j.salary_min > 0 and j.salary_max and j.salary_max >= j.salary_min)
        workplace = normalize(j.workplace)
        out.append({"id": j.id, "title": str(j.title or ""), "city": _city_key(j.town or ""), "years": parse_years(j.skills_years),
                    "spec": normalize(f"{j.specialization or ''} {j.category or ''} {j.title or ''}"), "skills": parse_skill_list(j.required_skills),
                    "min": float(j.salary_min) if has_salary else None, "max": float(j.salary_max) if has_salary else None,
                    "mid": (j.salary_min + j.salary_max) / 2.0 if has_salary else None, "posted": posted,
                    "remote": any(k in workplace for k in ("عن بعد", "remote")), "hybrid": any(k in workplace for k in ("هجين", "hybrid")),
                    "type": _clean(j.job_type, 40)})
    return out


def _select(vacs: List[dict], f: dict, ignore: Tuple[str, ...] = ()) -> Tuple[List[dict], dict]:
    """Vacancies matching the filters (optionally ignoring one) and how many were left out because experience was unstated."""
    out, unstated = [], 0
    for v in vacs:
        tier = _title_tier(f["tokens"], f["specific"], f["family"], v["title"])
        if tier is None:
            continue
        if "location" not in ignore and f["loc"]["city"] and v["city"] != f["loc"]["cityKey"]:
            continue
        if "industry" not in ignore and f["industry_tokens"] and not all(w in v["spec"] for w in f["industry_tokens"]):
            continue
        if "experience" not in ignore:
            ok = _band_ok(v["years"], f["experience"])
            if ok is None:
                unstated += 1
                continue
            if not ok:
                continue
        out.append({**v, "tier": tier})
    return out, {"unstatedExperienceExcluded": unstated}


def _stats(vals: List[float]) -> Optional[dict]:
    if len(vals) < MIN_SAMPLE:
        return None
    w = [1.0] * len(vals)
    return {"n": len(vals), "low": _round(weighted_quantile(vals, w, 0.25)), "median": _round(weighted_quantile(vals, w, 0.5)), "high": _round(weighted_quantile(vals, w, 0.75))}


def _application_counts() -> Dict[int, int]:
    from app import db
    from services.customer import customer_jobs
    from sqlalchemy import func
    return {int(j): int(c) for j, c in db.session.query(customer_jobs.c.job_id, func.count(customer_jobs.c.id)).group_by(customer_jobs.c.job_id).all() if j is not None}


def _supply(skills: List[str]) -> Dict[str, Optional[int]]:
    """Active candidates listing each skill; None when fewer than MIN_SUPPLY (never shown)."""
    from app import db
    from services.customer import Customers
    from services.skills import Skills
    from sqlalchemy import func
    if not skills:
        return {}
    wanted = {normalize(s): s for s in skills}
    counts: Dict[str, set] = {k: set() for k in wanted}
    q = db.session.query(Skills.skill_name, Skills.customer_id).join(Customers, Customers.id == Skills.customer_id).filter(
        Customers.deleted_at.is_(None), Customers.status == "active", func.lower(Skills.skill_name).in_([s.lower() for s in skills]))
    for name, cid in q.all():
        k = normalize(name)
        if k in counts:
            counts[k].add(cid)
    return {wanted[k]: (len(v) if len(v) >= MIN_SUPPLY else None) for k, v in counts.items()}


# ----------------------------------------------------------------- sections
def _salary(sel: List[dict], vacs: List[dict], f: dict, now: datetime, lang: str) -> dict:
    li = 1 if lang == "ar" else 0
    salaried = [v for v in sel if v["mid"] is not None]
    adv = _stats([v["mid"] for v in salaried])
    section: dict = {"currency": "SAR", "period": "monthly", "advertised": None, "withSalary": len(salaried), "matching": len(sel)}
    if adv:
        ages = sorted((now - v["posted"]).days for v in salaried)
        adv.update({"observedMin": _round(min(v["min"] for v in salaried)), "observedMax": _round(max(v["max"] for v in salaried)), "newestDays": ages[0], "medianAgeDays": ages[len(ages) // 2],
                    "mix": {TIER_LABEL[t][li]: sum(1 for v in salaried if v["tier"] == t) for t in (0, 1, 2) if any(v["tier"] == t for v in salaried)}})
        section["advertised"] = adv
    else:
        section["message"] = _t(lang, f"Only {len(salaried)} matching vacanc{'y states' if len(salaried) == 1 else 'ies state'} a salary; at least {MIN_SAMPLE} are needed to show a benchmark without guessing.",
                                f"{len(salaried)} وظيفة مطابقة فقط تذكر الراتب؛ المطلوب {MIN_SAMPLE} على الأقل لعرض مرجع للرواتب دون تخمين.")
    # by location: same role / industry / experience, every city with enough salaried vacancies (a chart of medians)
    pool, _ = _select(vacs, f, ignore=("location",))
    by_city: Dict[str, List[float]] = {}
    counts: Dict[str, int] = {}
    for v in pool:
        if not v["city"]:
            continue
        counts[v["city"]] = counts.get(v["city"], 0) + 1
        if v["mid"] is not None:
            by_city.setdefault(v["city"], []).append(v["mid"])
    rows = []
    for cid, n in sorted(counts.items(), key=lambda kv: -kv[1]):
        s = _stats(by_city.get(cid, []))
        rows.append({"key": cid, "label": CITY_AR[cid] if li else CITY_GROUPS[cid][0], "vacancies": n, "withSalary": len(by_city.get(cid, [])),
                     "median": s["median"] if s else None, "low": s["low"] if s else None, "high": s["high"] if s else None})
    section["byLocation"] = rows[:10]
    # by experience band: same role / industry / location
    pool, _ = _select(vacs, f, ignore=("experience",))
    bands = []
    for key in ("entry", "mid", "senior"):
        vals = [v["mid"] for v in pool if v["mid"] is not None and _band_ok(v["years"], key)]
        n_all = sum(1 for v in pool if _band_ok(v["years"], key))
        s = _stats(vals)
        bands.append({"key": key, "label": BAND_LABEL[key][li], "vacancies": n_all, "withSalary": len(vals), "median": s["median"] if s else None, "low": s["low"] if s else None, "high": s["high"] if s else None})
    section["byExperience"] = bands
    return section


def _benchmarks(f: dict, now: datetime, lang: str) -> dict:
    """Approved records for the same role/area/experience, each with its own provenance; the rest listed as skipped with the reason."""
    from services.market_insights import MarketInsight
    li = 1 if lang == "ar" else 0
    used, skipped = [], []
    band = BANDS[f["experience"]]
    for r in MarketInsight.query.order_by(MarketInsight.id).all():
        d = r.to_dict()
        label = f"{r.role} ({r.location})"
        pub = _published_date(r.published_date or r.data_date)
        age = (now.date() - pub).days if pub else None
        tier = _title_tier(f["tokens"], f["specific"], f["family"], r.role or "")
        if tier is None and f["family"] == "software" and normalize(r.specialization or "") in ("software engineering", "frontend engineering", "backend engineering", "full stack"):
            tier = 2
        why = None
        if r.is_demo:
            why = "demo data"
        elif is_bundled_seed(r):
            why = BUNDLED_SEED_REASON
        elif (r.data_status or "") not in ACCEPTED_STATUS:
            why = "not marked as verified"
        elif not (r.source_name or r.source) or not r.published_date:
            why = "no source or publication date"
        elif (r.currency or "SAR") != CURRENCY["SA"]:
            why = "different currency (not converted)"
        elif pub is None:
            why = "publication date not understood"
        elif age is not None and age > BENCH_MAX_DAYS:
            why = "older than 3 years"
        elif tier is None:
            why = "different role"
        elif f["loc"]["city"] and normalize(r.location) not in (normalize(f["loc"]["city"]), normalize(f["loc"]["region"])):
            why = "different area"
        elif band is not None and not ((r.experience_min or 0) <= band[1] and (r.experience_max if r.experience_max is not None else 99) >= band[0]):
            why = "experience range does not overlap"
        elif f["industry_tokens"] and not all(w in normalize(f"{r.industry or ''} {r.specialization or ''}") for w in f["industry_tokens"]):
            why = "different industry"
        if why:
            skipped.append({"record": label, "reason": why})
            continue
        used.append({"role": r.role, "location": r.location, "industry": r.industry, "low": _round(r.salary_min), "high": _round(r.salary_max), "median": _round(r.median_salary or r.average_salary),
                     "experience": f"{r.experience_min}–{r.experience_max}", "match": TIER_LABEL[tier][li], "source": d["source_name"], "provider": d["provider"], "url": d["source_url"],
                     "license": d["license"], "published": r.published_date, "ageDays": age, "methodology": d["methodology"], "status": d["data_status"],
                     "demandLevel": r.demand_level, "talentAvailability": r.talent_availability, "hiringCompetition": r.hiring_competition, "skills": d["skills"][:10]})
    return {"records": used, "skipped": skipped[:8], "note": _t(lang, "Demand, availability and competition levels are as stated by each record's own source, not computed by FAEDA.",
                                                                  "مستويات الطلب والتوافر والمنافسة كما وردت في مصدر كل سجل وليست محسوبة من فائدة.")}


def _skills(sel: List[dict], lang: str) -> dict:
    listing = [v for v in sel if v["skills"]]
    section: dict = {"vacanciesConsidered": len(sel), "withSkills": len(listing), "top": [], "supplyNote": _t(lang, f"Candidate counts are shown only when at least {MIN_SUPPLY} active candidates list the skill.", f"تظهر أعداد المرشحين فقط عندما يذكر المهارة {MIN_SUPPLY} مرشحين نشطين على الأقل.")}
    if len(listing) < MIN_SAMPLE:
        section["message"] = _t(lang, f"Only {len(listing)} matching vacanc{'y lists' if len(listing) == 1 else 'ies list'} required skills; at least {MIN_SAMPLE} are needed to show which skills are in demand.",
                                f"{len(listing)} وظيفة مطابقة فقط تذكر المهارات المطلوبة؛ المطلوب {MIN_SAMPLE} على الأقل لإظهار المهارات المطلوبة.")
        return section
    count: Dict[str, int] = {}
    shown: Dict[str, str] = {}
    for v in listing:
        seen = set()
        for s in v["skills"]:
            k = normalize(s)
            if not k or k in seen:
                continue
            seen.add(k)
            count[k] = count.get(k, 0) + 1
            shown.setdefault(k, _clean(s, 40))
    ranked = sorted(count.items(), key=lambda kv: (-kv[1], kv[0]))[:TOP_SKILLS]
    supply = _supply([shown[k] for k, _ in ranked])
    section["top"] = [{"skill": shown[k], "vacancies": n, "sharePercent": round(100 * n / len(listing)), "candidates": supply.get(shown[k])} for k, n in ranked]
    return section


def _trends(sel: List[dict], vacs: List[dict], apps: Dict[int, int], now: datetime, lang: str) -> dict:
    li = 1 if lang == "ar" else 0
    month_starts = []
    y, m = now.year, now.month
    for _ in range(MONTHS):
        month_starts.append((y, m))
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    month_starts.reverse()

    def monthly(items):
        c = {k: 0 for k in month_starts}
        for v in items:
            k = (v["posted"].year, v["posted"].month)
            if k in c:
                c[k] += 1
        return c
    mine, allj = monthly(sel), monthly(vacs)
    by_month = [{"month": f"{y}-{m:02d}", "matching": mine[(y, m)], "allVacancies": allj[(y, m)]} for (y, m) in month_starts]
    recent = sum(1 for v in sel if (now - v["posted"]).days <= 90)
    previous = sum(1 for v in sel if 90 < (now - v["posted"]).days <= 180)
    per = sorted(apps.get(v["id"], 0) for v in sel)
    competition = {"vacancies": len(sel), "medianApplications": per[len(per) // 2] if len(per) >= MIN_SAMPLE else None, "totalApplications": sum(per) if len(per) >= MIN_SAMPLE else None}
    workplace = {"remote": sum(1 for v in sel if v["remote"]), "hybrid": sum(1 for v in sel if v["hybrid"])}
    workplace["onsite"] = len(sel) - workplace["remote"] - workplace["hybrid"]
    types: Dict[str, int] = {}
    for v in sel:
        if v["type"]:
            types[v["type"]] = types.get(v["type"], 0) + 1
    return {"postingsByMonth": by_month, "last90Days": recent, "previous90Days": previous, "competition": competition, "workplace": workplace,
            "jobTypes": [{"type": k, "count": n} for k, n in sorted(types.items(), key=lambda kv: -kv[1])[:5]],
            "note": NO_FORECAST[lang], "newestPostingDays": min(((now - v["posted"]).days for v in sel), default=None)}


def _sources(now: datetime, lang: str, used_bench: List[dict], sel: List[dict]) -> List[dict]:
    rows = sources_overview(now, lang)
    for r in rows:
        if r["id"] == "faeda_vacancies":
            r["usedFor"] = _t(lang, "Salary benchmark, skills in demand, hiring activity", "مرجع الرواتب والمهارات المطلوبة ونشاط التوظيف")
            r["matchingRecords"] = len(sel)
        elif r["id"].startswith("benchmark:") and r["id"] != "benchmark:none":
            n = sum(1 for b in used_bench if b["source"] == r["name"])
            r["matchingRecords"] = n
            if n:
                r["usedFor"] = _t(lang, "Salary benchmark and stated demand levels", "مرجع الرواتب ومستويات الطلب المعلنة")
    rows.append({"id": "faeda_candidates", "name": _t(lang, "FAEDA talent pool (counts only)", "قاعدة المواهب في فائدة (أعداد فقط)"), "type": _t(lang, "Active candidate profiles, aggregated", "ملفات مرشحين نشطة مجمّعة"), "approved": True,
                 "records": None, "newestDays": None, "oldestDays": None, "usedFor": _t(lang, "Candidates listing a skill (shown only at 5 or more)", "المرشحون الذين يذكرون مهارة (تظهر عند 5 أو أكثر)"),
                 "note": _t(lang, "No individual profile is shown or identifiable.", "لا يظهر أي ملف فردي ولا يمكن تحديده.")})
    return rows


def _confidence_block(adv: Optional[dict], sel: List[dict], f: dict, now: datetime, lang: str) -> dict:
    if not adv:
        return {"level": 0, "label": _t(lang, "Not enough data", "بيانات غير كافية"), "reasons": [_t(lang, "Too few matching vacancies state a salary", "عدد قليل جداً من الوظائف المطابقة يذكر الراتب")],
                "note": _t(lang, "No salary benchmark is shown.", "لا يُعرض مرجع للرواتب.")}
    related_only = (adv["mix"] and all(k in (TIER_LABEL[2][0], TIER_LABEL[2][1]) for k in adv["mix"]))
    spread = (adv["high"] - adv["low"]) / adv["median"] if adv["median"] else 0
    mostly_national = False
    return _confidence(adv["n"], bool(related_only), adv["newestDays"] > STALE_DAYS, mostly_national, spread, lang)


# ----------------------------------------------------------------- public API
def insights(company_id: int, f: dict, lang: str, now: Optional[datetime] = None) -> dict:
    lang = "ar" if lang == "ar" else "en"
    now = now or datetime.utcnow()
    li = 1 if lang == "ar" else 0
    base = {"type": "hiring_insights", "action": "insights", "disclaimer": DISCLAIMER[lang], "limitations": LIMITATIONS[lang], "generatedAt": now.date().isoformat(),
            "filters": {"role": f["role"], "location": f["loc"]["label"], "industry": f["industry"], "experience": f["experience"], "experienceLabel": BAND_LABEL[f["experience"]][li]}}
    if not f["loc"]["supported"]:
        return {**base, "status": "unsupported_location", "sources": sources_overview(now, lang),
                "message": _t(lang, f"We only have hiring data for Saudi Arabia, so we cannot show insights for “{f['loc']['label']}” without inventing figures.",
                              f"لدينا بيانات توظيف للمملكة العربية السعودية فقط، لذلك لا يمكننا عرض رؤى لـ«{f['loc']['label']}» دون اختلاق أرقام.")}
    vacs = _load_vacancies(now)
    sel, notes = _select(vacs, f)
    bench = _benchmarks(f, now, lang)
    salary = _salary(sel, vacs, f, now, lang)
    if not sel and not bench["records"]:
        return {**base, "status": "no_data", "sources": _sources(now, lang, [], sel), "benchmarks": bench, "matchingVacancies": 0, **notes,
                "message": _t(lang, f"No FAEDA vacancy or approved benchmark record matches “{f['role']}” with these filters, so nothing is shown rather than guessing.",
                              f"لا توجد وظيفة في فائدة ولا سجل مرجعي معتمد يطابق «{f['role']}» بهذه المرشحات، لذلك لا يُعرض شيء بدلاً من التخمين."),
                "suggestions": [_t(lang, "Try a broader role (for example “Software Developer”).", "جرّب دوراً أوسع (مثل «مطور برمجيات»)."), _t(lang, "Choose “Saudi Arabia” instead of one city, or “Any experience”.", "اختر «السعودية» بدلاً من مدينة واحدة أو «أي خبرة».")]}
    apps = _application_counts()
    conf = _confidence_block(salary["advertised"], sel, f, now, lang)
    skills = _skills(sel, lang)
    trends = _trends(sel, vacs, apps, now, lang)
    adv = salary["advertised"]
    cards = [
        {"key": "vacancies", "label": _t(lang, "Matching vacancies on FAEDA", "وظائف مطابقة في فائدة"), "value": len(sel), "unit": "", "sample": len(sel)},
        {"key": "salary", "label": _t(lang, "Median advertised salary", "وسيط الراتب المعلن"), "value": adv["median"] if adv else None, "unit": "SAR/month", "sample": salary["withSalary"],
         "detail": f"{adv['low']:,}–{adv['high']:,}" if adv else _t(lang, "Not enough salaried vacancies", "لا توجد وظائف كافية بها راتب")},
        {"key": "competition", "label": _t(lang, "Median applications per vacancy", "وسيط الطلبات لكل وظيفة"), "value": trends["competition"]["medianApplications"], "unit": "", "sample": len(sel),
         "detail": None if trends["competition"]["medianApplications"] is not None else _t(lang, "Not enough vacancies", "لا توجد وظائف كافية")},
        {"key": "recent", "label": _t(lang, "Posted in the last 90 days", "نُشرت في آخر 90 يوماً"), "value": trends["last90Days"], "unit": "", "sample": len(sel),
         "detail": _t(lang, f"{trends['previous90Days']} in the 90 days before (counts, not a forecast)", f"{trends['previous90Days']} في الـ90 يوماً السابقة (أعداد وليست توقعاً)")},
    ]
    sparse = len(sel) < MIN_SAMPLE
    text = _t(lang, f"{len(sel)} matching vacanc{'y' if len(sel) == 1 else 'ies'} found for “{f['role']}”"
                    + (f"; median advertised salary {adv['median']:,} SAR/month ({conf['label']} confidence)." if adv else "; not enough salary data for a benchmark."),
              f"وُجدت {len(sel)} وظيفة مطابقة لـ«{f['role']}»" + (f"؛ وسيط الراتب المعلن {adv['median']:,} ريال شهرياً (ثقة {conf['label']})." if adv else "؛ لا توجد بيانات رواتب كافية لمرجع."))
    return {**base, "status": "ok", "message": text, "matchingVacancies": len(sel), "lowSample": sparse, "cards": cards, "salary": salary, "benchmarks": bench, "skills": skills, "trends": trends,
            "confidence": conf, "sources": _sources(now, lang, bench["records"], sel), "freshness": {"newestVacancyDays": trends["newestPostingDays"], "stale": (trends["newestPostingDays"] or 0) > STALE_DAYS}, **notes,
            "howCalculated": [_t(lang, "Matching vacancies are FAEDA approved vacancies whose title fits the role, and the location, industry and experience filters.", "الوظائف المطابقة هي وظائف فائدة المعتمدة التي يناسب مسماها الدور ومرشحات الموقع والقطاع والخبرة."),
                              _t(lang, "Salary figures are the middle 50% (25th–75th percentile) and median of the advertised range midpoints; each needs at least 3 vacancies.", "أرقام الرواتب هي الـ50% الوسطى (المئين 25–75) والوسيط لمنتصفات النطاقات المعلنة؛ ويحتاج كل رقم 3 وظائف على الأقل."),
                              _t(lang, "Skills are counted once per vacancy; the percentage is of vacancies that list skills.", "تُحتسب المهارة مرة لكل وظيفة؛ والنسبة من الوظائف التي تذكر المهارات."),
                              _t(lang, "Amounts are rounded to the nearest 100 SAR and are gross monthly figures.", "المبالغ مقرّبة لأقرب 100 ريال وهي أرقام شهرية إجمالية.")]}


def options(lang: str, now: datetime) -> dict:
    li = 1 if lang == "ar" else 0
    vacs = _load_vacancies(now)
    titles: Dict[str, Tuple[str, int]] = {}
    specs: Dict[str, Tuple[str, int]] = {}
    from services.job import Jobs
    for j in Jobs.query.filter(Jobs.status == "approved").limit(MAX_JOBS).all():
        t = _clean(j.title, 60)
        if t:
            k = normalize(t)
            titles[k] = (titles.get(k, (t, 0))[0], titles.get(k, (t, 0))[1] + 1)
        s = _clean(j.specialization or j.category, 60)
        if s:
            k = normalize(s)
            specs[k] = (specs.get(k, (s, 0))[0], specs.get(k, (s, 0))[1] + 1)
    return {"type": "hiring_insights", "action": "options", "status": "ok", "disclaimer": DISCLAIMER[lang], "limitations": LIMITATIONS[lang],
            "roles": [t for t, _n in sorted(titles.values(), key=lambda x: (-x[1], x[0]))[:15]],
            "industries": [s for s, _n in sorted(specs.values(), key=lambda x: (-x[1], x[0]))[:15]],
            "cities": [{"key": k, "label": CITY_AR[k] if li else v[0]} for k, v in CITY_GROUPS.items() if k != "remote"],
            "experience": [{"key": k, "label": BAND_LABEL[k][li]} for k in BANDS], "vacanciesAnalysed": len(vacs), "sources": sources_overview(now, lang)}


def handle(actor, message: Optional[str], now: Optional[datetime] = None) -> Tuple[str, dict]:
    lang = "ar" if getattr(actor, "language", "en") == "ar" else "en"
    now = now or datetime.utcnow()
    bad = (_t(lang, "Please enter a role (for example “Software Engineer”) and choose valid filters.", "يرجى إدخال دور (مثل «مهندس برمجيات») واختيار مرشحات صحيحة."),
           {"type": "hiring_insights", "status": "invalid_request", "disclaimer": DISCLAIMER[lang]})
    try:
        body = json.loads(message or "")
    except (TypeError, ValueError):
        body = None
    if not isinstance(body, dict):
        return bad
    if body.get("action") == "options":
        return _t(lang, "Choose a role and filters to see hiring insights.", "اختر دوراً ومرشحات لعرض رؤى التوظيف."), options(lang, now)
    if body.get("action") != "insights":
        return bad
    f = parse_filters(body)
    if f is None:
        return bad
    data = insights(int(actor.user_id), f, lang, now)
    return data.get("message", bad[0]), data


HIRING_INSIGHTS = "hiring_insights"


def _direct(actor, message):
    from services.ai.orchestrator import DirectAnswer
    try:
        text, data = handle(actor, message)
    except Exception:  # noqa: BLE001 - never fall through to the model, never log the filters
        logger.exception("hiring insights failed")
        text = "Hiring insights are temporarily unavailable. / رؤى التوظيف غير متاحة مؤقتاً."
        data = {"type": "hiring_insights", "status": "error"}
    return DirectAnswer(text=text, data=data, model="faeda-hiring-insights")


def register_hiring_insights(orchestrator) -> None:
    from services.ai.orchestrator import AIFeature
    orchestrator.register_feature(AIFeature(
        name=HIRING_INSIGHTS,
        description="Salary benchmarks, skills in demand and hiring activity from approved data, with sources, dates and limitations (no forecasts)",
        system_prompt="The hiring insights are computed by the server from stored records; the model is not used.",
        allowed_roles=frozenset({"company"}),
        tool_names=(),
        max_output_tokens=200,
        message_aware=True,
        direct_answer=_direct,
    ))
