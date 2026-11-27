"""
AI candidate recommendations for a company vacancy (deterministic, explainable, privacy-first).

A company picks one of ITS OWN vacancies; the server compares the vacancy's requirements (required skills,
experience, education level, field, city) with the candidates the company is AUTHORISED to see, ranks them,
and explains every match from the candidates' own profile data. No language model is involved, so nothing is
invented, and the final hiring decision always stays with the employer (nothing here shortlists, rejects,
contacts or changes the status of anyone).

Who the company may see (the same rules as FAEDA's Talent Discovery, made stricter):
  * the account is active and not deleted;
  * the candidate's visibility is "public" or "employers_only" (not set = employers_only), OR the candidate
    applied to one of THIS company's vacancies (a "private" candidate who applied to you is visible to you,
    exactly as in the existing candidate-profile endpoint).
  A "private" candidate who did not apply to this company is never read, ranked, counted or revealed.

What is returned about a candidate (a fixed whitelist): id, name, preferred field (headline), city, years of
experience, education level, skills, verified flag, how they relate to the vacancy, score, reasons and cautions.
NEVER returned or used for ranking: e-mail, phone, CV, photo, about text, GPA, university, birth/sex/nationality
data, expected salary, or any private note. Ranking uses only job-related criteria: skills, experience,
education level, field and city.
"""
import logging
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set, Tuple

from services.ai.job_recommendations import (
    INF, _fmt_years, canon_skill, cities_in, parse_skill_list, parse_years, role_areas_in, skills_in_text,
)
from services.ai.job_search import CITY_AR, CITY_GROUPS, NL, ROLE_LABELS, normalize

logger = logging.getLogger("faeda.ai.candidates")

DEFAULT_LIMIT = 10
MAX_LIMIT = 25
SCAN_LIMIT = 3000
MIN_SCORE = 25
BELOW_MINIMUM_CAP = 79
SCOPES = ("all", "applied", "pool")

WEIGHTS = {"skills": 55, "experience": 20, "role": 10, "education": 7, "location": 8}

# The only keys a candidate card may contain. A test asserts the response never has anything else.
CANDIDATE_FIELDS = (
    "candidateId", "name", "headline", "city", "yearsOfExperience", "education", "skills", "isVerified", "source",
    "score", "matchedSkills", "relatedSkills", "missingSkills", "reasons", "cautions", "factors", "scoreCap",
)

# The matching criteria, shown to employers so the score is understandable. Weights are the base weights; when a
# criterion cannot be scored (the profile or the vacancy has no data for it) it is left out and the rest are rescaled.
CRITERIA = [
    ("skills", {"en": "Required skills", "ar": "المهارات المطلوبة"},
     {"en": "Share of the vacancy's required skills the profile lists. A closely related skill (for example SQL for PostgreSQL) earns half credit.",
      "ar": "نسبة المهارات المطلوبة في الوظيفة التي يذكرها الملف. المهارة القريبة (مثل SQL مقابل PostgreSQL) تحصل على نصف الدرجة."}),
    ("experience", {"en": "Experience", "ar": "الخبرة"},
     {"en": "Years of experience on the profile compared with the years the vacancy asks for.",
      "ar": "سنوات الخبرة في الملف مقارنة بالسنوات المطلوبة في الوظيفة."}),
    ("role", {"en": "Field of work", "ar": "مجال العمل"},
     {"en": "Whether the candidate's preferred field matches the field of the job title.",
      "ar": "هل يطابق المجال المفضل للمرشح مجال المسمى الوظيفي."}),
    ("education", {"en": "Education level", "ar": "المستوى التعليمي"},
     {"en": "Whether the education level meets the level the vacancy asks for.",
      "ar": "هل يلبي المستوى التعليمي المستوى المطلوب في الوظيفة."}),
    ("location", {"en": "City", "ar": "المدينة"},
     {"en": "Whether the candidate's city is the vacancy's city (a small factor, never a filter).",
      "ar": "هل مدينة المرشح هي مدينة الوظيفة (عامل صغير وليس شرطاً مانعاً)."}),
]
CRITERIA_INFO_NOTE = {
    "en": "Not used: name, gender, nationality, age, photo, expected salary, GPA or university. A candidate under the stated minimum experience is capped at 79.",
    "ar": "لا تُستخدم: الاسم أو الجنس أو الجنسية أو العمر أو الصورة أو الراتب المتوقع أو المعدل أو الجامعة. المرشح الأقل من الحد الأدنى للخبرة لا يتجاوز تقييمه 79.",
}


