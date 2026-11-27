"""
Personalised job recommendations for FAEDA candidates (deterministic and explainable).

The candidate's OWN profile (skills, experience, location, field, work preferences) is compared with
FAEDA's real, active (published) vacancies. Every score, reason, matching skill and missing skill is
computed here from database values; no language model is involved, so nothing can be invented:
a recommended job always exists, is published, and its details come straight from its row.

Score (0-100) = weighted share of the components that can be evaluated for that candidate and job:
    skills       40  candidate skills vs the skills the vacancy names or clearly mentions
    role/field   25  the vacancy's role area vs the candidate's preferred field and skill areas
    location     15  the vacancy's town vs the candidate's location (remote counts partly)
    experience   15  the vacancy's required years vs the candidate's years
    preferences   5  employment type / workplace style the candidate asked for
Components with no information on either side are skipped and the rest are re-weighted, so an
incomplete profile still gets sensible, honestly-labelled results.

Privacy: only the signed-in candidate's own record is read (the id comes from the verified session);
the result contains no other person's data and no contact details.
"""
import json
import logging
import re
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Set, Tuple

from services.ai.job_search import CITY_AR, CITY_GROUPS, NL, ROLE_GROUPS, ROLE_LABELS, _has_phrase, normalize

logger = logging.getLogger("faeda.ai.recommend")

DEFAULT_LIMIT = 6
MAX_LIMIT = 12
SCAN_LIMIT = 800          # newest active jobs compared per request
MIN_SCORE = 20            # below this a job is not recommended

WEIGHTS = {"skills": 40, "role": 25, "location": 15, "experience": 15, "preferences": 5}

# ----------------------------------------------------------------- skill vocabulary
# canonical name -> (aliases, role areas it points to)
SKILLS: Dict[str, Tuple[Tuple[str, ...], Tuple[str, ...]]] = {
    "Python": (("python", "python3", "بايثون"), ("software",)),
    "Flask": (("flask",), ("software",)),
    "Django": (("django", "جانغو", "دجانغو"), ("software",)),
    "FastAPI": (("fastapi", "fast api"), ("software",)),
    "SQL": (("sql", "t-sql", "pl/sql", "sql server", "mysql", "postgresql", "postgres", "sqlite", "oracle db",
             "قواعد بيانات", "قواعد البيانات", "قاعده بيانات", "قاعده البيانات", "قاعدة البيانات"), ("software", "data")),
    "React": (("react", "reactjs", "react.js", "ريأكت"), ("software",)),
    "JavaScript": (("javascript", "js", "ecmascript", "es6", "جافاسكربت"), ("software",)),
    "TypeScript": (("typescript", "ts"), ("software",)),
    "HTML": (("html", "html5"), ("software",)),
    "CSS": (("css", "css3", "sass", "scss", "tailwind", "tailwind css", "bootstrap"), ("software", "design")),
    "Node.js": (("node.js", "nodejs", "node js", "express", "express.js"), ("software",)),
    "Vue": (("vue", "vue.js", "vuejs"), ("software",)),
    "Angular": (("angular", "angularjs"), ("software",)),
    "Redux": (("redux",), ("software",)),
    "Java": (("java", "spring", "spring boot", "جافا"), ("software",)),
    "C#": (("c#", ".net", "dotnet", "asp.net"), ("software",)),
    "C++": (("c++",), ("software",)),
    "PHP": (("php", "laravel", "symfony"), ("software",)),
    "Go": (("golang", "go lang"), ("software",)),
    "Ruby": (("ruby", "rails", "ruby on rails"), ("software",)),
    "Swift": (("swift", "ios"), ("software",)),
    "Kotlin": (("kotlin", "android"), ("software",)),
    "Flutter": (("flutter", "dart"), ("software",)),
    "REST APIs": (("rest", "rest api", "restful", "api", "apis", "web services"), ("software",)),
    "GraphQL": (("graphql",), ("software",)),
    "Docker": (("docker", "containers"), ("software", "security")),
    "Kubernetes": (("kubernetes", "k8s"), ("software",)),
    "AWS": (("aws", "amazon web services"), ("software",)),
    "Azure": (("azure",), ("software",)),
    "Git": (("git", "github", "gitlab"), ("software",)),
    "Linux": (("linux", "unix", "bash"), ("software", "security")),
    "CI/CD": (("ci/cd", "jenkins", "github actions", "devops"), ("software",)),
    "MongoDB": (("mongodb", "mongo", "nosql"), ("software", "data")),
    "Redis": (("redis",), ("software",)),
    "Machine Learning": (("machine learning", "ml", "deep learning", "tensorflow", "pytorch", "scikit-learn",
                          "تعلم الاله", "التعلم الالي"), ("data",)),
    "Data Analysis": (("data analysis", "data analytics", "analytics", "pandas", "numpy", "تحليل البيانات"), ("data",)),
    "Power BI": (("power bi", "powerbi", "tableau", "looker"), ("data",)),
    "Excel": (("excel", "microsoft excel", "اكسل"), ("data", "accounting")),
    "Testing": (("testing", "qa", "selenium", "pytest", "unit testing", "automation testing", "اختبار البرمجيات"), ("software",)),
    "Figma": (("figma", "ui/ux", "ux", "ui design", "adobe xd", "photoshop", "illustrator"), ("design",)),
    "SEO": (("seo", "sem", "google ads", "google analytics"), ("marketing",)),
    "Social Media": (("social media", "content marketing", "تسويق رقمي", "التسويق الرقمي"), ("marketing",)),
    "Accounting": (("accounting", "bookkeeping", "quickbooks", "محاسبه", "المحاسبه"), ("accounting",)),
    "Sales": (("sales", "business development", "crm", "salesforce", "مبيعات"), ("sales",)),
    "Project Management": (("project management", "pmp", "agile", "scrum", "jira", "ادارة المشاريع"), ("project",)),
    "Recruitment": (("recruitment", "talent acquisition", "hr", "human resources", "توظيف", "الموارد البشريه"), ("hr",)),
    "Customer Service": (("customer service", "customer support", "help desk", "خدمه العملاء"), ("support",)),
    "Communication": (("communication", "communication skills", "تواصل", "مهارات التواصل"), ()),
}

