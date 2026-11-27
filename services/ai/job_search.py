"""
Arabic + English job search for the AI Career Assistant.

When a candidate writes a search request ("Find software engineering jobs in Riyadh." or
"أبحث عن وظيفة مهندس برمجيات في الرياض"), the SERVER searches FAEDA's real, published jobs and
hands the matches to the model, which then only has to present them in the right language.
The model never searches, never sees unpublished jobs, and never invents listings.

How a query is understood (no model involved, so it is fast and predictable):
* role phrases and city names are matched through small bilingual synonym tables
  (مهندس برمجيات == software engineer, الرياض == Riyadh, ...),
* Arabic is normalised (alef/ya/ta-marbuta variants, diacritics, tatweel) before matching,
* leftover meaningful words become plain keywords (e.g. "python"),
* a search is only run when the text looks like a job search (a job word AND a search verb)
  and yields at least one role, city or keyword, so "how do I search for jobs?" does not.
"""
import re
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Tuple

MAX_RESULTS = 6
SCAN_LIMIT = 600  # newest published jobs considered per search

# ----------------------------------------------------------------- normalisation
_DIACRITICS = re.compile(r"[ً-ٰٟـ]")
_AR_PUNCT = re.compile(r"[،؛؟٪-٭]")
_NON_WORD = re.compile(r"[^\w؀-ۿ+#./]+", re.UNICODE)


def normalize(text: Optional[str]) -> str:
    """Lower-case and fold Arabic spelling variants so "الرياض"/"رياض", "أ/ا", "ى/ي" compare equal."""
    t = (text or "").lower()
    t = _AR_PUNCT.sub(" ", _DIACRITICS.sub("", t))
    t = (t.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا").replace("ى", "ي")
          .replace("ة", "ه").replace("ؤ", "و").replace("ئ", "ي"))
    # "." and "/" stay inside words (node.js, ci/cd) but never at their edges ("Riyadh." -> "riyadh").
    tokens = (tok.strip("./") for tok in _NON_WORD.sub(" ", t).split())
    return " ".join(tok for tok in tokens if tok)


def _n(*phrases: str) -> Tuple[str, ...]:
    return tuple(normalize(p) for p in phrases)