def criteria_payload(lang: str) -> dict:
    return {
        "items": [{"key": k, "label": lab[lang], "weight": WEIGHTS[k], "description": desc[lang]} for k, lab, desc in CRITERIA],
        "note": CRITERIA_INFO_NOTE[lang],
    }


def _largest_remainder(values: List[float], total: int) -> List[int]:
    """Round non-negative values so the integers add up to exactly `total` (so the breakdown sums to the score)."""
    floors = [int(v) for v in values]
    short = total - sum(floors)
    order = sorted(range(len(values)), key=lambda i: (-(values[i] - floors[i]), i))
    for i in order[:max(short, 0)]:
        floors[i] += 1
    return floors

# Skills that are not the same but close enough to deserve partial credit (never full).
RELATED_FAMILIES = [
    frozenset({"SQL", "PostgreSQL", "MySQL"}),
    frozenset({"Flask", "Django", "FastAPI"}),
    frozenset({"React", "Vue", "Angular"}),
    frozenset({"AWS", "Azure"}),
]

EDU_LEVELS = [
    (5, ("دكتوراه", "doctor", "phd")),
    (4, ("ماجستير", "master", "msc", "mba")),
    (3, ("بكالوريوس", "bachelor", "bsc", "ليسانس", "undergraduate")),
    (2, ("دبلوم", "diploma", "associate")),
    (1, ("ثانوي", "high school", "secondary")),
]
EDU_NAMES = {1: ("High school", "ثانوي"), 2: ("Diploma", "دبلوم"), 3: ("Bachelor's", "بكالوريوس"),
             4: ("Master's", "ماجستير"), 5: ("PhD", "دكتوراه")}

NOTICE = {
    "en": "These suggestions are based only on profile information (skills, experience, education level, field "
          "and city). They are not a hiring decision: please review each full profile and decide yourself.",
    "ar": "هذه الاقتراحات مبنية فقط على بيانات الملف المهني (المهارات والخبرة والمستوى التعليمي والمجال والمدينة). "
          "وهي ليست قرار توظيف: يرجى مراجعة كل ملف كاملاً واتخاذ القرار بنفسك.",
}


def _text(lang: str, en: str, ar: str) -> str:
    return ar if lang == "ar" else en


def _ar_candidates(n: int) -> str:
    """Arabic count phrase with the right grammar: مرشح واحد / مرشحان / 3-10 مرشحين / 11+ مرشحاً."""
    if n == 1:
        return "أفضل مرشح واحد"
    if n == 2:
        return "أفضل مرشحَين"
    return f"أفضل {n} مرشحين" if n <= 10 else f"أفضل {n} مرشحاً"


def _join(items: List[str], lang: str) -> str:
    return ("، " if lang == "ar" else ", ").join(items)


def skill_key(raw: str) -> str:
    """Skill identity for matching. PostgreSQL and MySQL are kept distinct from generic SQL (they are 'related')."""
    n = normalize(raw)
    if n in ("postgresql", "postgres", "postgre sql", "postgres sql"):
        return "PostgreSQL"
    if n in ("mysql", "my sql"):
        return "MySQL"
    return canon_skill(raw)


def _family(key: str) -> Optional[frozenset]:
    return next((f for f in RELATED_FAMILIES if key in f), None)