_ALIAS: Dict[str, str] = {}
for _canon, (_aliases, _areas) in SKILLS.items():
    _ALIAS[normalize(_canon)] = _canon
    for _a in _aliases:
        _ALIAS[normalize(_a)] = _canon
# Aliases that are too short or too common to be trusted when scanning free text (still fine as a typed skill).
_SCAN_SKIP = {normalize(x) for x in ("js", "ts", "ml", "qa", "go", "api", "apis", "rest", "ux", "hr", "ios", "dart", "sem")}


def canon_skill(raw: str) -> str:
    """Canonical display name for a skill typed by a user or listed by a job (unknown skills kept as written)."""
    n = normalize(raw)
    if n in _ALIAS:
        return _ALIAS[n]
    return " ".join(str(raw).split())[:40]


def skill_areas(skill: str) -> Tuple[str, ...]:
    entry = SKILLS.get(skill)
    return entry[1] if entry else ()


# ----------------------------------------------------------------- parsing helpers
_AR_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
INF = float("inf")


def parse_years(value) -> Optional[Tuple[float, float]]:
    """Years of experience as a (low, high) range from free text, or None when unknown.

    Understands "1 year", "1-3 سنوات", "3-5", "5+ سنوات", "أكثر من 5 سنوات", "بدون خبرة", "fresh graduate".
    """
    if value is None:
        return None
    text = str(value).translate(_AR_DIGITS).strip().lower()
    if not text:
        return None
    norm = normalize(text)
    if any(k in norm for k in ("بدون خبره", "no experience", "fresh", "حديث تخرج", "entry level", "خريج جديد")):
        return (0.0, 1.0)
    if "سنتين" in norm or "سنتان" in norm:
        return (2.0, 2.0)
    if "سنه واحده" in norm:
        return (1.0, 1.0)
    nums = [float(n) for n in re.findall(r"\d+(?:\.\d+)?", text)]
    if not nums:
        return None
    if re.search(r"\+|اكثر من|more than|over|at least|فاكثر", text + " " + norm):
        return (nums[0], INF)
    if len(nums) >= 2:
        return (min(nums[0], nums[1]), max(nums[0], nums[1]))
    return (nums[0], nums[0])