# ----------------------------------------------------------------- vocabulary
# role group -> (phrases that TRIGGER it in the user's query, phrases that MATCH a job's text)
ROLE_GROUPS: Dict[str, Tuple[Tuple[str, ...], Tuple[str, ...]]] = {
    "software": (
        _n("software", "software engineer", "software engineering", "software developer", "software development", "programmer",
           "developer", "مهندس برمجيات", "مهندسة برمجيات", "هندسة البرمجيات", "مطور برمجيات", "مطور", "مبرمج",
           "برمجيات", "تطوير البرمجيات"),
        _n("software", "developer", "programmer", "backend", "back-end", "frontend", "front-end", "full stack",
           "fullstack", "web developer", "mobile developer", "devops", "information technology", "computer software",
           "cloud", "تقنيه المعلومات", "هندسه السحابه", "برمجيات", "مطور", "مبرمج", "برمجه", "تطوير"),
    ),
    "data": (
        _n("data analyst", "data scientist", "data engineer", "data analysis", "business intelligence", "bi developer",
           "محلل بيانات", "تحليل البيانات", "علم البيانات", "عالم بيانات", "مهندس بيانات"),
        _n("data", "analyst", "analytics", "business intelligence", "bi ", "بيانات", "محلل", "تحليل"),
    ),
    "marketing": (
        _n("marketing", "digital marketing", "social media", "تسويق", "التسويق", "التسويق الرقمي"),
        _n("marketing", "social media", "seo", "brand", "تسويق", "اعلان"),
    ),
    "hr": (
        _n("human resources", "hr", "recruiter", "recruitment", "talent acquisition", "الموارد البشريه", "موارد بشريه",
           "اخصائي موارد", "توظيف"),
        _n("human resources", "hr ", "recruit", "talent", "موارد بشريه", "توظيف"),
    ),
    "accounting": (
        _n("accountant", "accounting", "finance", "financial", "auditor", "محاسب", "محاسبه", "المحاسبه", "مالي", "ماليه"),
        _n("account", "finance", "financial", "audit", "محاسب", "ماليه", "مالي"),
    ),
    "sales": (
        _n("sales", "business development", "account manager", "مبيعات", "المبيعات", "مندوب مبيعات"),
        _n("sales", "business development", "account manager", "مبيعات"),
    ),
    "design": (
        _n("designer", "ui/ux", "ux", "ui designer", "graphic design", "مصمم", "تصميم", "تجربه المستخدم"),
        _n("design", "ui/ux", "ux", "ui ", "graphic", "مصمم", "تصميم"),
    ),
    "project": (
        _n("project manager", "product manager", "project management", "مدير مشروع", "مدير مشاريع", "ادارة المشاريع",
           "مدير منتج"),
        _n("project manager", "product manager", "project", "product", "مدير مشروع", "مشاريع", "منتج"),
    ),
    "security": (
        _n("cyber security", "cybersecurity", "information security", "security engineer", "الامن السيبراني",
           "امن سيبراني", "امن المعلومات"),
        _n("security", "cyber", "امن", "سيبراني"),
    ),
    "engineering": (
        _n("civil engineer", "mechanical engineer", "electrical engineer", "مهندس مدني", "مهندس ميكانيكي", "مهندس كهربائي"),
        _n("civil", "mechanical", "electrical", "engineer", "مدني", "ميكانيك", "كهرباء", "مهندس"),
    ),
    "support": (
        _n("customer service", "customer support", "help desk", "it support", "خدمه العملاء", "دعم فني", "الدعم الفني"),
        _n("customer service", "customer support", "support", "help desk", "خدمه العملاء", "دعم"),
    ),
    "healthcare": (
        _n("nurse", "doctor", "pharmacist", "healthcare", "ممرض", "ممرضه", "طبيب", "صيدلي"),
        _n("nurse", "doctor", "pharmac", "health", "ممرض", "طبيب", "صيدل", "صحي"),
    ),
    "education": (
        _n("teacher", "lecturer", "instructor", "معلم", "معلمه", "مدرس", "محاضر"),
        _n("teacher", "lecturer", "instructor", "teaching", "معلم", "مدرس", "محاضر", "تدريس"),
    ),
}

# city group -> (display name, names that TRIGGER it / MATCH a job's town)
CITY_GROUPS: Dict[str, Tuple[str, Tuple[str, ...]]] = {
    "riyadh": ("Riyadh", _n("riyadh", "الرياض", "رياض")),
    "jeddah": ("Jeddah", _n("jeddah", "jidda", "jiddah", "جده", "جدة")),
    "dammam": ("Dammam", _n("dammam", "الدمام")),
    "khobar": ("Khobar", _n("khobar", "al khobar", "الخبر")),
    "makkah": ("Makkah", _n("makkah", "mecca", "مكه", "مكه المكرمه")),
    "madinah": ("Madinah", _n("madinah", "medina", "المدينه", "المدينه المنوره")),
    "abha": ("Abha", _n("abha", "ابها")),
    "tabuk": ("Tabuk", _n("tabuk", "تبوك")),
    "jubail": ("Jubail", _n("jubail", "الجبيل")),
    "taif": ("Taif", _n("taif", "الطايف", "الطائف")),
    "buraydah": ("Buraydah", _n("buraydah", "بريده")),
    "neom": ("NEOM", _n("neom", "نيوم")),
    "remote": ("Remote", _n("remote", "work from home", "عن بعد")),
}

JOB_WORDS = _n("job", "jobs", "vacancy", "vacancies", "position", "positions", "opening", "openings", "hiring",
               "career", "work", "وظيفه", "وظائف", "وظايف", "شاغر", "شواغر", "فرصه", "فرص", "عمل")
SEARCH_VERBS = _n("find", "search", "searching", "looking", "look for", "show", "list", "want", "need", "get me",
                  "ابحث", "ابحث عن", "ابحث لي", "ابغي", "ابي", "اريد", "احتاج", "دلني", "اعرض", "اعطني", "هل توجد", "هل يوجد")
