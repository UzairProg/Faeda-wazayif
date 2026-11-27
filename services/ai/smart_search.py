"""
Natural-language smart search (Arabic and English) over FAEDA's real data.

A conversational request ("Show entry-level Python jobs in Riyadh", "أبحث عن وظائف محلل بيانات عن بعد بخبرة سنتين")
is turned into a small STRUCTURED filter object by deterministic rules (no language model, nothing is guessed).
Only that object is used to query the database, with bound parameters and values taken from fixed vocabularies, so a
request can never inject SQL or widen what the user is allowed to see. Results are real rows, serialised with FAEDA's
existing job-card / talent-card serialisers, so they display in the existing cards.

Permissions follow the role of the signed-in account:
  * candidate -> searches published (approved) JOBS only. Asking for other candidates is refused.
  * company   -> searches CANDIDATES it is authorised to see (same visibility rules as Talent Discovery:
                 active, not deleted, not "private" unless the candidate applied to this company).
  * any other role is rejected by the orchestrator before this code runs.

Nothing is invented: when there are no matches the answer says so, lists the filters that were applied and, where it
helps, how many results each filter would allow if it were dropped (counts only, no made-up examples).
"""
import logging
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set, Tuple

from services.ai.job_recommendations import (
    _ALIAS, INF, canon_skill, parse_skill_list, parse_years, role_areas_in,
)
from services.ai.job_search import (
    _AR_PREFIX, _AR_SUFFIX, CITY_AR, CITY_GROUPS, NL, ROLE_GROUPS, ROLE_LABELS, _has_phrase, normalize, parse_query,
)

logger = logging.getLogger("faeda.ai.smartsearch")

MAX_RESULTS = 9
SCAN_LIMIT = 800
QUERY_MAX = 300
AR_RE = re.compile(r"[؀-ۿ]")
_AR_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")

_WORD_NUMBERS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
                 "سنه واحده": 1, "سنتين": 2, "سنتان": 2, "ثلاث سنوات": 3, "اربع سنوات": 4, "خمس سنوات": 5}


def _t(lang: str, en: str, ar: str) -> str:
    return ar if lang == "ar" else en


# ----------------------------------------------------------------- the structured filter object
@dataclass
class Filters:
    roles: List[str] = field(default_factory=list)          # role-group ids (title/field area)
    role_terms: List[str] = field(default_factory=list)     # the role wording the user actually typed ("data analyst")
    role_phrases: List[str] = field(default_factory=list)   # fixed phrases that mean those roles
    keywords: List[str] = field(default_factory=list)       # leftover plain words (matched literally)
    cities: List[str] = field(default_factory=list)         # city-group ids
    skills: List[str] = field(default_factory=list)         # canonical skill names
    arrangement: Optional[str] = None                       # remote | hybrid | onsite
    employment: Optional[str] = None                        # full_time | part_time | contract | internship
    experience: Optional[dict] = None                       # {"kind": years|entry|senior, "years": n, "plus": bool}

    def dimensions(self) -> List[str]:
        out = []
        if self.roles or self.keywords:
            out.append("role")
        if self.skills:
            out.append("skills")
        if self.cities:
            out.append("city")
        if self.arrangement:
            out.append("arrangement")
        if self.employment:
            out.append("employment")
        if self.experience:
            out.append("experience")
        return out

    @property
    def empty(self) -> bool:
        return not self.dimensions()

    def without(self, dim: str) -> "Filters":
        f = Filters(**{k: (list(v) if isinstance(v, list) else v) for k, v in self.__dict__.items()})
        if dim == "role":
            f.roles, f.role_phrases, f.role_terms, f.keywords = [], [], [], []
        elif dim == "skills":
            f.skills = []
        elif dim == "city":
            f.cities = []
        elif dim == "arrangement":
            f.arrangement = None
        elif dim == "employment":
            f.employment = None
        elif dim == "experience":
            f.experience = None
        return f