def _fmt_years(rng: Tuple[float, float], lang: str) -> str:
    lo, hi = rng

    def num(x: float) -> str:
        return str(int(x)) if float(x).is_integer() else str(x)

    if hi == INF:
        return f"{num(lo)}+ " + ("سنوات" if lang == "ar" else "years")
    if lo == 0 and hi <= 1:
        return "بدون خبرة" if lang == "ar" else "no experience"
    if lo == hi:
        n = int(lo) if float(lo).is_integer() else lo
        if lang == "ar":
            return "سنة واحدة" if n == 1 else ("سنتان" if n == 2 else f"{num(lo)} سنوات")
        return f"{num(lo)} year" + ("" if n == 1 else "s")
    return f"{num(lo)}-{num(hi)} " + ("سنوات" if lang == "ar" else "years")


def parse_skill_list(value) -> List[str]:
    """Skills from a job's required_skills column: a JSON list or a comma/Arabic-comma separated string."""
    if value is None:
        return []
    text = str(value).strip()
    if not text:
        return []
    items: Iterable
    if text.startswith("["):
        try:
            data = json.loads(text)
            items = data if isinstance(data, list) else [text]
        except ValueError:
            items = re.split(r"[,،;\n]", text.strip("[]"))
    else:
        items = re.split(r"[,،;\n]", text)
    out, seen = [], set()
    for item in items:
        s = str(item).strip().strip("\"'")
        if s and normalize(s) not in seen:
            seen.add(normalize(s))
            out.append(s)
    return out[:25]


def cities_in(text: str) -> Set[str]:
    n = normalize(text)
    return {cid for cid, (_name, names) in CITY_GROUPS.items() if cid != "remote" and any(_has_phrase(n, x) for x in names)}


def role_areas_in(text: str) -> Set[str]:
    n = normalize(text)
    return {rid for rid, (_trig, matches) in ROLE_GROUPS.items() if any(_has_phrase(n, m) or m in n for m in matches if len(m) > 2)}


def skills_in_text(text: str) -> List[str]:
    """Known skills clearly mentioned in free text (a vacancy title/description)."""
    n = normalize(text)
    found: List[str] = []
    for alias, canon in _ALIAS.items():
        if alias in _SCAN_SKIP or len(alias) < 2 or canon in found:
            continue
        if _has_phrase(n, alias):
            found.append(canon)
    return found


# ----------------------------------------------------------------- profile
@dataclass
class Profile:
    skills: List[str] = field(default_factory=list)
    years: Optional[Tuple[float, float]] = None
    years_text: str = ""
    locations: Set[str] = field(default_factory=set)      # city group ids
    location_text: str = ""
    field_text: str = ""
    field_areas: Set[str] = field(default_factory=set)
    work_type: str = ""
    work_style: str = ""
    expected_salary: Optional[int] = None
    education: str = ""

    @property
    def skill_areas(self) -> Set[str]:
        areas: Set[str] = set()
        for s in self.skills:
            areas.update(skill_areas(s))
        return areas

    @property
    def has_signal(self) -> bool:
        return bool(self.skills or self.field_text or self.years or self.locations)


def load_profile(customer_id: int) -> Optional[Profile]:
    """The candidate's OWN authorised profile data (read-only). None if the account does not exist."""
    from app import db
    from services.customer import Customers
    from services.skills import Skills

    cust = db.session.get(Customers, int(customer_id))
    if cust is None or cust.deleted_at is not None:
        return None
    raw_skills = [s.skill_name for s in Skills.query.filter_by(customer_id=cust.id).limit(60).all()]
    skills: List[str] = []
    for s in raw_skills:
        c = canon_skill(s)
        if c and c not in skills:
            skills.append(c)
    loc_text = " ".join(x for x in (cust.government, cust.country) if x)
    return Profile(
        skills=skills,
        years=parse_years(cust.years_of_skills),
        years_text=str(cust.years_of_skills or "").strip(),
        locations=cities_in(str(cust.government or "")) or cities_in(loc_text),
        location_text=str(cust.government or cust.country or "").strip(),
        field_text=str(cust.preferred_field_of_work or "").strip(),
        field_areas=role_areas_in(str(cust.preferred_field_of_work or "")),
        work_type=str(cust.work_type or "").strip(),
        work_style=str(cust.work_style or "").strip(),
        expected_salary=cust.expected_salary,
        education=str(cust.educational_qualification or cust.education_statue or "").strip(),
    )