QUESTION_WORDS = set(_n("how", "what", "why", "when", "where", "which", "who", "كيف", "لماذا", "متى", "ماذا", "اين", "ما", "من هو"))
STOPWORDS = set(_n(
    "find", "search", "searching", "show", "list", "me", "for", "in", "at", "a", "an", "the", "of", "to", "and", "or",
    "jobs", "job", "work", "position", "positions", "opening", "openings", "vacancy", "vacancies", "looking", "want",
    "need", "get", "please", "any", "some", "available", "open", "new", "latest", "faeda", "how", "do", "i", "can",
    "apply", "my", "is", "there", "are", "with", "on", "near", "around", "ابحث", "ابغي", "ابي", "اريد", "احتاج", "عن",
    "في", "ب", "من", "الى", "لي", "على", "وظيفه", "وظائف", "وظايف", "شاغر", "شواغر", "فرصه", "فرص", "عمل", "مطلوب",
    "هل", "توجد", "يوجد", "اعرض", "اعطني", "دلني", "ممكن", "لو", "سمحت", "متاحه", "متاح", "جديده", "ال",
))


# ----------------------------------------------------------------- query understanding
@dataclass
class SearchQuery:
    roles: List[str] = field(default_factory=list)       # role group ids
    role_phrases: List[str] = field(default_factory=list)  # phrases to match in job text
    cities: List[str] = field(default_factory=list)      # city group ids
    keywords: List[str] = field(default_factory=list)    # leftover plain keywords

    @property
    def empty(self) -> bool:
        return not (self.roles or self.cities or self.keywords)


_AR_PREFIX = r"(?:و|ف)?(?:ب|ل|ك|لل)?(?:ال)?"
_AR_SUFFIX = r"(?:ين|ون|ان|ات|ه|ها|هم)?"
_phrase_cache: Dict[str, "re.Pattern[str]"] = {}


def _has_phrase(text: str, phrase: str) -> bool:
    """Whole-word containment on already-normalised text.

    Arabic words glue prefixes and plural/pronoun endings onto the stem (للمبرمجين, بالرياض, وظائفي),
    so Arabic phrases also match with those attachments.
    """
    if not phrase:
        return False
    if not re.search(r"[؀-ۿ]", phrase):
        return f" {phrase} " in f" {text} "
    pattern = _phrase_cache.get(phrase)
    if pattern is None:
        pattern = re.compile(rf"(?:^|\s){_AR_PREFIX}{re.escape(phrase)}{_AR_SUFFIX}(?=\s|$)")
        _phrase_cache[phrase] = pattern
    return bool(pattern.search(text))


def looks_like_job_search(message: Optional[str]) -> bool:
    t = normalize(message)
    if not t:
        return False
    # Arabic words carry attached prefixes (وظيفة/للوظيفة), so substring-match the Arabic stems.
    has_job = any(_has_phrase(t, w) for w in JOB_WORDS) or any(w in t for w in _n("وظيف", "وظائف", "شاغر", "فرص"))
    arabic_verb_stems = _n("ابحث", "ابغي", "اريد", "احتاج", "دلني", "اعرض")
    has_verb = any(_has_phrase(t, v) for v in SEARCH_VERBS) or any(t.startswith(v) or f" {v}" in t for v in arabic_verb_stems)
    return has_job and has_verb


def parse_query(message: Optional[str]) -> SearchQuery:
    t = normalize(message)
    q = SearchQuery()
    consumed: List[str] = []

    for city_id, (_name, names) in CITY_GROUPS.items():
        hit = [n for n in names if _has_phrase(t, n)]
        if hit:
            q.cities.append(city_id)
            consumed += hit

    for role_id, (triggers, matches) in ROLE_GROUPS.items():
        hit = [p for p in triggers if _has_phrase(t, p)]
        if hit:
            q.roles.append(role_id)
            q.role_phrases += [m for m in matches if m not in q.role_phrases]
            consumed += hit

    rest = t
    for phrase in sorted(consumed, key=len, reverse=True):
        rest = f" {rest} ".replace(f" {phrase} ", " ").strip()
    for token in rest.split():
        bare = token[1:] if token.startswith("ال") and len(token) > 4 else token
        if token in STOPWORDS or bare in STOPWORDS or len(bare) < 3 or token.isdigit():
            continue
        q.keywords.append(token)
    q.keywords = q.keywords[:5]
    # A bare question ("how do I search for jobs?", "كيف أبحث عن وظيفة؟") is a how-to, not a search:
    # without a recognised role or city, a question word means do not search.
    if not q.roles and not q.cities and any(_has_phrase(t, w) for w in QUESTION_WORDS):
        q.keywords = []
    return q