# ----------------------------------------------------------------- interpretation
_ARRANGEMENT = [
    ("remote", ("remote", "remotely", "work from home", "wfh", "عن بعد", "من المنزل", "من البيت")),
    ("hybrid", ("hybrid", "هجين")),
    ("onsite", ("on site", "onsite", "in office", "in person", "حضوري", "من المكتب")),
]
_EMPLOYMENT = [
    ("full_time", ("full time", "fulltime", "دوام كامل")),
    ("part_time", ("part time", "parttime", "دوام جزئي")),
    ("internship", ("internship", "internships", "intern", "interns", "تدريب", "تدريبي", "متدرب", "تدريب تعاوني")),
    ("contract", ("contract", "contractor", "temporary", "عقد", "مؤقت", "بعقد")),
]
_ENTRY = ("entry level", "junior", "fresh graduate", "fresh graduates", "fresher", "new graduate", "new graduates",
          "no experience", "without experience", "بدون خبره", "مبتدئ", "مبتدئين", "حديث التخرج", "حديثي التخرج",
          "خريج جديد", "خريجين جدد", "بدايه المسار")
_SENIOR = ("senior", "lead", "expert", "experienced", "خبير", "خبراء", "كبير", "ذو خبره", "ذوي خبره", "متمرس")
_NOISE = set(normalize(w) for w in (
    "experience", "experienced", "years", "year", "yrs", "yr", "requiring", "require", "requires", "required", "requirement",
    "of", "level", "show", "find", "search", "me", "all", "list", "give", "get", "please", "i", "need", "want", "looking", "for",
    "that", "which", "who", "with", "have", "has", "having", "at", "least", "minimum", "min", "over", "more", "than",
    "candidate", "candidates", "talent", "talents", "people", "someone", "professionals", "professional", "jobs", "job", "work",
    "خبره", "سنوات", "سنه", "سنين", "تتطلب", "يتطلب", "مطلوب", "بخبره", "ذات", "ذو", "لديه", "لديهم", "اريد", "ابحث", "ابغي",
    "ابي", "اعرض", "اظهر", "دور", "عن", "لي", "الي", "مرشح", "مرشحين", "مرشحه", "كفاءات", "كفاءه", "موظفين", "وظائف", "وظيفه",
    "اقل", "عدد", "ما", "هل", "يوجد", "توجد", "لا", "الحد", "الادني", "علي", "الاقل", "فاكثر", "اكثر",
))
_CANDIDATE_WORDS = ("candidate", "candidates", "talent", "talents", "applicants", "resumes", "cvs", "مرشح", "مرشحين", "مرشحه",
                    "كفاءات", "كفاءه", "متقدمين", "سير ذاتيه")


_PLURAL = re.compile(r"(?<![a-z])(developer|engineer|analyst|designer|manager|accountant|recruiter|scientist|programmer|specialist|"
                    r"consultant|technician|intern|candidate|marketer|architect|administrator|officer|coordinator)s(?![a-z])")


# Arabic plurals of job words ("مطورو بايثون", "محللين بيانات") -> the singular the vocabulary knows.
_AR_PLURAL = re.compile("(?<![؀-ۿ])(مطور|مبرمج|محلل|مهندس|محاسب|مصمم|مسوق|مدير|اخصائي|فني)(?:ون|ين|و)(?![؀-ۿ])")


def _phrase_in(text: str, phrases) -> List[str]:
    return [p for p in phrases if _has_phrase(text, normalize(p))]


def _strip(text: str, phrases: List[str]) -> str:
    """Remove the recognised phrases, including Arabic forms with attached prefixes/endings (لمبتدئين, بالرياض)."""
    rest = f" {text} "
    for p in sorted(set(phrases), key=len, reverse=True):
        if AR_RE.search(p):
            rest = re.sub(rf"(?<=\s){_AR_PREFIX}{re.escape(p)}{_AR_SUFFIX}(?=\s)", " ", rest)
        else:
            rest = rest.replace(f" {p} ", " ")
    return " ".join(rest.split())


