"""
AI Market Value Calculator: an estimated salary RANGE from approved benchmark sources (deterministic, explainable).

Sources (nothing is invented; every figure traces back to a stored record):
  1. Admin-approved benchmark records (table `market_insights`): used only when the record states its source, publisher and
     publication date, is marked verified (verified_official / verified_dataset), is not demo data, is in a currency we can
     show, and is not older than 3 years. Each record's own provenance is displayed with the estimate.
  2. FAEDA published vacancies that state a salary range (employer-stated ranges in SAR, treated as monthly). These are
     offers advertised on the platform, not payroll data, and the page says so.
  The older `salary_benchmark` table (specialisation averages) is listed as "considered, not used": it is not role-specific.

How the range is built: every comparable record gets a weight (how close its role, location, experience, skills and
industry are to the candidate's) and the estimate is the weighted middle 50% of the comparable midpoints. When too few
comparable records exist, NO figure is produced; the page says what was found and what would help.

An estimate is a market indicator, never an offer: confidence is capped below "high", and limitations are always listed.

Message protocol (JSON through the AI gateway, feature "market_value", candidates only):
    {"action": "options"}   -> profile defaults to prefill the form, cities, and the approved sources with their freshness
    {"action": "estimate", "title": "Python Developer", "location": "Riyadh", "years": 3, "industry": "", "skills": ["Django", "PostgreSQL"]}
"""
import json
import logging
import re
from datetime import date, datetime, timedelta
from typing import Dict, List, Optional, Tuple

from services.ai.interview_bank import detect_role
from services.ai.job_recommendations import parse_skill_list, parse_years
from services.ai.job_search import CITY_AR, CITY_GROUPS, _has_phrase, normalize
from services.ai.skill_gap import _catalog_key_for, clean_skills, profile_skills

logger = logging.getLogger("faeda.ai.marketvalue")

MIN_COMPARABLES = 3
SAMPLE_SHOWN = 5
STALE_DAYS = 180
BENCH_STALE_DAYS = 540
BENCH_MAX_DAYS = 3 * 365
ACCEPTED_STATUS = ("verified_official", "verified_dataset")
CURRENCY = {"SA": "SAR"}

SENIORITY = {"junior", "senior", "lead", "mid", "associate", "intern", "trainee", "principal", "staff", "head", "i", "ii", "iii", "full", "time", "remote", "and", "the", "of", "for", "in"}
DEV_WORDS = {"developer", "engineer", "programmer", "dev", "مطور", "مهندس", "مبرمج"}
TECH_TOKENS = {"software", "backend", "back", "frontend", "front", "full", "stack", "fullstack", "web", "mobile", "android", "ios", "programmer", "python", "java",
               "node", "react", "php", "golang", "laravel", "django", "flask", "angular", "vue", ".net", "c#", "swift", "kotlin", "flutter"}
SENIORITY_AR = {"junior": "مبتدئ", "mid": "متوسط", "senior": "متقدم"}
SENIOR_WORDS = {"senior", "lead", "principal", "staff", "head", "architect", "sr", "خبير", "كبير", "أول", "اول"}
OFF_ROLE = {"sales", "sale", "representative", "marketing", "accountant", "account", "recruiter", "support", "customer", "teacher", "business", "nurse", "driver", "cashier"}
JUNIOR_WORDS = {"junior", "intern", "trainee", "graduate", "jr", "مبتدئ", "متدرب"}
REGIONS = {"dammam": "Eastern Province", "khobar": "Eastern Province", "jubail": "Eastern Province"}

LIMITATIONS = {
    "en": ["This is a market indicator, not an offer: employers decide pay case by case, and negotiation, benefits and allowances change the real figure.",
           "Vacancy figures are ranges employers advertised on FAEDA, not verified payroll data, and they are treated as gross monthly amounts in SAR.",
           "Only the records listed below were used; if they are few or old, the estimate is less reliable. No other salary data was added or assumed.",
           "Your estimate can differ for reasons we cannot see: company size, certifications, performance, language skills, or the exact seniority of the role."],
    "ar": ["هذا مؤشر للسوق وليس عرضاً: تحدد الجهات الراتب حالة بحالة، والتفاوض والمزايا والبدلات تغيّر الرقم الفعلي.",
           "أرقام الوظائف هي نطاقات أعلنتها الجهات في فائدة وليست بيانات رواتب موثقة، وتُعامل كمبالغ شهرية إجمالية بالريال السعودي.",
           "استُخدمت السجلات المدرجة أدناه فقط؛ فإن كانت قليلة أو قديمة فالتقدير أقل موثوقية. لم تُضَف أو تُفترض أي بيانات رواتب أخرى.",
           "قد يختلف تقديرك لأسباب لا نراها: حجم الشركة أو الشهادات أو الأداء أو اللغات أو المستوى الدقيق للوظيفة."],
}
DISCLAIMER = {
    "en": "An estimated range from the sources below. It is not a guaranteed or promised salary, and no employer is bound by it.",
    "ar": "نطاق تقديري من المصادر أدناه. وليس راتباً مضموناً أو موعوداً به ولا تلتزم به أي جهة توظيف.",
}


def _t(lang: str, en: str, ar: str) -> str:
    return ar if lang == "ar" else en


# ----------------------------------------------------------------- statistics
def weighted_quantile(values: List[float], weights: List[float], q: float) -> float:
    pairs = sorted(zip(values, weights))
    total = sum(w for _v, w in pairs)
    target, run = q * total, 0.0
    for v, w in pairs:
        run += w
        if run >= target - 1e-9:
            return v
    return pairs[-1][0]