def profile_gaps(profile: Profile) -> List[str]:
    """Machine ids of profile items that would improve the recommendations."""
    gaps = []
    if not profile.skills:
        gaps.append("skills")
    if not profile.years:
        gaps.append("experience")
    if not profile.locations:
        gaps.append("location")
    if not profile.field_text:
        gaps.append("field")
    return gaps


# ----------------------------------------------------------------- scoring one job
@dataclass
class Match:
    job_id: int
    score: int
    matched: List[str]
    missing: List[str]
    reasons: List[str]
    cautions: List[str]
    parts: Dict[str, float]


def _job_blob(job) -> str:
    return " ".join(str(x or "") for x in (job.title, job.specialization, getattr(job, "category", None)))


def _job_skills(job) -> Tuple[List[str], List[str]]:
    """(skills the vacancy names, skills clearly mentioned in its text), canonical and de-duplicated."""
    named = [canon_skill(s) for s in parse_skill_list(job.required_skills)]
    mentioned = skills_in_text(" ".join([_job_blob(job), str(job.job_description or "")[:2000]]))
    out: List[str] = []
    for s in named + mentioned:
        if s and s not in out:
            out.append(s)
    return out[:15], mentioned


def _salary_ok(job, expected: Optional[int]) -> Optional[bool]:
    if not expected:
        return None
    top = job.salary_max or job.salary_min
    return None if not top else top >= expected


def _text(lang: str, en: str, ar: str) -> str:
    return ar if lang == "ar" else en


def _join(items: List[str], lang: str) -> str:
    return ("، " if lang == "ar" else ", ").join(items)