def interpret(message: Optional[str]) -> Filters:
    """Conversational text -> Filters. Deterministic: the same words always give the same filters."""
    raw = " ".join(str(message or "")[:QUERY_MAX].translate(_AR_DIGITS).split())
    t = normalize(raw)
    t = _PLURAL.sub(lambda m: m.group(1), t)        # "python developers" == "python developer"
    t = _AR_PLURAL.sub(lambda m: m.group(1), t)
    f = Filters()
    consumed: List[str] = []

    # --- experience: "2 years", "2+ years", "at least 3 yrs", "سنتين", "خبرة 3 سنوات", entry level, senior
    m = re.search(r"(?:(\d{1,2})\s*\+?\s*(?:years?|yrs?|سنه|سنوات|سنين))|(?:(?:years?|yrs?|خبره|سنوات)\s*(\d{1,2}))", t)
    plus = bool(re.search(r"\d\s*\+|(?:at least|minimum|more than|over|اكثر من|على الاقل|الحد الادني|فاكثر)", t))
    words = {w: n for w, n in _WORD_NUMBERS.items() if _has_phrase(t, normalize(w))}
    if m:
        n = int(m.group(1) or m.group(2))
        f.experience = {"kind": "years", "years": n, "plus": plus}
        consumed.append(m.group(0))
    elif words:
        w, n = max(words.items(), key=lambda kv: len(kv[0]))
        f.experience = {"kind": "years", "years": n, "plus": plus}
        consumed.append(normalize(w))
    else:
        entry = _phrase_in(t, _ENTRY)
        senior = _phrase_in(t, _SENIOR)
        if entry:
            f.experience = {"kind": "entry"}
            consumed += [normalize(x) for x in entry]
        elif senior:
            f.experience = {"kind": "senior"}
            consumed += [normalize(x) for x in senior]

    consumed += [normalize(x) for x in _phrase_in(t, _ENTRY + _SENIOR)]

    # --- work arrangement and employment type
    for key, phrases in _ARRANGEMENT:
        hit = _phrase_in(t, phrases)
        if hit and not f.arrangement:
            f.arrangement = key
            consumed += [normalize(x) for x in hit]
    for key, phrases in _EMPLOYMENT:
        hit = _phrase_in(t, phrases)
        if hit and not f.employment:
            f.employment = key
            consumed += [normalize(x) for x in hit]

    # --- skills (fixed vocabulary only)
    for alias, canon in _ALIAS.items():
        if len(alias) >= 2 and alias not in ("api", "apis", "rest", "ux", "hr", "sem", "qa", "ml") and _has_phrase(t, alias):
            if canon not in f.skills and canon not in ("Data Analysis", "Sales", "Accounting", "Recruitment", "Customer Service",
                                                       "Project Management", "Communication", "Social Media"):
                f.skills.append(canon)
                consumed.append(alias)
    f.skills = f.skills[:5]

    rest = _strip(t, consumed)
    rest = " ".join(w for w in rest.split() if w not in _NOISE)

    q = parse_query(rest)
    f.roles = list(q.roles)
    f.role_phrases = list(q.role_phrases)
    typed = normalize(rest)
    f.role_terms = [p for r in q.roles for p in ROLE_GROUPS[r][0] if _has_phrase(typed, p)]
    f.role_terms = sorted(set(f.role_terms), key=len, reverse=True)[:4]
    f.cities = [c for c in q.cities if c != "remote"]
    if "remote" in q.cities and not f.arrangement:
        f.arrangement = "remote"
    skill_words = {normalize(c) for c in f.skills}
    f.keywords = [k for k in q.keywords if k not in _NOISE and k not in skill_words][:4]
    return f


def mentions_candidates(message: Optional[str]) -> bool:
    t = normalize(message)
    return any(_has_phrase(t, normalize(w)) for w in _CANDIDATE_WORDS)


# ----------------------------------------------------------------- display of the interpreted filters
_ARR_LABEL = {"remote": ("Remote", "عن بعد"), "hybrid": ("Hybrid", "هجين"), "onsite": ("On-site", "حضوري")}
_EMP_LABEL = {"full_time": ("Full-time", "دوام كامل"), "part_time": ("Part-time", "دوام جزئي"),
              "contract": ("Contract", "عقد"), "internship": ("Internship", "تدريب")}
_DIM_LABEL = {"role": ("job title / field", "المسمى أو المجال"), "skills": ("skills", "المهارات"), "city": ("city", "المدينة"),
              "arrangement": ("work arrangement", "نمط العمل"), "employment": ("employment type", "نوع الدوام"),
              "experience": ("experience", "الخبرة")}