def edu_level(text: Optional[str]) -> int:
    """Highest education level named in free text (0 = unknown / not specified)."""
    n = normalize(text)
    best = 0
    for level, words in EDU_LEVELS:
        if any(normalize(w) in n for w in words):
            best = max(best, level)
    return best


# ----------------------------------------------------------------- the vacancy
@dataclass
class Requirements:
    job_id: int
    title: str
    town: str
    keys: List[str] = field(default_factory=list)          # required skills (match keys), in the employer's order
    labels: Dict[str, str] = field(default_factory=dict)   # key -> the skill as the employer wrote it
    years: Optional[Tuple[float, float]] = None
    education: int = 0
    areas: Set[str] = field(default_factory=set)
    cities: Set[str] = field(default_factory=set)


def load_requirements(job) -> Requirements:
    named = parse_skill_list(job.required_skills)
    free_text = " ".join([str(job.title or ""), str(job.job_description or "")[:2500]])
    source = named if named else skills_in_text(free_text)
    if not named:
        # The shared vocabulary folds PostgreSQL/MySQL into "SQL"; when the vacancy names the product, keep it.
        n = normalize(free_text)
        specific = [name for name, words in (("PostgreSQL", ("postgresql", "postgres")), ("MySQL", ("mysql",)))
                    if any(w in n for w in words)]
        if specific:
            source = [s for s in source if s != "SQL"] + specific
    keys, labels = [], {}
    for raw in source:
        key = skill_key(raw)
        if key and key not in labels:
            keys.append(key)
            labels[key] = " ".join(str(raw).split())[:40] if named else key
    town = str(job.town or "")
    return Requirements(
        job_id=job.id, title=str(job.title or ""), town=town, keys=keys[:15], labels=labels,
        years=parse_years(job.skills_years), education=edu_level(job.educational_qualification),
        areas=role_areas_in(str(job.title or "")), cities=cities_in(town.split(",")[0]) or cities_in(town),
    )


# ----------------------------------------------------------------- one candidate
@dataclass
class Match:
    score: int
    matched: List[str]
    related: List[str]
    missing: List[str]
    reasons: List[str]
    cautions: List[str]
    factors: List[dict] = field(default_factory=list)
    cap: Optional[int] = None      # set when the minimum-experience cap lowered the score (the pre-cap score is in `factors`)