def score_job(job, profile: Profile, lang: str = "en") -> Optional[Match]:
    """Score one vacancy for this candidate, or None when it is not relevant at all."""
    lang = "ar" if lang == "ar" else "en"
    job_skills, _mentioned = _job_skills(job)
    cand = {normalize(s): s for s in profile.skills}
    matched = [s for s in job_skills if normalize(s) in cand]
    missing = [s for s in job_skills if normalize(s) not in cand]
    parts: Dict[str, float] = {}
    reasons: List[str] = []
    cautions: List[str] = []

    # --- skills
    if profile.skills and job_skills:
        ratio = len(matched) / len(job_skills)
        # Matching three of three skills is stronger evidence than matching one of one.
        parts["skills"] = ratio * (0.85 + 0.15 * min(1.0, len(matched) / 3)) if matched else 0.0
    # --- role / field
    # The job TITLE is the strong signal. The specialization/category column is a weak one: in real data it is
    # often a list of industries unrelated to the title ("HVAC Technician" tagged "Information Technology").
    title_areas = role_areas_in(str(job.title or ""))
    other_areas = role_areas_in(f"{job.specialization or ''} {getattr(job, 'category', None) or ''}") - title_areas
    field_hit = profile.field_areas & title_areas
    skill_hit = profile.skill_areas & title_areas
    if profile.field_areas or profile.skill_areas:
        if field_hit:
            parts["role"] = 1.0
        elif skill_hit:
            parts["role"] = 0.75
        elif (profile.field_areas | profile.skill_areas) & other_areas:
            parts["role"] = 0.3
        else:
            parts["role"] = 0.0
    elif profile.field_text:
        blob = normalize(_job_blob(job))
        ft = normalize(profile.field_text)
        parts["role"] = 1.0 if ft and (ft in blob or any(w in blob for w in ft.split() if len(w) > 3)) else 0.0
        field_hit = {"text"} if parts["role"] else set()
    relevant = bool(matched) or parts.get("role", 0) > 0
    if not relevant:
        return None
    role_known = bool(profile.field_areas or profile.skill_areas)
    # off_role: the title itself is not in the candidate's area (even if the industry column or a listed skill is).
    off_role = role_known and not (field_hit or skill_hit)
    if off_role and "skills" in parts:
        parts["skills"] *= 0.4
    no_skills_listed = bool(profile.skills) and not job_skills
    if no_skills_listed:
        parts["skills"] = 0.5   # unknown, not a match: the vacancy names no skills to compare with

    # --- location
    # Towns look like "City, Region, Country": the first part is the city ("Jiddah, Makkah" is Jeddah, not Makkah).
    town_text = str(job.town or "")
    town_cities = cities_in(town_text.split(",")[0]) or cities_in(town_text)
    remote = "remote" in normalize(f"{job.workplace or ''} {job.preferred_work_style or ''}") or "عن بعد" in normalize(job.workplace or "")
    if profile.locations:
        if town_cities & profile.locations:
            parts["location"] = 1.0
        elif remote:
            parts["location"] = 0.6
        elif town_cities:
            parts["location"] = 0.0
        else:
            parts["location"] = 0.4  # town too generic ("Saudi Arabia") to compare
    # --- experience
    job_years = parse_years(job.skills_years)
    exp_status = None
    if profile.years and job_years:
        (clo, chi), (jlo, jhi) = profile.years, job_years
        if chi < jlo:
            gap = jlo - chi
            parts["experience"] = max(0.2, 1 - 0.25 * gap)
            exp_status = "below"
        elif clo > jhi + 2:
            parts["experience"] = 0.85
            exp_status = "above"
        else:
            parts["experience"] = 1.0
            exp_status = "meets"
    # --- preferences
    pref_bits = []
    if profile.work_type and job.job_type:
        pref_bits.append(normalize(profile.work_type) in normalize(job.job_type) or normalize(job.job_type) in normalize(profile.work_type))
    if profile.work_style and job.workplace:
        pref_bits.append(normalize(profile.work_style) in normalize(job.workplace) or normalize(job.workplace) in normalize(profile.work_style))
    if pref_bits:
        parts["preferences"] = sum(pref_bits) / len(pref_bits)

    total_w = sum(WEIGHTS[k] for k in parts)
    score = round(100 * sum(WEIGHTS[k] * v for k, v in parts.items()) / total_w) if total_w else 0
    if score < MIN_SCORE:
        return None

    # --- explanations (localised, built only from the data above)
    if matched:
        reasons.append(_text(lang, f"Matches {len(matched)} of your skills: {_join(matched[:6], lang)}",
                             f"تطابق {len(matched)} من مهاراتك: {_join(matched[:6], lang)}"))
    if field_hit and field_hit != {"text"}:
        labels = [ROLE_LABELS[a][1 if lang == "ar" else 0] for a in sorted(field_hit) if a in ROLE_LABELS]
        if labels:
            reasons.append(_text(lang, f"In your preferred field ({_join(labels, lang)})", f"ضمن مجالك المفضل ({_join(labels, lang)})"))
    elif field_hit == {"text"}:
        reasons.append(_text(lang, f"Related to your preferred field: {profile.field_text}", f"مرتبطة بمجالك المفضل: {profile.field_text}"))
    elif skill_hit and not matched:
        labels = [ROLE_LABELS[a][1 if lang == "ar" else 0] for a in sorted(skill_hit) if a in ROLE_LABELS]
        if labels:
            reasons.append(_text(lang, f"Same area as your skills ({_join(labels, lang)})", f"في نفس مجال مهاراتك ({_join(labels, lang)})"))
    if no_skills_listed:
        cautions.append(_text(lang, "The vacancy does not list required skills, so skill matching is unknown",
                              "الوظيفة لا تذكر المهارات المطلوبة، لذا مطابقة المهارات غير معروفة"))
    if off_role:
        cautions.append(_text(lang, "The job title is in a different field from your profile; it only lists some of your skills",
                              "عنوان الوظيفة في مجال مختلف عن ملفك؛ وهي تذكر بعض مهاراتك فقط"))
    if profile.locations and parts.get("location") == 1.0:
        city = next(iter(sorted(town_cities & profile.locations)))
        reasons.append(_text(lang, f"Located in {CITY_GROUPS[city][0]}, your preferred location", f"تقع في {CITY_AR[city]}، موقعك المفضل"))
    elif profile.locations and parts.get("location") == 0.6:
        reasons.append(_text(lang, "Remote, so you can work from your preferred location", "عن بعد، فيمكنك العمل من موقعك المفضل"))
    elif profile.locations and parts.get("location") == 0.0:
        where = next(iter(sorted(town_cities)))
        cautions.append(_text(lang, f"Located in {CITY_GROUPS[where][0]}, outside your preferred location",
                              f"تقع في {CITY_AR[where]}، خارج موقعك المفضل"))
    no_exp_job = bool(job_years and job_years[0] == 0 and job_years[1] <= 1)
    if exp_status in ("meets", "above") and no_exp_job:
        reasons.append(_text(lang, f"No experience required; you have {_fmt_years(profile.years, lang)}",
                             f"لا تتطلب خبرة، وخبرتك {_fmt_years(profile.years, lang)}"))
    elif exp_status == "meets":
        reasons.append(_text(lang, f"Asks for {_fmt_years(job_years, lang)} of experience and you have {_fmt_years(profile.years, lang)}",
                             f"تطلب خبرة {_fmt_years(job_years, lang)} وخبرتك {_fmt_years(profile.years, lang)}"))
    elif exp_status == "below":
        cautions.append(_text(lang, f"Asks for {_fmt_years(job_years, lang)} of experience; you have {_fmt_years(profile.years, lang)}",
                              f"تطلب خبرة {_fmt_years(job_years, lang)} وخبرتك {_fmt_years(profile.years, lang)}"))
    elif exp_status == "above":
        reasons.append(_text(lang, f"Your {_fmt_years(profile.years, lang)} of experience is above the {_fmt_years(job_years, lang)} asked",
                             f"خبرتك ({_fmt_years(profile.years, lang)}) أعلى من المطلوب ({_fmt_years(job_years, lang)})"))
    if parts.get("preferences") == 1.0:
        reasons.append(_text(lang, "Matches your preferred work type and style", "تطابق نوع وأسلوب العمل المفضلين لديك"))
    sal = _salary_ok(job, profile.expected_salary)
    if sal is True:
        reasons.append(_text(lang, "The salary range meets your expectation", "نطاق الراتب يلبي توقعاتك"))
    elif sal is False:
        cautions.append(_text(lang, "The salary range is below your expectation", "نطاق الراتب أقل من توقعاتك"))
    if missing and matched:
        cautions.append(_text(lang, f"{len(missing)} skill(s) to add: {_join(missing[:5], lang)}",
                              f"مهارات يمكن إضافتها ({len(missing)}): {_join(missing[:5], lang)}"))
    if not reasons:
        reasons.append(_text(lang, "Relevant to your profile", "مناسبة لملفك"))
    return Match(job.id, score, matched, missing[:8], reasons[:5], cautions[:3], parts)