# ----------------------------------------------------------------- searching
@dataclass
class JobHit:
    id: int
    title: str
    company: str
    town: str
    job_type: str
    salary_min: Optional[int]
    salary_max: Optional[int]
    city_match: bool
    role_match: bool


def _job_blob(job) -> str:
    return normalize(" ".join(str(x or "") for x in (
        job.title, job.specialization, getattr(job, "category", None), getattr(job, "required_skills", None),
    )))


def search_jobs(query: SearchQuery, limit: int = MAX_RESULTS) -> Tuple[List[JobHit], List[JobHit]]:
    """Return (exact matches, near matches). Only APPROVED (published) jobs are ever considered.

    exact  = matches every part of the request (role/keywords AND city when a city was asked)
    near   = matches the role/keywords but is in another city (only when a city was asked)
    """
    from services.company import Company
    from services.job import Jobs

    rows = (
        Jobs.query.filter(Jobs.status == "approved")
        .order_by(Jobs.date_posted.desc()).limit(SCAN_LIMIT).all()
    )
    city_names = [n for c in query.cities for n in CITY_GROUPS[c][1]]
    exact: List[JobHit] = []
    near: List[JobHit] = []
    company_ids = {j.company_id for j in rows if j.company_id}
    names: Dict[int, str] = {}
    if company_ids:
        for cid, en, ar in Company.query.with_entities(
            Company.id, Company.company_english_name, Company.company_arabic_name
        ).filter(Company.id.in_(company_ids)).all():
            names[cid] = en or ar or ""

    for job in rows:
        blob = _job_blob(job)
        town = normalize(job.town)
        role_terms = list(query.role_phrases) + list(query.keywords)
        wants_role = bool(role_terms)
        role_ok = (not wants_role) or any(_has_phrase(blob, p) or p in blob for p in role_terms if p)
        wants_city = bool(city_names)
        city_ok = (not wants_city) or any(_has_phrase(town, n) or n in town for n in city_names)
        # "Remote" is a workplace style rather than a town: also look at the workplace field.
        if wants_city and not city_ok and "remote" in query.cities:
            city_ok = any(k in normalize(job.workplace) for k in CITY_GROUPS["remote"][1])
        hit = JobHit(job.id, job.title or "", names.get(job.company_id, ""), job.town or "", job.job_type or "",
                     job.salary_min, job.salary_max, city_ok and wants_city, role_ok and wants_role)
        if role_ok and city_ok:
            exact.append(hit)
        elif wants_role and role_ok and wants_city and not city_ok:
            near.append(hit)
    exact = exact[:limit]
    # Other-city matches are only worth showing when the requested city has few results.
    near = near[: min(3, limit - len(exact))] if len(exact) < 3 else []
    return exact, near


# ----------------------------------------------------------------- formatting for the prompt
def _clean(value, cap: int) -> str:
    from services.ai.privacy import redact_text
    text = redact_text(" ".join(str(value or "").split()))
    return text if len(text) <= cap else text[: cap - 1] + "…"


def _salary(hit: JobHit) -> str:
    if hit.salary_min and hit.salary_max:
        return f", salary {hit.salary_min}-{hit.salary_max} SAR"
    if hit.salary_min or hit.salary_max:
        return f", salary from {hit.salary_min or hit.salary_max} SAR"
    return ""


def _line(hit: JobHit) -> str:
    where = ", ".join(p for p in (_clean(hit.town, 40), _clean(hit.job_type, 40)) if p)
    company = f" at {_clean(hit.company, 60)}" if hit.company else ""
    return f"- [job {hit.id}] {_clean(hit.title, 80)}{company} ({where}{_salary(hit)}) - page /jobs/{hit.id}"


def describe_query(query: SearchQuery) -> str:
    parts: List[str] = []
    if query.roles:
        parts.append("role: " + ", ".join(query.roles))
    if query.keywords:
        parts.append("keywords: " + ", ".join(query.keywords))
    if query.cities:
        parts.append("city: " + ", ".join(CITY_GROUPS[c][0] for c in query.cities))
    return "; ".join(parts) or "general"


def _run(message: Optional[str]):
    """(query, exact, near) for a job-search message, or None when it is not a search."""
    if not looks_like_job_search(message):
        return None
    query = parse_query(message)
    if query.empty:
        return None
    exact, near = search_jobs(query)
    return query, exact, near