def _round(x: float, step: int = 100) -> int:
    return int(round(x / step) * step)


# ----------------------------------------------------------------- reading the request
def title_tokens(title: str) -> Tuple[set, set]:
    """(all significant tokens, specific tokens). developer/engineer/programmer are one family ("dev")."""
    toks = [t for t in normalize(title).replace("-", " ").split() if t not in SENIORITY and len(t) > 1]
    allt = {"dev" if t in DEV_WORDS else t for t in toks}
    return allt, {t for t in allt if t != "dev"}


def resolve_location(text: str) -> dict:
    n = normalize(text)
    for cid, (name, names) in CITY_GROUPS.items():
        if cid != "remote" and any(_has_phrase(n, normalize(x)) for x in names):
            return {"supported": True, "country": "SA", "city": name, "cityKey": cid, "region": REGIONS.get(cid, name), "label": name, "national": False}
    if not n or any(w in n for w in ("saudi", "ksa", "السعوديه", "المملكه")) or "remote" in n or "عن بعد" in n:
        return {"supported": True, "country": "SA", "city": "", "cityKey": "", "region": "", "label": "Saudi Arabia", "national": True}
    return {"supported": False, "country": "", "city": "", "cityKey": "", "region": "", "label": text.strip()[:60], "national": False}


def role_family(title: str) -> str:
    role = detect_role(title)
    return "software" if role in ("python_developer", "frontend_developer", "backend_developer") else ""


def _title_tier(typed_all: set, typed_specific: set, family: str, job_title: str) -> Optional[int]:
    """0 = same role, 1 = same specialty, 2 = related technology role, None = not comparable."""
    jt, _ = title_tokens(job_title)
    raw = set(normalize(job_title).replace("-", " ").split())
    if (raw & OFF_ROLE) and not (typed_all & OFF_ROLE):          # "Software Sales Representative" is not a software role
        return None
    if typed_all and typed_all <= jt:
        return 0
    if typed_specific and typed_specific <= jt:
        return 1
    if family == "software":
        has_tech = bool(raw & TECH_TOKENS) or "full stack" in normalize(job_title)
        has_dev = bool(raw & DEV_WORDS) or "software" in raw or "programmer" in raw
        if has_tech and has_dev:
            return 2
    return None


def seniority_of(title: str, years: Optional[float] = None) -> str:
    raw = set(normalize(title).replace("-", " ").split())
    if raw & SENIOR_WORDS:
        return "senior"
    if raw & JUNIOR_WORDS:
        return "junior"
    if years is None:
        return "mid"
    return "junior" if years < 2 else ("mid" if years <= 5 else "senior")


def _seniority_weight(expected: str, found: str) -> float:
    if expected == found:
        return 1.0
    return 0.3 if {expected, found} == {"junior", "senior"} else 0.6


def _exp_weight(years: float, rng: Optional[Tuple[float, float]]) -> Tuple[float, str]:
    if rng is None:
        return 0.4, "unstated"
    lo, hi = rng
    if lo <= years <= hi:
        return 1.0, "in band"
    gap = lo - years if years < lo else years - hi
    if gap <= 1:
        return 0.6, "adjacent"
    if gap <= 2:
        return 0.3, "near"
    return 0.0, "outside"


TIER_WEIGHT = {0: 1.0, 1: 0.8, 2: 0.5}
TIER_LABEL = {0: ("same role", "نفس الدور"), 1: ("same specialty", "نفس التخصص"), 2: ("related technology roles", "أدوار تقنية قريبة")}


def _skill_hits(user_skills: List[str], listed: List[str]) -> float:
    """+0.5 per user skill the record lists by name, +0.25 when it lists a different skill of the same area."""
    bonus = 0.0
    names = [normalize(s) for s in listed]
    keys = {_catalog_key_for(s) for s in listed} - {None}
    for u in user_skills:
        nu = normalize(u)
        if any(nu == n or _has_phrase(n, nu) or _has_phrase(nu, n) for n in names if n):
            bonus += 0.5
        elif _catalog_key_for(u) in keys:
            bonus += 0.25
    return min(bonus, 1.5)


# ----------------------------------------------------------------- source 1: vacancies
def vacancy_comparables(ctx: dict, now: datetime) -> List[dict]:
    from services.job import Jobs
    rows = Jobs.query.filter(Jobs.status == "approved", Jobs.salary_min > 0, Jobs.salary_max >= Jobs.salary_min).order_by(Jobs.date_posted.desc()).limit(1500).all()
    out = []
    for j in rows:
        tier = _title_tier(ctx["tokens"], ctx["specific"], ctx["family"], j.title or "")
        if tier is None:
            continue
        ew, ecat = _exp_weight(ctx["years"], parse_years(j.skills_years))
        if ew == 0:
            continue
        town = normalize(j.town)
        same_city = bool(ctx["loc"]["city"]) and any(_has_phrase(town, normalize(x)) or normalize(x) in town for x in CITY_GROUPS[ctx["loc"]["cityKey"]][1])
        remote = any(k in normalize(j.workplace) for k in ("عن بعد", "remote"))
        lw = 1.0 if (same_city or ctx["loc"]["national"]) else (0.8 if remote else 0.6)
        listed = parse_skill_list(j.required_skills)
        sk = _skill_hits(ctx["skills"], listed)
        sen = seniority_of(j.title or "")
        sw = _seniority_weight(ctx["seniority"], sen)
        spec = normalize(f"{j.specialization or ''} {j.category or ''} {j.title or ''}")
        iw = 1.3 if (ctx["industry"] and all(_has_phrase(spec, w) or w in spec for w in ctx["industry_tokens"])) else 1.0
        weight = TIER_WEIGHT[tier] * ew * lw * sw * (1 + sk) * iw
        posted = j.date_posted or now
        out.append({"id": j.id, "title": str(j.title or "")[:100], "town": str(j.town or "")[:60], "tier": tier, "weight": weight, "min": float(j.salary_min), "max": float(j.salary_max),
                    "mid": (j.salary_min + j.salary_max) / 2.0, "sameCity": same_city, "expBand": ecat, "skillBonus": sk, "seniority": sen, "seniorityWeight": sw, "industry": iw > 1.0,
                    "age": max(0, (now - posted).days), "posted": posted, "listed": listed})
    return out