# ----------------------------------------------------------------- the recommendation run
def _salary_text(job, lang: str) -> str:
    if job.salary_min and job.salary_max:
        return f"{job.salary_min}-{job.salary_max} " + ("ريال" if lang == "ar" else "SAR")
    if job.salary_min or job.salary_max:
        return (f"من {job.salary_min or job.salary_max} ريال" if lang == "ar" else f"from {job.salary_min or job.salary_max} SAR")
    return ""


_PLACEHOLDERS = {"not applicable", "n/a", "na", "nan", "none", "null", "unknown", "غير محدد", "لا ينطبق"}


def _shown(value) -> str:
    """A job field for display: placeholder values from imported data ("Not Applicable", "nan") become empty."""
    text = " ".join(str(value or "").split())
    return "" if normalize(text) in _PLACEHOLDERS else text


def _card(job, match: Optional[Match], company: str, lang: str, personalised: bool) -> dict:
    return {
        "jobId": job.id,
        "title": str(job.title or ""),
        "company": company,
        "town": _shown(job.town),
        "jobType": _shown(job.job_type),
        "workplace": _shown(job.workplace),
        "experienceRequired": (_fmt_years(parse_years(job.skills_years), lang) if parse_years(job.skills_years) else str(job.skills_years or "")),
        "salary": _salary_text(job, lang),
        "postedAt": job.date_posted.isoformat() if getattr(job, "date_posted", None) else None,
        "personalised": personalised,
        "score": match.score if match else None,
        "matchedSkills": match.matched if match else [],
        "missingSkills": match.missing if match else [],
        "reasons": match.reasons if match else [],
        "cautions": match.cautions if match else [],
    }