def score_candidate(req: Requirements, cust, skills: List[str], lang: str, force: bool = False) -> Optional[Match]:
    lang = "ar" if lang == "ar" else "en"
    cand_keys = {skill_key(s): s for s in skills}
    matched, related, missing = [], [], []
    related_by: Dict[str, str] = {}
    credit = 0.0
    for key in req.keys:
        # a candidate who lists PostgreSQL or MySQL knows SQL: a specific skill satisfies the generic requirement
        if key in cand_keys or (key == "SQL" and ("PostgreSQL" in cand_keys or "MySQL" in cand_keys)):
            matched.append(req.labels[key])
            credit += 1.0
            continue
        fam = _family(key)
        near = [cand_keys[k] for k in cand_keys if fam and k in fam]
        if near:
            related.append(req.labels[key])
            related_by[req.labels[key]] = near[0]
            credit += 0.5
        else:
            missing.append(req.labels[key])

    parts: Dict[str, float] = {}
    if req.keys:
        parts["skills"] = credit / len(req.keys)

    # experience
    cand_years = parse_years(cust.years_of_skills)
    exp_state = None
    if req.years and cand_years:
        (clo, chi), (jlo, jhi) = cand_years, req.years
        if clo >= jlo and clo <= jhi + 3:
            parts["experience"], exp_state = 1.0, "meets"
        elif clo > jhi + 3:
            parts["experience"], exp_state = 0.85, "above"
        elif chi >= jlo:
            parts["experience"], exp_state = 0.6, "maybe"
        else:
            parts["experience"], exp_state = max(0.15, 1 - 0.3 * (jlo - chi)), "below"

    # field (job title area vs the candidate's preferred field)
    cand_areas = role_areas_in(str(cust.preferred_field_of_work or ""))
    field_hit = cand_areas & req.areas
    if req.areas and cand_areas:
        parts["role"] = 1.0 if field_hit else 0.0

    # education level
    cand_edu = edu_level(f"{cust.educational_qualification or ''} {cust.education_statue or ''}")
    if req.education and cand_edu:
        parts["education"] = 1.0 if cand_edu >= req.education else 0.4

    # city (job-related; small weight; never a filter)
    cand_cities = cities_in(str(cust.government or ""))
    if req.cities and cand_cities:
        parts["location"] = 1.0 if req.cities & cand_cities else 0.0

    relevant = bool(matched or related) or bool(field_hit)
    if not relevant and not force:
        return None
    total_w = sum(WEIGHTS[k] for k in parts)
    exact = [100.0 * WEIGHTS[k] * parts[k] / total_w for k in parts] if total_w else []
    score = round(sum(exact))
    points = dict(zip(parts, _largest_remainder(exact, score))) if parts else {}
    shares = dict(zip(parts, _largest_remainder([100.0 * WEIGHTS[k] / total_w for k in parts], 100))) if total_w else {}
    cap = None
    if exp_state == "below" and score > BELOW_MINIMUM_CAP:
        # The vacancy states a minimum and the profile is clearly under it: never ranked as a strong match.
        score, cap = BELOW_MINIMUM_CAP, BELOW_MINIMUM_CAP
    if score < MIN_SCORE and not force:
        return None

    def status_of(fit: float) -> str:
        return "met" if fit >= 0.999 else ("unmet" if fit <= 0.001 else "partial")

    detail: Dict[str, str] = {}
    if req.keys:
        detail["skills"] = _text(
            lang, f"{len(matched)} matched, {len(related)} related (half credit), {len(missing)} missing, of {len(req.keys)} required",
            f"{len(matched)} مطابقة، {len(related)} قريبة (نصف درجة)، {len(missing)} غير مذكورة، من أصل {len(req.keys)} مطلوبة")
    if "experience" in parts:
        detail["experience"] = _text(
            lang, f"Profile: {_fmt_years(cand_years, lang)} · Vacancy: {_fmt_years(req.years, lang)}",
            f"الملف: {_fmt_years(cand_years, lang)} · الوظيفة: {_fmt_years(req.years, lang)}")
    if "role" in parts:
        detail["role"] = _text(lang, "Preferred field matches the job title" if field_hit else "Preferred field differs from the job title",
                               "المجال المفضل يطابق المسمى الوظيفي" if field_hit else "المجال المفضل يختلف عن المسمى الوظيفي")
    if "education" in parts:
        detail["education"] = _text(lang, f"Profile: {EDU_NAMES[cand_edu][0]} · Vacancy: {EDU_NAMES[req.education][0]}",
                                    f"الملف: {EDU_NAMES[cand_edu][1]} · الوظيفة: {EDU_NAMES[req.education][1]}")
    if "location" in parts:
        detail["location"] = _text(lang, "Same city as the vacancy" if parts["location"] == 1.0 else "Different city from the vacancy",
                                   "نفس مدينة الوظيفة" if parts["location"] == 1.0 else "مدينة مختلفة عن الوظيفة")
    factors: List[dict] = []
    for key, label, _desc in CRITERIA:
        if key in parts:
            factors.append({"key": key, "label": label[lang], "weight": shares[key], "points": points[key],
                            "fit": round(100 * parts[key]), "status": status_of(parts[key]), "detail": detail[key]})
        else:
            factors.append({"key": key, "label": label[lang], "weight": 0, "points": 0, "fit": None, "status": "not_scored",
                            "detail": _text(lang, "Not scored: the profile or the vacancy gives no information for this",
                                            "غير محسوب: لا تتوفر بيانات كافية في الملف أو الوظيفة")})

    reasons: List[str] = []
    cautions: List[str] = []
    if matched:
        reasons.append(_text(lang, f"Lists {len(matched)} of the {len(req.keys)} required skills: {_join(matched, lang)}",
                             f"يذكر {len(matched)} من {len(req.keys)} مهارات مطلوبة: {_join(matched, lang)}"))
    for label, have in related_by.items():
        reasons.append(_text(lang, f"Has related experience: {have} (the job asks for {label})",
                             f"لديه مهارة قريبة: {have} (الوظيفة تطلب {label})"))
    if exp_state == "meets":
        reasons.append(_text(lang, f"{_fmt_years(cand_years, lang)} of experience; the job asks for {_fmt_years(req.years, lang)}",
                             f"خبرة {_fmt_years(cand_years, lang)} والوظيفة تطلب {_fmt_years(req.years, lang)}"))
    elif exp_state == "above":
        reasons.append(_text(lang, f"{_fmt_years(cand_years, lang)} of experience, above the {_fmt_years(req.years, lang)} asked",
                             f"خبرة {_fmt_years(cand_years, lang)} وهي أعلى من المطلوب ({_fmt_years(req.years, lang)})"))
    elif exp_state == "maybe":
        cautions.append(_text(lang, f"Experience on the profile: {_fmt_years(cand_years, lang)}; the job asks for {_fmt_years(req.years, lang)}, so it may or may not be met",
                              f"الخبرة في الملف: {_fmt_years(cand_years, lang)}، والوظيفة تطلب {_fmt_years(req.years, lang)}، فقد لا تتحقق الخبرة المطلوبة"))
    elif exp_state == "below":
        cautions.append(_text(lang, f"Experience on the profile: {_fmt_years(cand_years, lang)}; the job asks for {_fmt_years(req.years, lang)}",
                              f"الخبرة في الملف: {_fmt_years(cand_years, lang)}، والوظيفة تطلب {_fmt_years(req.years, lang)}"))
    if field_hit:
        labels = [ROLE_LABELS[a][1 if lang == "ar" else 0] for a in sorted(field_hit) if a in ROLE_LABELS]
        if labels:
            reasons.append(_text(lang, f"Preferred field matches the job ({_join(labels, lang)})",
                                 f"المجال المفضل يطابق الوظيفة ({_join(labels, lang)})"))
    if parts.get("education") == 1.0:
        reasons.append(_text(lang, "Education level meets the requirement", "المستوى التعليمي يلبي المطلوب"))
    elif parts.get("education") == 0.4:
        cautions.append(_text(lang, f"Education level is below the {EDU_NAMES[req.education][0]} asked",
                              f"المستوى التعليمي أقل من المطلوب ({EDU_NAMES[req.education][1]})"))
    if parts.get("location") == 1.0:
        city = sorted(req.cities & cand_cities)[0]
        reasons.append(_text(lang, f"Based in {CITY_GROUPS[city][0]}, where the job is", f"يقيم في {CITY_AR[city]} حيث الوظيفة"))
    elif parts.get("location") == 0.0:
        cc, jc = sorted(cand_cities)[0], sorted(req.cities)[0]
        cautions.append(_text(lang, f"Based in {CITY_GROUPS[cc][0]}; the job is in {CITY_GROUPS[jc][0]}",
                              f"يقيم في {CITY_AR[cc]} والوظيفة في {CITY_AR[jc]}"))
    if missing:
        cautions.append(_text(lang, f"Profile does not list: {_join(missing, lang)}",
                              f"الملف لا يذكر: {_join(missing, lang)}"))
    if not reasons:
        reasons.append(_text(lang, "Relevant to the vacancy", "مرتبط بالوظيفة"))
    return Match(score, matched, related, missing, reasons[:5], cautions[:4], factors, cap)