def experience_label(exp: dict, lang: str) -> str:
    if exp["kind"] == "entry":
        return _t(lang, "Entry level", "مستوى مبتدئ")
    if exp["kind"] == "senior":
        return _t(lang, "Senior", "خبرة متقدمة")
    n = exp["years"]
    if lang == "ar":
        return f"{n}+ سنوات" if exp.get("plus") else (f"{n} سنوات" if n != 2 else "سنتان")
    return f"{n}+ years" if exp.get("plus") else f"{n} year{'s' if n != 1 else ''}"


def chips(f: Filters, lang: str) -> List[dict]:
    i = 1 if lang == "ar" else 0
    out: List[dict] = []
    if f.role_terms:
        out.append({"key": "role", "label": _DIM_LABEL["role"][i], "value": f.role_terms[0].title() if lang == "en" else f.role_terms[0]})
    else:
        for r in f.roles:
            out.append({"key": "role", "label": _DIM_LABEL["role"][i], "value": ROLE_LABELS[r][i] if r in ROLE_LABELS else r})
    for k in f.keywords:
        out.append({"key": "role", "label": _DIM_LABEL["role"][i], "value": k})
    for s in f.skills:
        out.append({"key": "skills", "label": _DIM_LABEL["skills"][i], "value": s})
    for c in f.cities:
        out.append({"key": "city", "label": _DIM_LABEL["city"][i], "value": CITY_AR[c] if lang == "ar" else CITY_GROUPS[c][0]})
    if f.arrangement:
        out.append({"key": "arrangement", "label": _DIM_LABEL["arrangement"][i], "value": _ARR_LABEL[f.arrangement][i]})
    if f.employment:
        out.append({"key": "employment", "label": _DIM_LABEL["employment"][i], "value": _EMP_LABEL[f.employment][i]})
    if f.experience:
        out.append({"key": "experience", "label": _DIM_LABEL["experience"][i], "value": experience_label(f.experience, lang)})
    return out


# ----------------------------------------------------------------- jobs
def _like_any(column, phrases: List[str]):
    """OR of bound-parameter LIKE conditions; phrases come from fixed tables or are escaped (user keywords)."""
    from app import db
    return db.or_(*[column.ilike(f"%{p}%", escape="\\") for p in phrases if p]) if phrases else None


def _esc(word: str) -> str:
    return word.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


_ARR_TERMS = {"remote": ["عن بعد", "remote", "work from home"], "hybrid": ["هجين", "hybrid"],
              "onsite": ["حضوري", "on-site", "onsite", "on site"]}
_EMP_TERMS = {"full_time": ["كامل", "full"], "part_time": ["جزئي", "part"], "contract": ["عقد", "contract", "temporary"],
              "internship": ["intern", "تدريب"]}


def _job_experience_ok(job, exp: dict) -> bool:
    rng = parse_years(job.skills_years)
    title = normalize(job.title)
    if exp["kind"] == "entry":
        if any(w in title.split() for w in ("junior", "graduate", "intern", "trainee", "مبتدي", "متدرب")):
            return True
        if rng:                            # the stated requirement wins over a "seniority" label that may contradict it
            return rng[1] <= 1
        return "entry" in normalize(job.job_type)
    if not rng:
        return False                       # unknown requirement: never claimed to match
    if exp["kind"] == "senior":
        return rng[0] >= 5 or "senior" in title or "lead" in title.split()
    n = exp["years"]
    return rng[0] >= n if exp.get("plus") else rng[0] <= n <= rng[1]


def _skill_in_job(job, skill: str) -> bool:
    listed = {canon_skill(s) for s in parse_skill_list(job.required_skills)}
    if skill in listed:
        return True
    blob = normalize(f"{job.title or ''} {job.specialization or ''}")
    return any(_has_phrase(blob, a) for a, c in _ALIAS.items() if c == skill and len(a) > 2)