def recommend(customer_id: int, lang: str = "en", limit: int = DEFAULT_LIMIT) -> dict:
    """Recommendations for one candidate. Always a dict; `status` is one of:
       ok | profile_partial | profile_incomplete | no_matches | no_profile."""
    from app import db
    from services.company import Company
    from services.customer import customer_jobs
    from services.job import Jobs

    lang = "ar" if lang == "ar" else "en"
    limit = max(1, min(int(limit or DEFAULT_LIMIT), MAX_LIMIT))
    profile = load_profile(customer_id)
    if profile is None:
        return {"status": "no_profile", "profile": None, "gaps": [], "recommendations": []}

    cust_key = None
    try:
        from services.customer import Customers
        row = db.session.get(Customers, int(customer_id))
        cust_key = row.user_id if row else None
    except Exception:  # noqa: BLE001
        cust_key = None
    applied: Set[int] = set()
    if cust_key:
        applied = {r[0] for r in db.session.query(customer_jobs.c.job_id).filter(customer_jobs.c.customer_id == cust_key).all()}

    jobs = (
        Jobs.query.filter(Jobs.status == "approved")
        .order_by(Jobs.date_posted.desc()).limit(SCAN_LIMIT).all()
    )
    jobs = [j for j in jobs if j.id not in applied]
    names: Dict[int, str] = {}
    cids = {j.company_id for j in jobs if j.company_id}
    if cids:
        for cid, en, ar in Company.query.with_entities(Company.id, Company.company_english_name, Company.company_arabic_name) \
                .filter(Company.id.in_(cids)).all():
            names[cid] = (ar or en or "") if lang == "ar" else (en or ar or "")

    gaps = profile_gaps(profile)
    summary = {
        "skills": profile.skills[:12],
        "experience": _fmt_years(profile.years, lang) if profile.years else "",
        "location": profile.location_text,
        "field": profile.field_text,
        "gaps": gaps,
    }

    if not profile.has_signal:
        latest = [_card(j, None, names.get(j.company_id, ""), lang, False) for j in jobs[:3]]
        return {"status": "profile_incomplete", "profile": summary, "gaps": gaps, "recommendations": latest}

    matches: List[Tuple[Match, object]] = []
    for job in jobs:
        m = score_job(job, profile, lang)
        if m is not None:
            matches.append((m, job))
    matches.sort(key=lambda t: (-t[0].score, -len(t[0].matched), -(t[1].date_posted.timestamp() if t[1].date_posted else 0), t[1].id))
    top = matches[:limit]
    cards = [_card(job, m, names.get(job.company_id, ""), lang, True) for m, job in top]
    if not cards:
        return {"status": "no_matches", "profile": summary, "gaps": gaps, "recommendations": []}
    return {"status": "profile_partial" if gaps else "ok", "profile": summary, "gaps": gaps, "recommendations": cards}


# ----------------------------------------------------------------- chat answer (text + structured data)
GAP_LABELS = {
    "skills": ("your skills", "مهاراتك"),
    "experience": ("your years of experience", "سنوات خبرتك"),
    "location": ("your preferred location", "موقعك المفضل"),
    "field": ("your preferred field of work", "مجال عملك المفضل"),
}

RECOMMEND_MARKERS = [normalize(x) for x in (
    "recommend", "recommendation", "recommendations", "suggest jobs", "suggest me", "jobs for me", "job for me",
    "jobs that fit", "jobs that match", "jobs fit my", "jobs match my", "fit my profile", "fits my profile", "match my profile",
    "matches my profile", "match my skills", "fit my skills", "best jobs for", "suitable jobs", "jobs suitable",
    "what jobs should i", "which jobs should i", "which open jobs fit", "jobs i qualify", "right for me",
    "رشح", "ترشيح", "ترشح", "توصيه", "توصيات", "اقترح", "اقتراحات", "الوظائف المناسبه", "وظائف مناسبه", "وظائف تناسب",
    "تناسبني", "مناسبه لي", "مناسبه لملفي", "تناسب ملفي", "تناسب مهاراتي", "تطابق مهاراتي", "ما الوظائف المفتوحه المناسبه",
)]