def _summarise_vacancies(comps: List[dict], now: datetime) -> dict:
    vals = [c["mid"] for c in comps]
    w = [c["weight"] for c in comps]
    ages = sorted(c["age"] for c in comps)
    return {"n": len(comps), "low": weighted_quantile(vals, w, 0.25), "median": weighted_quantile(vals, w, 0.5), "high": weighted_quantile(vals, w, 0.75),
            "observedMin": min(c["min"] for c in comps), "observedMax": max(c["max"] for c in comps), "newest": min(ages), "oldest": max(ages), "medianAge": ages[len(ages) // 2],
            "byTier": {t: sum(1 for c in comps if c["tier"] == t) for t in (0, 1, 2)}, "sameCity": sum(1 for c in comps if c["sameCity"])}


# ----------------------------------------------------------------- source 2: approved benchmark records
BUNDLED_SEED_REASON = "bundled sample data, not independently verified"


def is_bundled_seed(r) -> bool:
    """True for a record that is one of the sample benchmarks bundled with the code (services/market_data_service.DEFAULT_BENCHMARKS).

    Those rows label themselves "verified official" but carry no evidence of that, so they are never treated as approved data.
    Records an administrator adds or edits (different role / area / figures) are judged on their own labels as before."""
    from services.market_data_service import DEFAULT_BENCHMARKS
    key = (normalize(r.role), normalize(r.location), float(r.salary_min or 0), float(r.salary_max or 0))
    return any(key == (normalize(b["role"]), normalize(b["location"]), float(b["salary_min"]), float(b["salary_max"])) for b in DEFAULT_BENCHMARKS)


def _published_date(text: Optional[str]) -> Optional[date]:
    s = (text or "").strip()
    m = re.fullmatch(r"(\d{4})-Q([1-4])", s)
    if m:
        y, q = int(m.group(1)), int(m.group(2))
        return date(y, q * 3, 31 if q in (1, 4) else 30)
    for fmt in ("%Y-%m-%d", "%Y-%m", "%Y"):
        try:
            d = datetime.strptime(s, fmt).date()
            return d if fmt == "%Y-%m-%d" else (date(d.year, d.month, 28) if fmt == "%Y-%m" else date(d.year, 12, 31))
        except ValueError:
            continue
    return None


def benchmark_rows(ctx: dict, now: datetime) -> Tuple[List[dict], List[dict]]:
    """(usable comparable records, skipped records with the reason). Only verified, non-demo, dated, sourced records are used."""
    from services.market_insights import MarketInsight
    usable, skipped = [], []
    for r in MarketInsight.query.order_by(MarketInsight.id).all():
        d = r.to_dict()
        label = f"{r.role} ({r.location})"
        why = None
        if r.is_demo:
            why = "demo data"
        elif is_bundled_seed(r):
            why = BUNDLED_SEED_REASON
        elif (r.data_status or "") not in ACCEPTED_STATUS:
            why = "not marked as verified"
        elif not (r.source_name or r.source) or not r.published_date:
            why = "no source or publication date"
        elif (r.currency or "SAR") != CURRENCY.get(ctx["loc"]["country"], "SAR"):
            why = "different currency (not converted)"
        pub = _published_date(r.published_date or r.data_date)
        age = (now.date() - pub).days if pub else None
        if why is None and age is not None and age > BENCH_MAX_DAYS:
            why = "older than 3 years"
        if why is None and pub is None:
            why = "publication date not understood"
        tier = _title_tier(ctx["tokens"], ctx["specific"], ctx["family"], r.role or "")
        if why is None and tier is None:
            # a related record by specialisation (e.g. Software Engineering for a software role)
            if ctx["family"] == "software" and normalize(r.specialization or "") in ("software engineering", "frontend engineering", "backend engineering", "full stack"):
                tier = 2
        if why is None and tier is None:
            why = "different role"
        ew, ecat = (1.0, "in band") if False else (0.0, "")
        if why is None:
            ew, ecat = _exp_weight(ctx["years"], (float(r.experience_min or 0), float(r.experience_max if r.experience_max is not None else 99)))
            if ew == 0:
                why = f"experience outside {r.experience_min}–{r.experience_max} years"
        loc = normalize(r.location)
        area_match = bool(ctx["loc"]["city"]) and loc in (normalize(ctx["loc"]["city"]), normalize(ctx["loc"]["region"]))
        if why is None and ctx["loc"]["city"] and not area_match:
            why = "different area"
        if why:
            skipped.append({"record": label, "reason": why})
            continue
        listed = d["skills"]
        sk = _skill_hits(ctx["skills"], listed)
        sw = _seniority_weight(ctx["seniority"], seniority_of(r.role or ""))
        weight = TIER_WEIGHT[tier] * ew * sw * (1.0 if (area_match or ctx["loc"]["national"]) else 0.6) * (1 + sk)
        usable.append({"id": r.id, "role": r.role, "tier": tier, "weight": weight, "min": float(r.salary_min), "max": float(r.salary_max),
                       "median": float(r.median_salary or r.average_salary), "average": float(r.average_salary), "location": r.location, "expMin": r.experience_min, "expMax": r.experience_max,
                       "sourceName": d["source_name"], "provider": d["provider"], "url": d["source_url"], "license": d["license"], "published": r.published_date,
                       "methodology": d["methodology"], "status": d["data_status"], "age": age, "currency": r.currency or "SAR", "areaMatch": area_match, "skillBonus": sk})
    return usable, skipped


# ----------------------------------------------------------------- the estimate
def _confidence(n: int, related_only: bool, stale: bool, mostly_national: bool, spread: float, lang: str) -> dict:
    points = 1 if n < 6 else (2 if n < 12 else 3)
    reasons = [_t(lang, f"{n} comparable record{'s' if n != 1 else ''} used", f"استُخدم {n} سجل مقارن")]
    if related_only:
        points -= 1
        reasons.append(_t(lang, "Mostly related roles, not the exact role", "أدوار قريبة في الغالب وليست نفس الدور بالضبط"))
    if stale:
        points -= 1
        reasons.append(_t(lang, f"The newest records are older than {STALE_DAYS // 30} months", f"أحدث السجلات أقدم من {STALE_DAYS // 30} أشهر"))
    if mostly_national:
        points -= 1
        reasons.append(_t(lang, "Few records from your city; the rest are from elsewhere in Saudi Arabia", "سجلات قليلة من مدينتك والباقي من مناطق أخرى في السعودية"))
    if spread > 0.6:
        points -= 1
        reasons.append(_t(lang, "The records differ widely, so the range is wide", "تتباين السجلات كثيراً لذلك النطاق واسع"))
    points = max(0, min(3, points))
    labels = [("Very low", "منخفضة جداً"), ("Low", "منخفضة"), ("Moderate", "متوسطة"), ("Fairly good", "جيدة نسبياً")]
    return {"level": points, "label": labels[points][1 if lang == "ar" else 0], "reasons": reasons,
            "note": _t(lang, "Confidence is never rated \"high\": this is an estimate from limited public and platform data.", "لا تُصنَّف الثقة أبداً «عالية»: هذا تقدير من بيانات منصة وبيانات عامة محدودة.")}


def build_context(customer_id: Optional[int], title: str, location: str, years, industry: str, skills) -> Optional[dict]:
    title = " ".join(re.sub(r"<[^>]*>", " ", str(title or "")).split())[:100]
    location = " ".join(re.sub(r"<[^>]*>", " ", str(location or "")).split())[:60]
    industry = " ".join(re.sub(r"<[^>]*>", " ", str(industry or "")).split())[:60]
    try:
        years = float(years)
    except (TypeError, ValueError):
        return None
    if not title or not (0 <= years <= 50) or (skills is not None and not isinstance(skills, list)):
        return None
    toks, spec = title_tokens(title)
    if not toks:
        return None
    return {"title": title, "tokens": toks, "specific": spec, "family": role_family(title), "years": years, "loc": resolve_location(location), "industry": industry,
            "industry_tokens": [t for t in normalize(industry).split() if len(t) > 2], "skills": clean_skills(skills or []), "seniority": seniority_of(title, years)}


def estimate(ctx: dict, lang: str, now: Optional[datetime] = None) -> dict:
    lang = "ar" if lang == "ar" else "en"
    li = 1 if lang == "ar" else 0
    now = now or datetime.utcnow()
    base = {"type": "market_value", "action": "estimate", "disclaimer": DISCLAIMER[lang], "limitations": LIMITATIONS[lang],
            "input": {"title": ctx["title"], "location": ctx["loc"]["label"], "years": ctx["years"], "industry": ctx["industry"], "skills": ctx["skills"]}}
    if not ctx["loc"]["supported"]:
        return {**base, "status": "unsupported_location", "sources": sources_overview(now, lang),
                "message": _t(lang, f"We only have salary data for Saudi Arabia, so we cannot estimate for “{ctx['loc']['label']}” without inventing figures.",
                              f"لدينا بيانات رواتب للمملكة العربية السعودية فقط، لذلك لا يمكننا التقدير لـ«{ctx['loc']['label']}» دون اختلاق أرقام.")}

    vac = vacancy_comparables(ctx, now)
    bench, skipped = benchmark_rows(ctx, now)
    sources = sources_overview(now, lang)
    currency = CURRENCY.get(ctx["loc"]["country"], "SAR")
    ev = {"loc": ctx["loc"]}

    vsum = _summarise_vacancies(vac, now) if len(vac) >= MIN_COMPARABLES else None
    best_bench = min((b["tier"] for b in bench), default=None)
    # which source gives the headline: a benchmark for the same role/specialty, else enough vacancies, else a related benchmark
    headline = "benchmark" if best_bench in (0, 1) else ("vacancies" if vsum else ("benchmark" if bench else None))

    if headline is None:
        found = len(vac)
        return {**base, "status": "insufficient_data", "currency": currency, "sources": sources, "skippedRecords": skipped[:8],
                "found": {"vacancies": found, "benchmarks": len(bench)},
                "message": _t(lang, f"There is not enough comparable salary data to estimate a range for “{ctx['title']}” without guessing "
                                    f"(found {found} comparable vacanc{'y' if found == 1 else 'ies'} with a stated salary and {len(bench)} approved benchmark record{'s' if len(bench) != 1 else ''}; at least {MIN_COMPARABLES} are needed).",
                              f"لا توجد بيانات رواتب مقارنة كافية لتقدير نطاق لـ«{ctx['title']}» دون تخمين "
                              f"(وُجد {found} وظيفة مقارنة بها راتب معلن و{len(bench)} سجل مرجعي معتمد؛ المطلوب {MIN_COMPARABLES} على الأقل)."),
                "suggestions": [_t(lang, "Try a broader job title (for example “Software Developer”).", "جرّب مسمى وظيفياً أوسع (مثل «مطور برمجيات»)."),
                                _t(lang, "Try “Saudi Arabia” instead of a single city.", "جرّب «السعودية» بدلاً من مدينة واحدة."),
                                _t(lang, "Check back later: new vacancies and benchmark records are added over time.", "تحقق لاحقاً: تُضاف وظائف وسجلات مرجعية جديدة مع الوقت.")]}

    if headline == "benchmark":
        rows = [b for b in bench if b["tier"] == (best_bench if best_bench is not None else 2)] or bench
        w = [r["weight"] for r in rows]
        low = sum(r["min"] * r["weight"] for r in rows) / sum(w)
        high = sum(r["max"] * r["weight"] for r in rows) / sum(w)
        med = sum(r["median"] * r["weight"] for r in rows) / sum(w)
        n = len(rows)
        basis = _t(lang, "the stated minimum–maximum of the approved benchmark record(s)", "الحد الأدنى والأقصى المعلنان في السجل/السجلات المرجعية المعتمدة")
        newest_age = min((r["age"] for r in rows if r["age"] is not None), default=None)
        related_only = all(r["tier"] == 2 for r in rows)
        stale = newest_age is not None and newest_age > BENCH_STALE_DAYS
        spread = (high - low) / med if med else 0
        mostly_national = not any(r["areaMatch"] for r in rows) and not ctx["loc"]["national"]
        est = {"low": _round(low), "median": _round(med), "high": _round(high), "observedMin": _round(min(r["min"] for r in rows)), "observedMax": _round(max(r["max"] for r in rows)), "sampleSize": n}
        fresh = {"newestDays": newest_age, "oldestDays": max((r["age"] for r in rows if r["age"] is not None), default=None), "stale": stale}
        mix = {TIER_LABEL[t][li]: sum(1 for r in rows if r["tier"] == t) for t in (0, 1, 2) if any(r["tier"] == t for r in rows)}
    else:
        s = vsum
        est = {"low": _round(s["low"]), "median": _round(s["median"]), "high": _round(s["high"]), "observedMin": _round(s["observedMin"]), "observedMax": _round(s["observedMax"]), "sampleSize": s["n"]}
        basis = _t(lang, "the middle 50% of the comparable vacancies' salary-range midpoints, weighted by how close each is to your profile",
                   "الـ50% الوسطى من منتصفات نطاقات رواتب الوظائف المقارنة، موزونة بمدى قربها من ملفك")
        related_only = (s["byTier"][0] + s["byTier"][1]) < MIN_COMPARABLES
        stale = s["newest"] > STALE_DAYS
        spread = (s["high"] - s["low"]) / s["median"] if s["median"] else 0
        mostly_national = (not ctx["loc"]["national"]) and s["sameCity"] < MIN_COMPARABLES
        fresh = {"newestDays": s["newest"], "oldestDays": s["oldest"], "medianDays": s["medianAge"], "stale": stale}
        mix = {TIER_LABEL[t][li]: s["byTier"][t] for t in (0, 1, 2) if s["byTier"][t]}
        n = s["n"]

    conf = _confidence(n, related_only, stale, mostly_national, spread, lang)

    # factors that shaped the estimate, each with what was found
    factors = [{"key": "role", "label": _t(lang, "Role match", "تطابق الدور"), "detail": ", ".join(f"{k}: {v}" for k, v in mix.items()) or "-",
                "effect": _t(lang, "Same-role records count fully, same-specialty 0.8, related roles 0.5.", "سجلات نفس الدور تُحتسب كاملة، ونفس التخصص 0.8، والأدوار القريبة 0.5.")}]
    if headline == "vacancies":
        factors.append({"key": "location", "label": _t(lang, "Location", "الموقع"), "detail": _t(lang, f"{vsum['sameCity']} of {vsum['n']} comparable vacancies are in {ctx['loc']['label']}" if not ctx["loc"]["national"] else f"{vsum['n']} comparable vacancies across Saudi Arabia", f"{vsum['sameCity']} من {vsum['n']} وظيفة مقارنة في {ctx['loc']['label']}" if not ctx["loc"]["national"] else f"{vsum['n']} وظيفة مقارنة في المملكة"),
                        "effect": _t(lang, "Same-city vacancies count fully; elsewhere in Saudi Arabia 0.6 (remote 0.8).", "وظائف نفس المدينة تُحتسب كاملة؛ وفي بقية المملكة 0.6 (عن بعد 0.8).")})
        bands = {}
        for c in vac:
            bands[c["expBand"]] = bands.get(c["expBand"], 0) + 1
        factors.append({"key": "experience", "label": _t(lang, "Experience", "الخبرة"), "detail": _t(lang, f"For {ctx['years']:g} years: {bands.get('in band', 0)} vacancies ask for a range containing it, {bands.get('adjacent', 0) + bands.get('near', 0)} a nearby range, {bands.get('unstated', 0)} state none", f"لخبرة {ctx['years']:g} سنة: {bands.get('in band', 0)} وظيفة تطلب نطاقاً يتضمنها و{bands.get('adjacent', 0) + bands.get('near', 0)} نطاقاً قريباً و{bands.get('unstated', 0)} لا تذكر ذلك"),
                        "effect": _t(lang, "A range containing your years counts fully, an adjacent one 0.6, a near one 0.3, none stated 0.4.", "النطاق الذي يتضمن سنواتك يُحتسب كاملاً والمجاور 0.6 والقريب 0.3 وغير المذكور 0.4.")})
        sen_counts = {k: sum(1 for c in vac if c["seniority"] == k) for k in ("junior", "mid", "senior")}
        factors.append({"key": "seniority", "label": _t(lang, "Seniority", "المستوى الوظيفي"),
                        "detail": _t(lang, f"Treated as {ctx['seniority']} level ({ctx['years']:g} years); comparable vacancies: {sen_counts['junior']} junior, {sen_counts['mid']} mid, {sen_counts['senior']} senior",
                                     f"يُعامل كمستوى {SENIORITY_AR[ctx['seniority']]} ({ctx['years']:g} سنة)؛ الوظائف المقارنة: {sen_counts['junior']} مبتدئ و{sen_counts['mid']} متوسط و{sen_counts['senior']} متقدم"),
                        "effect": _t(lang, "A different seniority level counts 0.6 (junior vs senior 0.3).", "المستوى المختلف يُحتسب 0.6 (مبتدئ مقابل متقدم 0.3).")})
        skill_rows = []
        for u in ctx["skills"]:
            nu = normalize(u)
            with_ = [c["mid"] for c in vac if any(nu == normalize(x) or _has_phrase(normalize(x), nu) for x in c["listed"])]
            without = [c["mid"] for c in vac if c["mid"] not in with_]
            row = {"skill": u, "listing": len(with_)}
            if len(with_) >= 3 and len(without) >= 3:
                a, b = sorted(with_)[len(with_) // 2], sorted(without)[len(without) // 2]
                row["observedDifferencePercent"] = round(100 * (a - b) / b) if b else None
            skill_rows.append(row)
        factors.append({"key": "skills", "label": _t(lang, "Your skills", "مهاراتك"), "skills": skill_rows,
                        "detail": _t(lang, f"{sum(1 for c in vac if c['skillBonus'] > 0)} of {vsum['n']} comparable vacancies list at least one of your skills", f"{sum(1 for c in vac if c['skillBonus'] > 0)} من {vsum['n']} وظيفة مقارنة تذكر مهارة واحدة على الأقل من مهاراتك"),
                        "effect": _t(lang, "A vacancy listing your skills counts more (+0.5 each). Differences are shown only when at least 3 vacancies are on each side.", "الوظيفة التي تذكر مهاراتك تُحتسب أكثر (+0.5 لكل مهارة). تظهر الفروق فقط عند وجود 3 وظائف على الأقل في كل جانب.")})
        if ctx["industry"]:
            hits = sum(1 for c in vac if c["industry"])
            factors.append({"key": "industry", "label": _t(lang, "Industry", "القطاع"), "detail": _t(lang, f"{hits} comparable vacancies mention “{ctx['industry']}”" if hits else f"No comparable vacancy mentions “{ctx['industry']}”, so industry did not change the estimate",
                                                                                                    f"{hits} وظيفة مقارنة تذكر «{ctx['industry']}»" if hits else f"لا توجد وظيفة مقارنة تذكر «{ctx['industry']}» لذلك لم يغيّر القطاع التقدير"),
                            "effect": _t(lang, "Vacancies matching your industry count 1.3×.", "الوظائف المطابقة لقطاعك تُحتسب 1.3 ضعف.")})
    else:
        factors.append({"key": "location", "label": _t(lang, "Location", "الموقع"), "detail": _t(lang, f"Benchmark area: {', '.join(sorted({r['location'] for r in rows}))}", f"منطقة المرجع: {'، '.join(sorted({r['location'] for r in rows}))}"), "effect": ""})
        factors.append({"key": "experience", "label": _t(lang, "Experience", "الخبرة"), "detail": _t(lang, f"Benchmark covers {rows[0]['expMin']}–{rows[0]['expMax']} years; you entered {ctx['years']:g}", f"المرجع يغطي {rows[0]['expMin']}–{rows[0]['expMax']} سنة؛ وأدخلت {ctx['years']:g}"), "effect": ""})
    factors.append({"key": "freshness", "label": _t(lang, "Data freshness", "حداثة البيانات"),
                    "detail": _t(lang, f"Newest record is {fresh['newestDays']} days old" if fresh["newestDays"] is not None else "Publication date unknown", f"أحدث سجل عمره {fresh['newestDays']} يوماً" if fresh["newestDays"] is not None else "تاريخ النشر غير معروف"),
                    "effect": _t(lang, f"Records older than {STALE_DAYS // 30} months lower the confidence rating.", f"السجلات الأقدم من {STALE_DAYS // 30} أشهر تخفض تصنيف الثقة.")})
    factors.append({"key": "spread", "label": _t(lang, "Spread of the data", "تشتت البيانات"), "detail": f"{round(spread * 100)}%",
                    "effect": _t(lang, "The width of the range relative to the median: a wide range means pay varies a lot.", "عرض النطاق نسبة إلى الوسيط: النطاق الواسع يعني تفاوتاً كبيراً في الأجور.")})

    # cross-check with the other source
    cross = None
    if headline == "vacancies" and bench:
        b = bench[0]
        overlaps = not (b["max"] < est["low"] or b["min"] > est["high"])
        cross = {"source": b["sourceName"], "role": b["role"], "low": _round(b["min"]), "high": _round(b["max"]), "overlaps": overlaps,
                 "note": _t(lang, "A related approved benchmark record " + ("overlaps" if overlaps else "does not overlap") + " this estimate; it is a different role, so treat it as context only.",
                            "سجل مرجعي معتمد قريب " + ("يتقاطع" if overlaps else "لا يتقاطع") + " مع هذا التقدير؛ وهو دور مختلف لذا اعتبره سياقاً فقط.")}
    elif headline == "benchmark" and vsum:
        overlaps = not (vsum["observedMax"] < est["low"] or vsum["observedMin"] > est["high"])
        cross = {"source": "FAEDA published vacancies", "role": ctx["title"], "low": _round(vsum["low"]), "high": _round(vsum["high"]), "overlaps": overlaps, "note": ""}

    examples = sorted([c for c in vac if c["tier"] == min(c2["tier"] for c2 in vac)] if vac else [], key=lambda c: -c["weight"])[:SAMPLE_SHOWN]
    sample = [{"title": c["title"], "town": c["town"], "min": int(c["min"]), "max": int(c["max"]), "ageDays": c["age"]} for c in examples]
    used = {"vacancies": headline == "vacancies" or (vsum is not None and headline == "benchmark"), "benchmarks": bool(bench)}
    steps = [_t(lang, f"Found {len(vac)} published vacancies with a stated salary that match the role, and {len(bench)} approved benchmark record(s).", f"وُجدت {len(vac)} وظيفة منشورة بها راتب معلن تطابق الدور و{len(bench)} سجل مرجعي معتمد."),
             _t(lang, f"Headline range built from {basis}.", f"بُني النطاق الرئيسي من {basis}."),
             _t(lang, "Amounts are rounded to the nearest 100 and are monthly gross figures.", "المبالغ مقرّبة لأقرب 100 وهي أرقام شهرية إجمالية.")]
    return {**base, "status": "ok", "currency": currency, "period": "monthly", "estimate": est, "basis": basis, "headlineSource": headline,
            "confidence": conf, "factors": factors, "freshness": fresh, "crossCheck": cross, "sampleVacancies": sample, "sources": sources, "skippedRecords": skipped[:8],
            "howCalculated": steps, "used": used,
            "periodNote": _t(lang, "Gross monthly amounts in SAR, as stated in the sources.", "مبالغ شهرية إجمالية بالريال السعودي كما وردت في المصادر.")}


# ----------------------------------------------------------------- sources overview
def sources_overview(now: datetime, lang: str) -> List[dict]:
    from services.job import Jobs
    from services.market_insights import MarketInsight
    out = []
    jobs = Jobs.query.filter(Jobs.status == "approved", Jobs.salary_min > 0).all()
    dates = [j.date_posted for j in jobs if j.date_posted]
    out.append({"id": "faeda_vacancies", "name": _t(lang, "FAEDA published vacancies with a stated salary", "وظائف فائدة المنشورة ذات الراتب المعلن"), "type": _t(lang, "Employer-stated salary ranges on this platform", "نطاقات رواتب معلنة من الجهات على هذه المنصة"),
                "approved": True, "records": len(jobs), "newestDays": (now - max(dates)).days if dates else None, "oldestDays": (now - min(dates)).days if dates else None, "currency": "SAR",
                "note": _t(lang, "Advertised ranges, not payroll data. Treated as gross monthly SAR.", "نطاقات معلنة وليست بيانات رواتب. تُعامل كمبالغ شهرية إجمالية بالريال.")})
    groups: Dict[str, dict] = {}
    for r in MarketInsight.query.all():
        d = r.to_dict()
        seed = is_bundled_seed(r)
        ok = (not r.is_demo) and (not seed) and (r.data_status in ACCEPTED_STATUS) and bool(d["source_name"]) and bool(r.published_date)
        g = groups.setdefault(d["source_name"], {"id": "benchmark:" + normalize(d["source_name"])[:40], "name": d["source_name"], "type": _t(lang, "Approved benchmark records", "سجلات مرجعية معتمدة"), "approved": ok, "records": 0,
                                                   "provider": d["provider"], "url": d["source_url"], "license": d["license"], "published": r.published_date, "methodology": d["methodology"], "status": d["data_status"],
                                                   "newestDays": None, "oldestDays": None, "demoRecords": 0, "bundledSeedRecords": 0})
        g["records"] += 1
        g["bundledSeedRecords"] += 1 if seed else 0
        g["demoRecords"] += 1 if r.is_demo else 0
        g["approved"] = g["approved"] and ok
        pub = _published_date(r.published_date)
        if pub:
            age = (now.date() - pub).days
            g["newestDays"] = age if g["newestDays"] is None else min(g["newestDays"], age)
            g["oldestDays"] = age if g["oldestDays"] is None else max(g["oldestDays"], age)
    for g in groups.values():
        if g["bundledSeedRecords"]:
            g["note"] = _t(lang, f"{g['bundledSeedRecords']} record(s) are sample data bundled with the platform and are not independently verified, so they are not used.",
                           f"{g['bundledSeedRecords']} سجل هي بيانات نموذجية مرفقة بالمنصة وغير موثقة بشكل مستقل لذلك لا تُستخدم.")
    out.extend(groups.values())
    if not groups:
        out.append({"id": "benchmark:none", "name": _t(lang, "Approved external benchmarks", "مراجع خارجية معتمدة"), "type": _t(lang, "None loaded yet", "لم يتم تحميل أي مرجع بعد"), "approved": True, "records": 0, "newestDays": None, "oldestDays": None,
                    "note": _t(lang, "An administrator can add approved, dated benchmark records.", "يمكن للمشرف إضافة سجلات مرجعية معتمدة ومؤرخة.")})
    out.append({"id": "salary_benchmark_table", "name": _t(lang, "FAEDA specialisation benchmark table", "جدول مرجعي للتخصصات في فائدة"), "type": _t(lang, "Considered, not used", "تم النظر فيه ولم يُستخدم"), "approved": False, "records": 0,
                "newestDays": None, "oldestDays": None, "note": _t(lang, "Not role-specific and the origin of each row is not documented, so it is not used for individual estimates.", "ليس خاصاً بدور محدد وأصل كل صف غير موثق لذلك لا يُستخدم في التقديرات الفردية.")})
    return out


# ----------------------------------------------------------------- gateway
def _options(customer_id: int, lang: str, now: datetime) -> dict:
    from app import db
    from services.customer import Customers
    cust = db.session.get(Customers, int(customer_id))
    rng = parse_years(cust.years_of_skills) if cust else None
    years = None if rng is None else (rng[0] if rng[1] == float("inf") else (rng[0] + rng[1]) / 2)
    li = 1 if lang == "ar" else 0
    return {"type": "market_value", "action": "options", "status": "ok", "disclaimer": DISCLAIMER[lang],
            "profile": {"skills": profile_skills(customer_id), "years": years, "location": (cust.government or "") if cust else "", "industry": (cust.preferred_field_of_work or "") if cust else ""},
            "cities": [{"key": k, "label": CITY_AR[k] if li else v[0]} for k, v in CITY_GROUPS.items() if k != "remote"], "sources": sources_overview(now, lang), "limitations": LIMITATIONS[lang]}


def handle(actor, message: Optional[str], now: Optional[datetime] = None) -> Tuple[str, dict]:
    lang = "ar" if getattr(actor, "language", "en") == "ar" else "en"
    now = now or datetime.utcnow()
    bad = (_t(lang, "Please check your inputs: a job title and years of experience (0–50) are required.", "يرجى التحقق من المدخلات: المسمى الوظيفي وسنوات الخبرة (0–50) مطلوبان."),
           {"type": "market_value", "status": "invalid_request", "disclaimer": DISCLAIMER[lang]})
    try:
        body = json.loads(message or "")
    except (TypeError, ValueError):
        body = None
    if not isinstance(body, dict):
        return bad
    if body.get("action") == "options":
        return _t(lang, "Enter your details to see an estimated salary range.", "أدخل بياناتك لعرض نطاق الراتب التقديري."), _options(int(actor.user_id), lang, now)
    if body.get("action") != "estimate":
        return bad
    ctx = build_context(int(actor.user_id), body.get("title"), body.get("location"), body.get("years"), body.get("industry"), body.get("skills"))
    if ctx is None:
        return bad
    data = estimate(ctx, lang, now)
    if data["status"] == "ok":
        e = data["estimate"]
        text = _t(lang, f"Estimated range: {e['low']:,}–{e['high']:,} {data['currency']} per month ({data['confidence']['label']} confidence). Not a guaranteed offer.",
                  f"النطاق التقديري: {e['low']:,}–{e['high']:,} {data['currency']} شهرياً (ثقة {data['confidence']['label']}). وليس عرضاً مضموناً.")
    else:
        text = data.get("message", bad[0])
    return text, data


MARKET_VALUE = "market_value"


def _direct(actor, message):
    from services.ai.orchestrator import DirectAnswer
    try:
        text, data = handle(actor, message)
    except Exception:  # noqa: BLE001 - never fall through to the model, never log the inputs
        logger.exception("market value estimate failed")
        text = "The salary estimate is temporarily unavailable. / تقدير الراتب غير متاح مؤقتاً."
        data = {"type": "market_value", "status": "error"}
    return DirectAnswer(text=text, data=data, model="faeda-market-value")


def register_market_value(orchestrator) -> None:
    from services.ai.orchestrator import AIFeature
    orchestrator.register_feature(AIFeature(
        name=MARKET_VALUE,
        description="Estimated salary range from approved benchmark sources, with sources, freshness and limitations (not a job offer)",
        system_prompt="The salary estimate is computed by the server from stored records; the model is not used.",
        allowed_roles=frozenset({"candidate"}),
        tool_names=(),
        max_output_tokens=200,
        message_aware=True,
        direct_answer=_direct,
    ))