# ----------------------------------------------------------------- authorised pool
def _eligible_candidates(company_id: int, job_id: int):
    """(customers the company may see, set of customer ids who applied to this job, set who applied to the company)."""
    from app import db
    from services.customer import Customers, customer_jobs
    from services.job import Jobs

    company_applicants = {
        r[0] for r in db.session.query(customer_jobs.c.customer_id)
        .join(Jobs, Jobs.id == customer_jobs.c.job_id)
        .filter(Jobs.company_id == company_id, customer_jobs.c.customer_id.isnot(None)).distinct().all()
    }
    this_job_applicants = {
        r[0] for r in db.session.query(customer_jobs.c.customer_id)
        .filter(customer_jobs.c.job_id == job_id, customer_jobs.c.customer_id.isnot(None)).distinct().all()
    }
    query = Customers.query.filter(
        db.or_(Customers.status == "active", Customers.status.is_(None)),
        Customers.deleted_at.is_(None),
        db.or_(
            Customers.visibility != "private", Customers.visibility.is_(None),
            Customers.user_id.in_(company_applicants or {"__none__"}),     # a private candidate who applied to US
        ),
    )
    rows = query.order_by(Customers.id.desc()).limit(SCAN_LIMIT).all()
    return rows, this_job_applicants


def _headline(cust) -> str:
    return " ".join(str(cust.preferred_field_of_work or "").split())[:80]