# Words that mean the same job title in English and Arabic. A typed role matches a TITLE containing any of them.
_TITLE_FAMILIES = [tuple(normalize(x) for x in fam) for fam in (
    ("data analyst", "data analysis", "data analytics", "محلل بيانات", "تحليل البيانات"),
    ("data scientist", "data science", "عالم بيانات", "علم البيانات"),
    ("data engineer", "مهندس بيانات"),
    ("business intelligence", "bi developer", "bi analyst"),
    ("software engineer", "software engineering", "software developer", "software development", "software", "developer",
     "programmer", "مهندس برمجيات", "مهندسة برمجيات", "هندسة البرمجيات", "مطور برمجيات", "مطور", "مبرمج", "برمجيات"),
    ("accountant", "accounting", "محاسب", "محاسبة", "المحاسبة"),
    ("marketing", "digital marketing", "social media", "تسويق", "التسويق"),
    ("human resources", "hr", "recruiter", "recruitment", "talent acquisition", "الموارد البشرية", "موارد بشرية", "توظيف"),
)]


def _term_phrases(term: str) -> List[str]:
    for fam in _TITLE_FAMILIES:
        if term in fam:
            return list(fam)
    return [term]


def title_matches(title_norm: str, term: str) -> bool:
    """True when the title contains the typed role (or an equivalent): every word of one phrase must be present."""
    for phrase in _term_phrases(term):
        if all(_has_phrase(title_norm, w) or w in title_norm.split() for w in phrase.split()):
            return True
    return False


def _job_role_score(job, f: Filters) -> Optional[int]:
    """None = does not match the title request. A role is matched on the job TITLE only (specialisations are noisy)."""
    if not (f.role_terms or f.keywords):
        return 0
    title = normalize(job.title)
    blob = normalize(" ".join(str(x or "") for x in (job.title, job.specialization, getattr(job, "category", None),
                                                    job.required_skills)))
    best = 2
    if f.role_terms:
        if not any(title_matches(title, t) for t in f.role_terms):
            return None
    elif f.roles and f.role_phrases:
        if not any(_has_phrase(title, p) for p in f.role_phrases):
            return None
    for k in f.keywords:
        if _has_phrase(title, k) or k in title:
            best = max(best or 0, 2)
        elif k in blob:
            best = max(best or 0, 1)
        else:
            return None                    # an unrecognised word that matches nothing: do not pretend it did
    return best


def query_jobs(f: Filters, limit: int = MAX_RESULTS) -> Tuple[List, int]:
    """(matching Jobs rows, total matches). Published (approved) jobs only; every filter is applied for real."""
    from app import db
    from services.job import Jobs

    q = Jobs.query.filter(Jobs.status == "approved")
    if f.arrangement:
        q = q.filter(db.or_(_like_any(Jobs.workplace, _ARR_TERMS[f.arrangement]), _like_any(Jobs.job_type, _ARR_TERMS[f.arrangement])))
    if f.employment:
        q = q.filter(_like_any(Jobs.job_type, _EMP_TERMS[f.employment]))
    if f.cities:
        names = [n for c in f.cities for n in CITY_GROUPS[c][1]]
        q = q.filter(db.or_(_like_any(Jobs.town, names), _like_any(Jobs.workplace, names)))
    rows = q.order_by(Jobs.date_posted.desc()).limit(SCAN_LIMIT).all()

    hits = []
    for job in rows:
        score = _job_role_score(job, f)
        if score is None:
            continue
        if f.skills and not all(_skill_in_job(job, s) for s in f.skills):
            continue
        if f.cities:                        # word-level check on top of the coarse LIKE (e.g. "Jiddah, Makkah")
            town = normalize(job.town)
            wp = normalize(job.workplace)
            names = [n for c in f.cities for n in CITY_GROUPS[c][1]]
            if not any(_has_phrase(town, n) or _has_phrase(wp, n) or n in town for n in names):
                continue
        if f.experience and not _job_experience_ok(job, f.experience):
            continue
        about = sum(1 for sk in f.skills if any(_has_phrase(normalize(f"{job.title or ''} {job.specialization or ''}"), a)
                                               for a, c in _ALIAS.items() if c == sk and len(a) > 2))
        hits.append(((score, about), job))
    hits.sort(key=lambda h: (-h[0][0], -h[0][1]))   # stable: newest first within equal strength
    return [j for _s, j in hits[:limit]], len(hits)