# ----------------------------------------------------------------- the server-written answer
NL = chr(10)

ROLE_LABELS = {
    "software": ("software engineering", "هندسة البرمجيات"),
    "data": ("data", "تحليل البيانات"),
    "marketing": ("marketing", "التسويق"),
    "hr": ("human resources", "الموارد البشرية"),
    "accounting": ("accounting and finance", "المحاسبة والمالية"),
    "sales": ("sales", "المبيعات"),
    "design": ("design", "التصميم"),
    "project": ("project and product management", "إدارة المشاريع والمنتجات"),
    "security": ("cybersecurity", "الأمن السيبراني"),
    "engineering": ("engineering", "الهندسة"),
    "support": ("customer support", "خدمة العملاء"),
    "healthcare": ("healthcare", "الرعاية الصحية"),
    "education": ("education", "التعليم"),
}
CITY_AR = {
    "riyadh": "الرياض", "jeddah": "جدة", "dammam": "الدمام", "khobar": "الخبر", "makkah": "مكة المكرمة",
    "madinah": "المدينة المنورة", "abha": "أبها", "tabuk": "تبوك", "jubail": "الجبيل", "taif": "الطائف",
    "buraydah": "بريدة", "neom": "نيوم", "remote": "عن بعد",
}

# Unicode bidirectional isolates. A job title in English inside an Arabic sentence (or the reverse), and a
# path such as /jobs/12, would otherwise have their punctuation reordered by the bidi algorithm
# ("- /jobs/1/"). Isolating each piece makes every one render in its own direction.
FSI, LRI, PDI = "\u2068", "\u2066", "\u2069"


def _iso(text: str) -> str:
    """Isolate a piece of text whose direction is not known in advance (first-strong)."""
    return f"{FSI}{text}{PDI}" if text else text


def _ltr(text: str) -> str:
    """Isolate a left-to-right token (a path such as /jobs/12)."""
    return f"{LRI}{text}{PDI}"


_LABELS = {
    "en": {"near": "Same role in other cities:", "salary": "salary {lo}-{hi} SAR",
           "salary_from": "salary from {v} SAR", "more": "Browse all jobs: " + _ltr("/jobs")},
    "ar": {"near": "نفس الوظيفة في مدن أخرى:", "salary": "الراتب {lo}-{hi} ريال",
           "salary_from": "الراتب من {v} ريال", "more": "تصفح كل الوظائف: " + _ltr("/jobs")},
}


def _what(query: SearchQuery, lang: str) -> str:
    """Human description of the searched role/keywords in the answer language."""
    parts = []
    for role in query.roles:
        en, ar = ROLE_LABELS.get(role, (role, role))
        parts.append(ar if lang == "ar" else en)
    parts += query.keywords
    return " / ".join(parts)


def _where(query: SearchQuery, lang: str) -> str:
    return " / ".join(CITY_AR[c] if lang == "ar" else CITY_GROUPS[c][0] for c in query.cities)


def _count_ar(n: int) -> str:
    if n == 1:
        return "وظيفة واحدة"
    if n == 2:
        return "وظيفتين"
    return f"{n} وظائف" if n <= 10 else f"{n} وظيفة"


# Employment types, in both languages (matched on normalised text; unknown values are shown as written).
_TYPES = [
    (("full time", "full-time", "دوام كامل"), ("Full-time", "دوام كامل")),
    (("part time", "part-time", "دوام جزئي"), ("Part-time", "دوام جزئي")),
    (("contract", "عقد محدد المدة", "عقد"), ("Contract", "عقد")),
    (("internship", "تدريب تعاوني", "تدريب"), ("Internship", "تدريب")),
    (("freelance", "عمل حر / مشروع", "عمل حر"), ("Freelance", "عمل حر")),
]


def _job_type(value: str, lang: str) -> str:
    norm = normalize(value)
    for keys, (en, ar) in _TYPES:
        if any(norm == normalize(k) or norm.startswith(normalize(k)) for k in keys):
            return ar if lang == "ar" else en
    return _clean(value, 40)


_AR_FIELDS = {"company": "الشركة", "city": "المدينة", "type": "نوع الدوام", "salary": "الراتب", "link": "الرابط"}