def recommendation_intent(message: Optional[str]) -> bool:
    n = normalize(message)
    if not n:
        return False
    return any(m in n for m in RECOMMEND_MARKERS)


def _list_line(card: dict, index: int, lang: str) -> str:
    bits = [b for b in (card["town"], card["jobType"]) if b]
    where = f" ({', '.join(bits)})" if bits else ""
    company = f" - {card['company']}" if card["company"] else ""
    score = f" - {card['score']}%" if card.get("score") is not None else ""
    return f"{index}. {card['title']}{company}{where}{score} - /jobs/{card['jobId']}"


def answer_recommendations(customer_id: int, lang: str) -> Tuple[str, dict]:
    """(text for the conversation history, structured data for the UI cards)."""
    lang = "ar" if lang == "ar" else "en"
    result = recommend(customer_id, lang)
    status, cards, gaps = result["status"], result["recommendations"], result["gaps"]
    gap_text = _join([GAP_LABELS[g][1 if lang == "ar" else 0] for g in gaps], lang)
    summary = result.get("profile") or {}
    used = []
    if summary.get("skills"):
        used.append(_text(lang, "skills: ", "المهارات: ") + _join(summary["skills"][:6], lang))
    if summary.get("experience"):
        used.append(_text(lang, "experience: ", "الخبرة: ") + summary["experience"])
    if summary.get("location"):
        used.append(_text(lang, "location: ", "الموقع: ") + summary["location"])
    used_text = "؛ ".join(used) if lang == "ar" else "; ".join(used)

    if status == "no_profile":
        intro = _text(lang, "I could not find your candidate profile, so I cannot recommend jobs yet.",
                      "لم أجد ملفك المهني، لذا لا أستطيع ترشيح وظائف حالياً.")
    elif status == "profile_incomplete":
        intro = _text(
            lang,
            f"Your profile does not have enough information yet for personal recommendations. Please add {gap_text} "
            "in My Profile. Meanwhile, here are the latest open jobs on FAEDA (not personalised):",
            f"ملفك المهني لا يحتوي بعد على معلومات كافية لترشيحات شخصية. يرجى إضافة {gap_text} في صفحة الملف المهني. "
            "وفي هذه الأثناء، هذه أحدث الوظائف المفتوحة على فائدة (غير مخصصة لك):",
        ) if cards else _text(
            lang,
            f"Your profile does not have enough information yet for personal recommendations. Please add {gap_text} in My Profile.",
            f"ملفك المهني لا يحتوي بعد على معلومات كافية لترشيحات شخصية. يرجى إضافة {gap_text} في صفحة الملف المهني.",
        )
    elif status == "no_matches":
        intro = _text(
            lang,
            "I could not find an open job that matches your profile right now"
            + (f" ({used_text})" if used_text else "") + ". Try adding more skills, or browse all jobs on the Jobs page (/jobs).",
            "لم أجد حالياً وظيفة مفتوحة تطابق ملفك" + (f" ({used_text})" if used_text else "")
            + ". جرّب إضافة مهارات أكثر، أو تصفح كل الوظائف في صفحة الوظائف (/jobs).",
        )
    else:
        n = len(cards)
        intro = _text(
            lang,
            f"I found {n} open job{'s' if n != 1 else ''} that match your profile ({used_text}), best match first:",
            f"وجدت {n} {'وظيفة' if n == 1 or n > 10 else 'وظائف'} مفتوحة تطابق ملفك ({used_text})، الأفضل تطابقاً أولاً:",
        )
        if status == "profile_partial":
            intro += NL + NL + _text(lang, f"Tip: add {gap_text} to your profile for more accurate matches.",
                                      f"نصيحة: أضف {gap_text} إلى ملفك للحصول على ترشيحات أدق.")

    lines = [intro]
    if cards:
        body = []
        for i, c in enumerate(cards, 1):
            line = _list_line(c, i, lang)
            if c["reasons"]:
                line += NL + "   " + _text(lang, "Why: ", "السبب: ") + ("؛ " if lang == "ar" else "; ").join(c["reasons"][:2])
            body.append(line)
        lines.append(NL.join(body))
    data = {"type": "job_recommendations", "status": status, "intro": intro, "profile": summary, "gaps": gaps,
            "recommendations": cards}
    return (NL + NL).join(lines), data