# ----------------------------------------------------------------- candidates (company)
def _cand_experience_ok(cust, exp: dict) -> bool:
    rng = parse_years(cust.years_of_skills)
    if not rng:
        return False
    if exp["kind"] == "entry":
        return rng[1] <= 2 and rng[0] <= 1
    if exp["kind"] == "senior":
        return rng[0] >= 5
    return rng[0] >= exp["years"]


def query_candidates(company_id: int, f: Filters, limit: int = MAX_RESULTS) -> Tuple[List, int]:
    """Only candidates this company is authorised to see (same rules as Talent Discovery), then the filters."""
    from app import db
    from services.ai.candidate_recommendations import _eligible_candidates
    from services.skills import Skills

    people, _applied = _eligible_candidates(company_id, 0)
    skills_by: Dict[int, Set[str]] = {}
    ids = [c.id for c in people]
    for i in range(0, len(ids), 500):
        for cid, name in db.session.query(Skills.customer_id, Skills.skill_name).filter(Skills.customer_id.in_(ids[i:i + 500])).all():
            if name:
                skills_by.setdefault(cid, set()).add(canon_skill(name))

    city_names = [n for c in f.cities for n in CITY_GROUPS[c][1]]
    hits = []
    for c in people:
        field_text = normalize(f"{c.preferred_field_of_work or ''}")
        cand_skills = skills_by.get(c.id, set())
        score = 0
        if f.role_phrases or f.keywords:
            areas = role_areas_in(c.preferred_field_of_work or "")
            title_hit = (set(f.roles) & areas) or any(title_matches(field_text, t) for t in f.role_terms)
            kw_hit = all(k in field_text or any(k in normalize(s) for s in cand_skills) for k in f.keywords) if f.keywords else True
            if f.roles and not title_hit:
                continue
            if not kw_hit:
                continue
            score = 2 if title_hit else 1
        if f.skills and not all(s in cand_skills for s in f.skills):
            continue
        if f.cities:
            gov = normalize(c.government)
            if not any(_has_phrase(gov, n) or n in gov for n in city_names):
                continue
        if f.experience and not _cand_experience_ok(c, f.experience):
            continue
        style = normalize(f"{c.work_style or ''} {c.work_type or ''}")
        if f.arrangement and not any(normalize(t) in style for t in _ARR_TERMS[f.arrangement]):
            continue
        if f.employment and not any(normalize(t) in style for t in _EMP_TERMS[f.employment]):
            continue
        hits.append((score, len(cand_skills & set(f.skills)), c))
    hits.sort(key=lambda h: (-h[0], -h[1], -(h[2].id or 0)))
    return [h[2] for h in hits[:limit]], len(hits)


# ----------------------------------------------------------------- the answer
def _relaxations(run, f: Filters, lang: str) -> List[dict]:
    """For each active filter: how many results there would be without it (counts of real rows, never examples)."""
    out = []
    i = 1 if lang == "ar" else 0
    dims = f.dimensions()
    if len(dims) < 2:
        return out
    for d in dims:
        _rows, total = run(f.without(d))
        if total:
            out.append({"drop": d, "label": _DIM_LABEL[d][i], "count": total})
    others = [r for r in out if r["drop"] != "role"]
    pick = others or out                   # "without the job title" is rarely a useful tip
    pick.sort(key=lambda r: -r["count"])
    return pick[:3]