def _education_text(cust, lang: str) -> str:
    level = edu_level(f"{cust.educational_qualification or ''} {cust.education_statue or ''}")
    return EDU_NAMES[level][1 if lang == "ar" else 0] if level else ""


def _card(cust, skills: List[str], match: Match, source: str, lang: str) -> dict:
    card = {
        "candidateId": cust.id,
        "name": " ".join(str(cust.fullname or "").split())[:60],
        "headline": _headline(cust),
        "city": " ".join(str(cust.government or "").split())[:40],
        "yearsOfExperience": (_fmt_years(parse_years(cust.years_of_skills), lang) if parse_years(cust.years_of_skills) else ""),
        "education": _education_text(cust, lang),
        "skills": skills[:12],
        "isVerified": bool(cust.is_verified),
        "source": source,
        "score": match.score,
        "matchedSkills": match.matched,
        "relatedSkills": match.related,
        "missingSkills": match.missing,
        "reasons": match.reasons,
        "cautions": match.cautions,
        "factors": match.factors,
        "scoreCap": match.cap,
    }
    assert set(card) == set(CANDIDATE_FIELDS)      # the whitelist is enforced at construction time
    return card


def recommend_candidates(company_id: int, job_id, lang: str = "en", limit: int = DEFAULT_LIMIT, scope: str = "all") -> dict:
    """status: ok | no_candidates | job_not_found | job_has_no_requirements."""
    from app import db
    from services.job import Jobs
    from services.skills import Skills

    lang = "ar" if lang == "ar" else "en"
    scope = scope if scope in SCOPES else "all"
    limit = max(1, min(int(limit or DEFAULT_LIMIT), MAX_LIMIT))
    try:
        job = db.session.get(Jobs, int(job_id))
    except (TypeError, ValueError):
        job = None
    # Not your vacancy and no such vacancy look exactly the same: no information leaks about other companies.
    if job is None or job.company_id != int(company_id):
        return {"status": "job_not_found", "job": None, "candidates": [], "poolSize": 0, "notice": NOTICE[lang]}

    req = load_requirements(job)
    job_info = {
        "id": job.id, "title": req.title, "town": req.town,
        "requiredSkills": [req.labels[k] for k in req.keys],
        "experience": _fmt_years(req.years, lang) if req.years else "",
        "education": EDU_NAMES[req.education][1 if lang == "ar" else 0] if req.education else "",
        "status": str(job.status or ""),
    }
    if not req.keys:
        return {"status": "job_has_no_requirements", "job": job_info, "candidates": [], "poolSize": 0, "notice": NOTICE[lang]}

    people, applied_here = _eligible_candidates(company_id, job.id)
    skills_by: Dict[int, List[str]] = {}
    ids = [c.id for c in people]
    for i in range(0, len(ids), 500):
        for cid, name in db.session.query(Skills.customer_id, Skills.skill_name).filter(Skills.customer_id.in_(ids[i:i + 500])).all():
            if name:
                skills_by.setdefault(cid, []).append(" ".join(str(name).split())[:40])

    ranked = []
    for cust in people:
        source = "applied" if cust.user_id in applied_here else "pool"
        if scope != "all" and source != scope:
            continue
        match = score_candidate(req, cust, skills_by.get(cust.id, []), lang)
        if match is not None:
            ranked.append((match, cust, source))
    ranked.sort(key=lambda t: (-t[0].score, -len(t[0].matched), -int(bool(t[1].is_verified)), t[1].id))
    top = ranked[:limit]
    cards = [_card(c, skills_by.get(c.id, []), m, s, lang) for m, c, s in top]
    counts = {"applied": sum(1 for _m, _c, s in ranked if s == "applied"), "pool": sum(1 for _m, _c, s in ranked if s == "pool")}
    return {
        "status": "ok" if cards else "no_candidates", "job": job_info, "candidates": cards,
        "poolSize": len(people), "matches": counts, "notice": NOTICE[lang], "criteria": criteria_payload(lang),
    }