def _final_line(hit: JobHit, lang: str) -> str:
    """One job. English: a single compact line. Arabic: a title plus one labelled line per field, which
    keeps mixed Arabic/English values readable in a right-to-left bubble."""
    lab = _LABELS[lang]
    title = _iso(_clean(hit.title, 80))
    jtype = _job_type(hit.job_type, lang)
    if lang == "ar":
        lines = [f"- {title}"]
        if hit.company:
            lines.append(f"   {_AR_FIELDS['company']}: {_iso(_clean(hit.company, 60))}")
        if hit.town:
            lines.append(f"   {_AR_FIELDS['city']}: {_iso(_clean(hit.town, 40))}")
        if jtype:
            lines.append(f"   {_AR_FIELDS['type']}: {_iso(jtype)}")
        if hit.salary_min and hit.salary_max:
            lines.append(f"   {_AR_FIELDS['salary']}: {hit.salary_min}-{hit.salary_max} ريال")
        elif hit.salary_min or hit.salary_max:
            lines.append(f"   {_AR_FIELDS['salary']}: من {hit.salary_min or hit.salary_max} ريال")
        lines.append(f"   {_AR_FIELDS['link']}: {_ltr(f'/jobs/{hit.id}')}")
        return NL.join(lines)
    bits = [_iso(_clean(hit.town, 40)), _iso(jtype)]
    if hit.salary_min and hit.salary_max:
        bits.append(lab["salary"].format(lo=hit.salary_min, hi=hit.salary_max))
    elif hit.salary_min or hit.salary_max:
        bits.append(lab["salary_from"].format(v=hit.salary_min or hit.salary_max))
    company = f" - {_iso(_clean(hit.company, 60))}" if hit.company else ""
    where = ", ".join(b for b in bits if b)
    return f"- {title}{company} ({where}) - {_ltr(f'/jobs/{hit.id}')}"


def answer_search(message: Optional[str], lang: str) -> Optional[str]:
    """Complete answer to a job-search request, written by the server in `lang` ("ar" | "en").

    Returns None when `message` is not a search the query parser understands (the model handles it).
    The text and the list come only from the user's request and FAEDA's published jobs, so it cannot
    invent a job, a salary, a company or a web address, and it cannot contradict itself.
    """
    found = _run(message)
    if found is None:
        return None
    query, exact, near = found
    lang = "ar" if lang == "ar" else "en"
    lab = _LABELS[lang]
    what, where = _what(query, lang), _where(query, lang)
    blocks: List[str] = []

    if lang == "ar":
        subject = (f"وظائف {what}" if what else "وظائف") + (f" في {where}" if where else "")
        if exact:
            blocks.append(f"وجدت {_count_ar(len(exact))} مفتوحة مطابقة لبحثك ({subject}) على فائدة:")
        elif near:
            blocks.append(f"لا توجد حالياً وظائف مفتوحة مطابقة في {where}، لكن الوظيفة نفسها متاحة في مدن أخرى:")
        else:
            blocks.append(
                f"لم أجد حالياً أي وظيفة مفتوحة مطابقة لبحثك ({subject}) على فائدة. يمكنك تصفح كل الوظائف "
                "في صفحة الوظائف (/jobs) أو تجربة بحث أوسع، مثلاً بدون تحديد المدينة."
            )
    else:
        subject = (f"{what} jobs" if what else "jobs") + (f" in {where}" if where else "")
        if exact:
            noun = "job" if len(exact) == 1 else "jobs"
            blocks.append(f"I found {len(exact)} open {noun} matching your search ({subject}) on FAEDA:")
        elif near:
            blocks.append(f"There are no open jobs in {where} right now, but the same role is open in other cities:")
        else:
            blocks.append(
                f"I could not find any open FAEDA jobs matching your search ({subject}) right now. You can browse "
                "all listings on the Jobs page (/jobs) or try a broader search, for example without the city."
            )

    if exact:
        blocks.append((NL + NL if lang == "ar" else NL).join(_final_line(h, lang) for h in exact))
    if near:
        if exact:
            blocks.append(lab["near"])
        blocks.append((NL + NL if lang == "ar" else NL).join(_final_line(h, lang) for h in near))
    if exact or near:
        blocks.append(lab["more"])
    return (NL + NL).join(blocks)