def search(actor, message: Optional[str]) -> Tuple[str, dict]:
    from app import db

    lang = "ar" if AR_RE.search(message or "") else ("ar" if getattr(actor, "language", "en") == "ar" and not re.search(r"[A-Za-z]{3}", message or "") else "en")
    base = {"type": "smart_search", "target": "jobs" if actor.role == "candidate" else "candidates", "filters": [],
            "items": [], "total": 0, "relaxed": []}
    f = interpret(message)
    base["filters"] = chips(f, lang)

    if actor.role == "candidate" and mentions_candidates(message):
        text = _t(lang, "Searching for other candidates is available to employer accounts only. I can search jobs for you instead.",
                  "البحث عن مرشحين آخرين متاح لحسابات الشركات فقط. يمكنني البحث لك عن وظائف بدلاً من ذلك.")
        return text, {**base, "status": "not_allowed", "filters": []}
    if f.empty:
        text = _t(lang, "Tell me a bit more: a job title or field, a city, experience, employment type or skills. "
                        "For example: “Show entry-level Python jobs in Riyadh.”",
                  "أخبرني بتفاصيل أكثر: المسمى أو المجال، المدينة، الخبرة، نوع الدوام أو المهارات. مثال: «وظائف بايثون لمبتدئين في الرياض».")
        return text, {**base, "status": "needs_more_detail"}

    if actor.role == "candidate":
        from app.blueprints.customers import serialize_candidate_job
        from services.customer import Customers
        cust = db.session.get(Customers, int(actor.user_id))
        rows, total = query_jobs(f)
        items = [serialize_candidate_job(j, cust_user_id=cust.user_id if cust else None, cust_id=cust.id if cust else None) for j in rows]
        run = lambda ff: query_jobs(ff, 1)
        noun_en, noun_ar = ("job", "وظيفة")
    else:
        from app.blueprints.companies import serialize_employer_talent_item
        rows, total = query_candidates(int(actor.user_id), f)
        items = [serialize_employer_talent_item(c, full_details=False) for c in rows]
        run = lambda ff: query_candidates(int(actor.user_id), ff, 1)
        noun_en, noun_ar = ("candidate", "مرشح")

    base.update(items=items, total=total)
    if items:
        shown = len(items)
        text = _t(lang, f"Found {total} matching {noun_en}{'s' if total != 1 else ''}"
                        f"{'' if shown == total else f' (showing the first {shown})'}.",
                  f"تم العثور على {total} {noun_ar if total == 1 else ('وظائف' if noun_ar == 'وظيفة' else 'مرشحين')}"
                  f"{'' if shown == total else f' (عرض أول {shown})'}.")
        return text, {**base, "status": "ok"}

    relaxed = _relaxations(run, f, lang)
    base["relaxed"] = relaxed
    applied = _t(lang, ", ".join(c["value"] for c in base["filters"]), "، ".join(c["value"] for c in base["filters"]))
    text = _t(lang, f"No {noun_en}s match all of: {applied}.", f"لا توجد {'وظائف' if noun_ar == 'وظيفة' else 'مرشحون'} تطابق جميع ما يلي: {applied}.")
    if relaxed:
        tips = _t(lang, "; ".join(f"without the {r['label']} filter there are {r['count']}" for r in relaxed),
                  "؛ ".join(f"بدون شرط {r['label']} يوجد {r['count']}" for r in relaxed))
        text += NL + _t(lang, "Try relaxing a filter: ", "جرّب تخفيف أحد الشروط: ") + tips + "."
    else:
        text += NL + _t(lang, "Try different words, another city or fewer filters.", "جرّب كلمات أخرى أو مدينة أخرى أو شروطاً أقل.")
    return text, {**base, "status": "no_results"}


# ----------------------------------------------------------------- orchestrator feature
SMART_SEARCH = "smart_search"


def _direct(actor, message):
    from services.ai.orchestrator import DirectAnswer
    try:
        text, data = search(actor, message)
    except Exception:  # noqa: BLE001 - never fall through to the model with a half-understood search
        logger.exception("smart search failed")
        text = "Search is temporarily unavailable. Please try again. / البحث غير متاح مؤقتاً، حاول مرة أخرى."
        data = {"type": "smart_search", "target": "jobs", "status": "error", "filters": [], "items": [], "total": 0, "relaxed": []}
    return DirectAnswer(text=text, data=data, model="faeda-smart-search")


def register_smart_search(orchestrator) -> None:
    from services.ai.orchestrator import AIFeature

    orchestrator.register_feature(AIFeature(
        name=SMART_SEARCH,
        description="Natural-language search over real FAEDA jobs (candidates) or authorised candidates (companies)",
        system_prompt="Smart search is answered by the server from the database; the model is not used.",
        allowed_roles=frozenset({"candidate", "company"}),
        tool_names=(),
        max_output_tokens=200,
        message_aware=True,
        direct_answer=_direct,
    ))