def compare_candidate(company_id: int, job_id, candidate_id, lang: str = "en") -> dict:
    """One candidate against one vacancy, always scored (even when the match is weak) and fully explained.

    The candidate must be one this company may see; anyone else (private, suspended, deleted, unknown) gets the same
    neutral "not available" answer, so the response never confirms that such a person exists."""
    from app import db
    from services.job import Jobs
    from services.skills import Skills

    lang = "ar" if lang == "ar" else "en"
    try:
        job = db.session.get(Jobs, int(job_id))
    except (TypeError, ValueError):
        job = None
    if job is None or job.company_id != int(company_id):
        return {"status": "job_not_found", "job": None, "candidates": [], "poolSize": 0, "notice": NOTICE[lang]}
    req = load_requirements(job)
    job_info = {
        "id": job.id, "title": req.title, "town": req.town, "requiredSkills": [req.labels[k] for k in req.keys],
        "experience": _fmt_years(req.years, lang) if req.years else "",
        "education": EDU_NAMES[req.education][1 if lang == "ar" else 0] if req.education else "", "status": str(job.status or ""),
    }
    base = {"job": job_info, "poolSize": 0, "notice": NOTICE[lang], "criteria": criteria_payload(lang)}
    if not req.keys:
        return {"status": "job_has_no_requirements", "candidates": [], **base}
    people, applied_here = _eligible_candidates(company_id, job.id)
    try:
        wanted = int(candidate_id)
    except (TypeError, ValueError):
        wanted = None
    cust = next((c for c in people if c.id == wanted), None)
    if cust is None:
        return {"status": "candidate_not_available", "candidates": [], **base}
    skills = [" ".join(str(n).split())[:40] for (n,) in db.session.query(Skills.skill_name).filter(Skills.customer_id == cust.id).all() if n]
    match = score_candidate(req, cust, skills, lang, force=True)
    source = "applied" if cust.user_id in applied_here else "pool"
    return {"status": "ok", "candidates": [_card(cust, skills, match, source, lang)], **base}


# ----------------------------------------------------------------- chat/gateway answer
_MSG = re.compile(
    r"^\s*JOB\s*:\s*(\d{1,9})\s*(?:SCOPE\s*:\s*(all|applied|pool)|CANDIDATE\s*:\s*(\d{1,9}))?\s*$", re.IGNORECASE)


def parse_request(message: Optional[str]) -> Optional[Tuple[int, str, Optional[int]]]:
    """(job id, scope, candidate id or None) from "JOB:12", "JOB:12 SCOPE:applied" or "JOB:12 CANDIDATE:7"."""
    m = _MSG.match(message or "")
    if not m:
        return None
    return int(m.group(1)), (m.group(2) or "all").lower(), int(m.group(3)) if m.group(3) else None


def answer_candidates(company_id: int, message: Optional[str], lang: str):
    """(text, data) for a request like "JOB:12" or "JOB:12 SCOPE:applied"."""
    lang = "ar" if lang == "ar" else "en"
    parsed = parse_request(message)
    if parsed is None:
        text = _text(lang, "Please select one of your vacancies first.", "يرجى اختيار إحدى وظائفك أولاً.")
        return text, {"type": "candidate_recommendations", "status": "invalid_request", "job": None, "candidates": [],
                      "poolSize": 0, "notice": NOTICE[lang]}
    job_id, scope, candidate_id = parsed
    if candidate_id is not None:
        result = compare_candidate(company_id, job_id, candidate_id, lang)
    else:
        result = recommend_candidates(company_id, job_id, lang, scope=scope)
    status, cards, job = result["status"], result["candidates"], result["job"]
    if status == "job_not_found":
        text = _text(lang, "I could not find that vacancy among your jobs.", "لم أجد هذه الوظيفة ضمن وظائفك.")
    elif status == "job_has_no_requirements":
        text = _text(lang, f"“{job['title']}” does not list required skills yet. Add them to the vacancy so I can match candidates.",
                     f"الوظيفة «{job['title']}» لا تذكر مهارات مطلوبة بعد. أضفها إلى الوظيفة لأتمكن من مطابقة المرشحين.")
    elif status == "candidate_not_available":
        text = _text(lang, "That candidate's profile is not available to you.", "ملف هذا المرشح غير متاح لك.")
    elif status == "no_candidates":
        text = _text(lang, f"I found no authorised candidate that matches “{job['title']}” yet.",
                     f"لم أجد حالياً مرشحاً متاحاً ومطابقاً لوظيفة «{job['title']}».")
    elif candidate_id is not None:
        text = _text(lang, f"Match breakdown for {cards[0]['name']} against “{job['title']}”:",
                     f"تفصيل تطابق {cards[0]['name']} مع وظيفة «{job['title']}»:")
    else:
        n = len(cards)
        text = _text(lang, f"Top {n} candidate{'s' if n != 1 else ''} for “{job['title']}”, best match first:",
                     f"{_ar_candidates(n)} لوظيفة «{job['title']}»، الأعلى تطابقاً أولاً:")
    data = {"type": "candidate_recommendations", **result}
    return (text + NL + NL + NOTICE[lang] if cards else text), data


# ----------------------------------------------------------------- orchestrator feature
CANDIDATE_RECOMMENDATIONS = "candidate_recommendations"


def _direct_candidates(actor, message):
    """Always answers itself (never None, never raises): a failure must not fall through to the language model."""
    from services.ai.orchestrator import DirectAnswer

    lang = "ar" if getattr(actor, "language", "en") == "ar" else "en"
    try:
        text, data = answer_candidates(actor.user_id, message, lang)
    except Exception:  # noqa: BLE001
        logger.exception("candidate recommendation failed")
        text = _text(lang, "Candidate recommendations are temporarily unavailable. Please try again.",
                     "توصيات المرشحين غير متاحة مؤقتاً. يرجى المحاولة مرة أخرى.")
        data = {"type": "candidate_recommendations", "status": "error", "job": None, "candidates": [],
                "poolSize": 0, "notice": NOTICE[lang]}
    return DirectAnswer(text=text, data=data, model="faeda-candidate-matching")


def register_candidate_recommendations(orchestrator) -> None:
    from services.ai.orchestrator import AIFeature

    orchestrator.register_feature(AIFeature(
        name=CANDIDATE_RECOMMENDATIONS,
        description="Rank the candidates a company may see against one of its own vacancies (the employer decides)",
        system_prompt="Candidate recommendations are produced by the server; the model is not used.",
        allowed_roles=frozenset({"company"}),
        tool_names=(),
        max_output_tokens=200,
        message_aware=True,
        direct_answer=_direct_candidates,
    ))
