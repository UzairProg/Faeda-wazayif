"""
Explainable resume analysis (deterministic rules, no language model, nothing stored).

The resume text is analysed in memory and only DERIVED facts are returned (section names found, skills found,
estimated years, counts, scores, advice). The text itself is never returned or kept, and contact details are reduced
to yes/no flags. Every score is the sum of visible checks, each with its maximum, the points it earned and the evidence,
so the candidate can see exactly why the assessment is what it is. Suggestions are advice to review: nothing here
changes the candidate's stored CV or profile, and suggestions never ask the candidate to claim skills they do not have.

Categories (weights): structure 20, clarity and impact 20, skills 20, experience 20, education 10, target-job fit 10
(the last one only when a target job is given; otherwise the other weights are rescaled to 100).
"""
import re
from dataclasses import dataclass, field
from datetime import datetime
from typing import Dict, List, Optional, Set, Tuple

from services.ai.candidate_recommendations import EDU_NAMES, RELATED_FAMILIES, edu_level, skill_key
from services.ai.job_recommendations import INF, canon_skill, parse_skill_list, parse_years, role_areas_in, skills_in_text
from services.ai.job_search import normalize

WEIGHTS = {"structure": 20, "clarity": 20, "skills": 20, "experience": 20, "education": 10, "target": 10}
CATEGORY_LABELS = {
    "structure": ("Structure and contact details", "البنية وبيانات التواصل"),
    "clarity": ("Clarity and impact", "الوضوح والتأثير"),
    "skills": ("Skills", "المهارات"),
    "experience": ("Experience", "الخبرة"),
    "education": ("Education", "التعليم"),
    "target": ("Fit with the target job", "الملاءمة للوظيفة المستهدفة"),
}
LABELS = [(85, ("Excellent", "ممتازة")), (70, ("Good", "جيدة")), (50, ("Fair", "مقبولة")), (0, ("Needs work", "تحتاج إلى تحسين"))]

_AR_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")


def _lite(text: str) -> str:
    """Lower-case, Western digits, folded Arabic letters; keeps punctuation (dates need their dashes)."""
    t = text.translate(_AR_DIGITS).lower()
    return (t.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا").replace("ى", "ي").replace("ة", "ه"))


def _n(*phrases: str) -> Tuple[str, ...]:
    return tuple(normalize(p) for p in phrases)


SECTION_HEADINGS: Dict[str, Tuple[str, ...]] = {
    "summary": _n("summary", "professional summary", "career summary", "profile", "professional profile", "about me", "about",
                  "objective", "career objective", "نبذة", "نبذه عني", "نبذة مختصرة", "ملخص", "الملخص المهني", "الهدف الوظيفي", "الملف الشخصي"),
    "experience": _n("experience", "work experience", "professional experience", "employment", "employment history", "work history",
                     "career history", "الخبرات", "الخبرة", "الخبرة العملية", "الخبرات العملية", "الخبرة المهنية", "الخبرات المهنية"),
    "education": _n("education", "academic background", "academic qualifications", "qualifications", "education and training",
                    "التعليم", "المؤهلات العلمية", "المؤهل العلمي", "المؤهلات", "التعليم والمؤهلات", "الخلفية الاكاديمية"),
    "skills": _n("skills", "technical skills", "key skills", "core skills", "core competencies", "skills summary", "المهارات",
                 "مهارات", "المهارات التقنية", "المهارات الفنية"),
    "projects": _n("projects", "personal projects", "key projects", "selected projects", "المشاريع", "مشاريع"),
    "certifications": _n("certifications", "certificates", "courses", "training", "licenses", "الشهادات", "الدورات", "الشهادات والدورات",
                         "الدورات التدريبية"),
    "languages": _n("languages", "اللغات"),
}

ACTION_VERBS = set(_n(
    "built", "developed", "designed", "implemented", "created", "led", "managed", "improved", "reduced", "increased", "launched",
    "delivered", "optimized", "optimised", "automated", "analyzed", "analysed", "maintained", "migrated", "integrated", "tested",
    "deployed", "architected", "mentored", "coordinated", "established", "streamlined", "drove", "owned", "wrote", "refactored",
    "collaborated", "contributed", "configured", "resolved", "supported", "trained", "negotiated", "generated", "achieved",
    "engineered", "debugged", "monitored", "secured", "scaled", "planned", "executed", "reviewed", "presented", "researched",
    "طورت", "صممت", "نفذت", "انشات", "بنيت", "قدت", "ادرت", "حسنت", "خفضت", "رفعت", "اطلقت", "حللت", "اتمتت", "دعمت", "ساهمت",
    "اشرفت", "نسقت", "درت", "درّبت", "دربت", "طبقت", "كتبت", "اختبرت", "ربطت", "عملت",
))
WEAK_PHRASES = _n("responsible for", "duties included", "worked on", "helped with", "assisted in", "in charge of", "tasked with",
                  "مسؤول عن", "مسوول عن", "مهامي", "ساعدت في", "كنت مسؤولا")
FIRST_PERSON = re.compile(r"(?<![\w])(i|my|me|myself)(?![\w])", re.I)
BULLET = re.compile(r"^\s*(?:[•●▪◦·▸►✓✔■□\-–—*]|\d{1,2}[.)])\s+")
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
PHONE = re.compile(r"(?<!\d)(?:\+?966|00966|0)?[\s\-.]?\(?5\d\)?[\s\-.]?\d{3}[\s\-.]?\d{4}(?!\d)|(?<!\d)\+?\d[\d\s\-().]{8,16}\d(?!\d)")
LINKS = re.compile(r"(linkedin\.com|github\.com|gitlab\.com|behance\.net|portfolio|personal website)", re.I)
MONTH = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?"
RANGE = re.compile(
    rf"(?:(?:{MONTH}|\d{{1,2}})[\s/.\-,]*)?((?:19|20)\d{{2}})\s*(?:-|–|—|to|until|till|الي|حتي)\s*"
    rf"(?:(?:{MONTH}|\d{{1,2}})[\s/.\-,]*)?((?:19|20)\d{{2}}|present|current|now|ongoing|date|الان|الحاضر|حاليا|اليوم)", re.I)
YEARS_STATED = re.compile(r"(\d{1,2})\s*\+?\s*(?:years?|yrs?|سنوات|سنه|سنين)")
ROLE_WORDS = _n("developer", "engineer", "analyst", "manager", "designer", "consultant", "specialist", "intern", "architect",
                "administrator", "lead", "officer", "accountant", "coordinator", "technician", "scientist", "programmer", "tester",
                "مطور", "مهندس", "محلل", "مدير", "مصمم", "مستشار", "اخصائي", "متدرب", "محاسب", "منسق", "فني", "مبرمج")
INSTITUTION = _n("university", "college", "institute", "school of", "academy", "جامعه", "كليه", "معهد", "اكاديميه")
SKILL_PRODUCTS = {"postgresql": ("postgresql", "postgres"), "mysql": ("mysql",)}


_DEGREES = [
    (5, ("phd", "doctorate", "doctor of", "دكتوراه")),
    (4, ("master", "msc", "ms", "ma", "meng", "mba", "ماجستير")),
    (3, ("bachelor", "bsc", "bs", "ba", "beng", "undergraduate", "بكالوريوس", "ليسانس")),
    (2, ("diploma", "associate degree", "دبلوم")),
    (1, ("high school", "secondary school", "ثانوي")),
]


def degree_level(text: str) -> int:
    """Highest degree named in the text, tolerant of dotted abbreviations (B.Sc., M.S., Ph.D.)."""
    t = " " + normalize(re.sub(r"(?<=\w)\.(?=\w)", "", text or "").replace(".", " ")) + " "
    best = 0
    for level, words in _DEGREES:
        if any(f" {normalize(w)} " in t or (len(w) > 3 and normalize(w) in t) for w in words):
            best = max(best, level)
    return best


def _m(lang: str, en: str, ar: str) -> str:
    return ar if lang == "ar" else en


# ----------------------------------------------------------------- the target job
@dataclass
class Target:
    title: str = ""
    description: str = ""
    required_skills: List[str] = field(default_factory=list)   # match keys, in the employer's order
    labels: Dict[str, str] = field(default_factory=dict)
    years: Optional[Tuple[float, float]] = None
    source: str = "typed"                                       # typed | vacancy

    @property
    def present(self) -> bool:
        return bool(self.title or self.description or self.required_skills)


def build_target(title: str = "", description: str = "", job=None) -> Optional[Target]:
    title = " ".join(str(title or "").split())[:120]
    description = " ".join(str(description or "").split())[:4000]
    t = Target(title=title, description=description)
    if job is not None:                                        # a real published vacancy: its own stated requirements
        t.source = "vacancy"
        t.title = t.title or str(job.title or "")[:120]
        named = parse_skill_list(job.required_skills)
        t.years = parse_years(job.skills_years)
        source = named or skills_in_text(f"{job.title or ''} {str(job.job_description or '')[:2500]}")
        raw = [(skill_key(s), s if named else skill_key(s)) for s in source]
    else:
        text = f"{title} {description}"
        found = skills_in_text(text)
        n = normalize(text)
        for key, words in SKILL_PRODUCTS.items():
            if any(w in n.split() for w in words):
                found = [s for s in found if s != "SQL"] + [{"postgresql": "PostgreSQL", "mysql": "MySQL"}[key]]
        raw = [(skill_key(s), s) for s in found]
        m = YEARS_STATED.search(_lite(description))
        if m:
            t.years = (float(m.group(1)), INF) if re.search(r"\+|at least|minimum|اكثر|على الاقل", _lite(description)) else (float(m.group(1)), float(m.group(1)))
    for key, label in raw:
        if key and key not in t.labels:
            t.required_skills.append(key)
            t.labels[key] = " ".join(str(label).split())[:40]
    t.required_skills = t.required_skills[:15]
    return t if t.present else None


# ----------------------------------------------------------------- parsing the text
@dataclass
class Parsed:
    lines: List[str]
    sections: Dict[str, List[str]]
    header: List[str]
    words: int
    bullets: List[str]
    statements: List[str]
    ranges: List[Tuple[int, int, bool]]      # (start year, end year, still current)
    skills_all: Set[str]
    skills_listed: List[str]
    lang: str


def _heading(line: str) -> Optional[str]:
    norm = normalize(line.strip(" :-–—•*#_|\t"))
    if not norm or len(norm.split()) > 5:
        return None
    for key, phrases in SECTION_HEADINGS.items():
        if norm in phrases or norm[::-1] in phrases:        # PDFs of Arabic CVs often extract right-to-left text reversed
            return key
    return None


def _skill_keys(text: str) -> Set[str]:
    out = {skill_key(s) for s in skills_in_text(text)}
    n = normalize(text)
    for key, words in SKILL_PRODUCTS.items():
        if any(w in n.split() for w in words):
            out.add({"postgresql": "PostgreSQL", "mysql": "MySQL"}[key])
    return out


def parse(text: str) -> Parsed:
    lines = [l.strip() for l in text.split("\n")]
    sections: Dict[str, List[str]] = {}
    header: List[str] = []
    current: Optional[str] = None
    for line in lines:
        if not line:
            continue
        h = _heading(line)
        if h:
            current = h
            sections.setdefault(h, [])
            continue
        (sections[current] if current else header).append(line)
    exp_lines = sections.get("experience", []) + sections.get("projects", [])
    bullets = [BULLET.sub("", l) for l in (sections.get("experience", []) or lines) if BULLET.match(l)]
    if len(bullets) < 3:
        bullets = [BULLET.sub("", l) for l in lines if BULLET.match(l)]
    statements = bullets or [l for l in exp_lines if len(l.split()) >= 6]
    lite = _lite("\n".join(sections.get("experience", []) or lines))
    ranges: List[Tuple[int, int, bool]] = []
    now = datetime.utcnow().year
    for m in RANGE.finditer(lite):
        start, end_raw = int(m.group(1)), m.group(2)
        current_job = not end_raw.isdigit()
        end = now if current_job else int(end_raw)
        if 1970 <= start <= now and start <= end <= now + 1 and (start, end, current_job) not in ranges:
            ranges.append((start, min(end, now), current_job))
    listed: List[str] = []
    for l in sections.get("skills", []):
        for tok in re.split(r"[,;|•·،/\n]|\s-\s", BULLET.sub("", l)):
            tok = tok.strip(" :.")
            if tok and len(tok.split()) <= 4 and len(tok) <= 40 and not tok.endswith(":") or (tok and ":" in tok):
                listed.append(tok.split(":")[-1].strip() if ":" in tok else tok)
    ar = len(re.findall(r"[؀-ۿ]", text))
    la = len(re.findall(r"[A-Za-z]", text))
    return Parsed(lines, sections, header, len(text.split()), bullets, statements, ranges, _skill_keys(text),
                  [x for x in listed if x], "ar" if ar > la else "en")


def merged_years(ranges: List[Tuple[int, int, bool]]) -> Tuple[float, List[Tuple[int, int]]]:
    spans = sorted((s, max(e, s)) for s, e, _c in ranges)
    merged: List[List[int]] = []
    for s, e in spans:
        if merged and s <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], e)
        else:
            merged.append([s, e])
    total = sum(max(e - s, 0.5) for s, e in merged)
    gaps = [(merged[i][1], merged[i + 1][0]) for i in range(len(merged) - 1) if merged[i + 1][0] - merged[i][1] > 1]
    return round(total * 2) / 2, gaps


# ----------------------------------------------------------------- checks
@dataclass
class Check:
    category: str
    id: str
    label: str
    max: int
    frac: float
    evidence: str
    good: str = ""                       # shown as a strength when fully met
    fix: str = ""                        # advice when not fully met
    example: str = ""
    missing: bool = False                # also listed under "missing or unclear information"

    @property
    def earned(self) -> float:
        return self.max * max(0.0, min(1.0, self.frac))

    @property
    def status(self) -> str:
        return "pass" if self.frac >= 0.99 else ("partial" if self.frac > 0.01 else "fail")


def _checks(p: Parsed, pages: int, lang: str, target: Optional[Target], text: str) -> List[Check]:
    m = lambda en, ar: _m(lang, en, ar)       # noqa: E731
    C: List[Check] = []
    S = p.sections
    header_text = "\n".join(p.header[:8])
    contact_scope = "\n".join(p.lines[:12])
    has_email = bool(EMAIL.search(contact_scope) or EMAIL.search(text))
    has_phone = bool(PHONE.search(contact_scope) or PHONE.search(text[:600]))
    has_link = bool(LINKS.search(text))
    first = p.lines[0] if p.lines else ""
    has_name = 0 < len(first.split()) <= 5 and not re.search(r"\d|@", first) and not _heading(first)

    # ---- structure
    C.append(Check("structure", "email", m("Email address", "البريد الإلكتروني"), 8, 1.0 if has_email else 0,
                   m("An email address was found", "تم العثور على بريد إلكتروني") if has_email else m("No email address found", "لم يتم العثور على بريد إلكتروني"),
                   m("Your email address is easy to find", "بريدك الإلكتروني واضح"),
                   m("Add a professional email address at the top of the resume.", "أضف بريداً إلكترونياً مهنياً في أعلى السيرة."), missing=True))
    C.append(Check("structure", "phone", m("Phone number", "رقم الهاتف"), 8, 1.0 if has_phone else 0,
                   m("A phone number was found", "تم العثور على رقم هاتف") if has_phone else m("No phone number found", "لم يتم العثور على رقم هاتف"),
                   m("Your phone number is included", "رقم هاتفك موجود"),
                   m("Add a phone number so employers can reach you.", "أضف رقم هاتف ليتمكن أصحاب العمل من التواصل معك."), missing=True))
    C.append(Check("structure", "name", m("Name at the top", "الاسم في الأعلى"), 4, 1.0 if has_name else 0,
                   m("A name-like first line was found", "يوجد اسم في السطر الأول") if has_name else m("The first line does not look like a name", "السطر الأول لا يبدو اسماً"),
                   "", m("Start the resume with your full name on its own line.", "ابدأ السيرة باسمك الكامل في سطر مستقل.")))
    C.append(Check("structure", "links", m("Professional link (LinkedIn, GitHub, portfolio)", "رابط مهني (LinkedIn أو GitHub أو معرض أعمال)"), 4, 1.0 if has_link else 0,
                   m("A professional link was found", "تم العثور على رابط مهني") if has_link else m("No professional link found", "لا يوجد رابط مهني"),
                   m("You link to your professional profile", "تضع رابطاً لملفك المهني"),
                   m("If you have a LinkedIn, GitHub or portfolio page, add its link.", "إن كان لديك LinkedIn أو GitHub أو معرض أعمال فأضف رابطه.")))
    for key, mx, en, ar, fix_en, fix_ar in (
        ("experience", 18, "Work experience section", "قسم الخبرة العملية", "Add a clearly titled “Experience” section listing your roles, employers and dates.", "أضف قسماً بعنوان «الخبرة العملية» يذكر وظائفك وجهات العمل والتواريخ."),
        ("education", 14, "Education section", "قسم التعليم", "Add an “Education” section with your degree, institution and graduation year.", "أضف قسم «التعليم» يتضمن الدرجة والجامعة وسنة التخرج."),
        ("skills", 14, "Skills section", "قسم المهارات", "Add a “Skills” section that lists your main skills in one place.", "أضف قسم «المهارات» يجمع مهاراتك الرئيسية في مكان واحد."),
        ("summary", 10, "Professional summary", "الملخص المهني", "Add a 2–3 line summary at the top: who you are, your main strengths and the role you want.", "أضف ملخصاً من سطرين أو ثلاثة: من أنت وأبرز نقاط قوتك والوظيفة التي تستهدفها."),
    ):
        ok = bool(S.get(key))
        C.append(Check("structure", f"sec_{key}", m(en, ar), mx, 1.0 if ok else 0,
                       m("Found", "موجود") if ok else m("Not found", "غير موجود"), m(f"Has a {en.lower()}", f"يتضمن {ar}"), m(fix_en, fix_ar), missing=not ok))
    extra = bool(S.get("projects") or S.get("certifications"))
    C.append(Check("structure", "extras", m("Projects or certifications", "مشاريع أو شهادات"), 4, 1.0 if extra else 0,
                   m("Found", "موجود") if extra else m("Not found", "غير موجود"), m("Shows projects or certifications", "يعرض مشاريع أو شهادات"),
                   m("Add a short Projects or Certifications section to show practical work.", "أضف قسماً قصيراً للمشاريع أو الشهادات لإبراز عملك الفعلي.")))
    w = p.words
    lf = 1.0 if 250 <= w <= 900 else (0.5 if 150 <= w < 250 or 900 < w <= 1200 else 0.0)
    C.append(Check("structure", "length", m("Length", "الطول"), 10, lf,
                   m(f"About {w} words on {pages} page(s)", f"حوالي {w} كلمة في {pages} صفحة"),
                   m("The length is in the recommended range", "الطول ضمن النطاق الموصى به"),
                   m("Aim for 1–2 pages (roughly 250–900 words): short enough to scan, long enough to show results.", "اجعل السيرة من صفحة إلى صفحتين (250–900 كلمة تقريباً)."),
                   ))

    # ---- clarity and impact
    bl = p.statements
    nb = len(bl)
    verb_share = (sum(1 for b in bl if normalize(b).split()[:1] and normalize(b).split()[0] in ACTION_VERBS) / nb) if nb else 0
    quant = sum(1 for b in bl if re.search(r"\d|%|\$|\bsar\b|ريال|مليون|\bk\b", _lite(b)))
    weak = sum(normalize(l).count(wp) for l in p.lines for wp in WEAK_PHRASES)          # occurrences anywhere in the text
    avg_len = (sum(len(b.split()) for b in bl) / nb) if nb else 0
    long_para = sum(1 for l in p.lines if len(l.split()) > 60)
    first_person = sum(1 for l in p.lines if FIRST_PERSON.search(l) and p.lang == "en")
    C.append(Check("clarity", "bullets", m("Achievements written as short points", "إنجازات مكتوبة كنقاط قصيرة"), 10, min(1.0, nb / 5),
                   m(f"{nb} achievement line(s) found", f"عدد أسطر الإنجازات: {nb}"), m("Your experience is written as scannable points", "خبرتك مكتوبة بنقاط يسهل مسحها"),
                   m("Write each role as 3–5 short bullet points instead of long paragraphs.", "اكتب كل وظيفة في 3–5 نقاط قصيرة بدل الفقرات الطويلة.")))
    C.append(Check("clarity", "verbs", m("Starts points with strong action verbs", "بدء النقاط بأفعال قوية"), 20, min(1.0, verb_share / 0.6) if nb else 0,
                   m(f"{round(verb_share * 100)}% of points start with an action verb", f"{round(verb_share * 100)}% من النقاط تبدأ بفعل عمل"),
                   m("Most of your points start with action verbs", "معظم نقاطك تبدأ بأفعال عمل"),
                   m("Start each point with a verb such as Built, Designed, Improved or Led.", "ابدأ كل نقطة بفعل مثل: طورت، صممت، حسنت، قدت."),
                   m("Built a REST API used by 3 internal teams", "طورت واجهة برمجية استخدمتها 3 فرق داخلية")))
    C.append(Check("clarity", "numbers", m("Quantified results (numbers, %, amounts)", "نتائج مدعومة بأرقام"), 25, min(1.0, quant / 3),
                   m(f"{quant} point(s) include numbers", f"{quant} نقطة تتضمن أرقاماً"), m("You back your work with numbers", "تدعم عملك بالأرقام"),
                   m("Add numbers to at least 3 points: size, speed, savings, users or percentages.", "أضف أرقاماً إلى 3 نقاط على الأقل: الحجم أو السرعة أو التوفير أو عدد المستخدمين أو النسب."),
                   m("Reduced page load time by 35% for 20,000 daily users", "خفضت زمن تحميل الصفحة 35% لـ 20,000 مستخدم يومياً")))
    C.append(Check("clarity", "weak", m("Avoids vague phrases", "تجنب العبارات العامة"), 10, 1.0 if weak <= 1 else (0.5 if weak <= 3 else 0),
                   m(f"{weak} vague phrase(s) such as “responsible for”", f"{weak} عبارة عامة مثل «مسؤول عن»"), m("You avoid vague phrases", "تتجنب العبارات العامة"),
                   m("Replace “responsible for…” or “worked on…” with what you actually did and achieved.", "استبدل «مسؤول عن…» أو «عملت على…» بما أنجزته فعلاً.")))
    C.append(Check("clarity", "length_points", m("Point length", "طول النقاط"), 10, (1.0 if 8 <= avg_len <= 30 else 0.5) if nb else 0,
                   m(f"Average {round(avg_len)} words per point", f"متوسط {round(avg_len)} كلمة للنقطة"), m("Your points are a readable length", "طول نقاطك مناسب"),
                   m("Keep each point to one or two lines (about 10–25 words).", "اجعل كل نقطة سطراً أو سطرين (10–25 كلمة تقريباً).")))
    C.append(Check("clarity", "paragraphs", m("No long text blocks", "لا توجد كتل نصية طويلة"), 10, 1.0 if long_para == 0 else 0,
                   m(f"{long_para} very long block(s)", f"{long_para} كتلة نصية طويلة جداً"), m("No long, hard-to-read paragraphs", "لا توجد فقرات طويلة"),
                   m("Break long paragraphs into short bullet points.", "قسّم الفقرات الطويلة إلى نقاط قصيرة.")))
    C.append(Check("clarity", "pronouns", m("Professional tone (no “I / my”)", "نبرة مهنية (بدون «أنا/لي»)"), 5, 1.0 if first_person == 0 else 0,
                   m(f"{first_person} line(s) use “I” or “my”", f"{first_person} سطر يستخدم ضمير المتكلم"), m("Professional, impersonal tone", "نبرة مهنية"),
                   m("Drop “I” and “my”: write “Built…” instead of “I built…”.", "احذف ضمائر المتكلم: اكتب «طورت…» بدل «أنا طورت…».")))

    # ---- skills
    found = sorted(p.skills_all)
    in_section = _skill_keys("\n".join(S.get("skills", [])))
    in_exp = _skill_keys("\n".join(S.get("experience", []) + S.get("projects", [])))
    listed_n = len(p.skills_listed)
    C.append(Check("skills", "has_section", m("Dedicated skills section", "قسم مخصص للمهارات"), 20, 1.0 if S.get("skills") else 0,
                   m("A skills section exists", "يوجد قسم للمهارات") if S.get("skills") else m("No skills section", "لا يوجد قسم للمهارات"), m("Skills are easy to find in one place", "مهاراتك في مكان واحد وواضحة"),
                   m("Group your skills in a “Skills” section (languages, frameworks, tools).", "اجمع مهاراتك في قسم «المهارات» (اللغات، الأطر، الأدوات)."), missing=not S.get("skills")))
    C.append(Check("skills", "count", m("Number of recognised skills", "عدد المهارات المعروفة"), 30, min(1.0, max(len(found), min(listed_n, 8)) / 8),
                   m(f"{len(found)} recognised skill(s); {listed_n} listed", f"{len(found)} مهارة معروفة؛ {listed_n} مدرجة"), m("A solid range of skills", "مجموعة جيدة من المهارات"),
                   m("List at least 8 relevant skills you genuinely have.", "اذكر 8 مهارات ذات صلة على الأقل تمتلكها فعلاً.")))
    ev = (len(in_section & in_exp) / len(in_section)) if in_section else 0
    C.append(Check("skills", "evidence", m("Skills shown in real work", "المهارات ظاهرة في العمل الفعلي"), 25, min(1.0, ev / 0.5) if in_section else 0,
                   m(f"{len(in_section & in_exp)} of {len(in_section)} listed skills also appear in your experience/projects", f"{len(in_section & in_exp)} من {len(in_section)} مهارة مدرجة تظهر في خبرتك/مشاريعك"),
                   m("Your listed skills are backed by your experience", "مهاراتك المدرجة مدعومة بخبرتك"),
                   m("Mention your key skills inside your experience or projects, showing how you used them.", "اذكر مهاراتك الرئيسية داخل الخبرة أو المشاريع مع كيفية استخدامها.")))
    unlisted = sorted(in_exp - in_section)
    C.append(Check("skills", "unlisted", m("Skills used but not listed", "مهارات مستخدمة وغير مدرجة"), 25, 1.0 if not unlisted or not S.get("skills") else max(0.0, 1 - len(unlisted) / 4),
                   m("None missing from the skills section", "لا ينقص قسم المهارات شيء") if not unlisted else m("Used in your experience but missing from the skills section: " + ", ".join(unlisted[:6]),
                                                                                                                  "تظهر في خبرتك وليست في قسم المهارات: " + "، ".join(unlisted[:6])),
                   m("Your skills section matches your experience", "قسم مهاراتك يطابق خبرتك"),
                   m("Add the skills you use at work to the skills section.", "أضف المهارات التي تستخدمها في عملك إلى قسم المهارات.")))

    # ---- experience
    years, gaps = merged_years(p.ranges)
    roles = len(p.ranges)
    now = datetime.utcnow().year
    recent = any(c or e >= now - 1 for _s, e, c in p.ranges)
    role_lines = [l for l in (S.get("experience", []) or [])[:200] if any(f" {rw} " in f" {normalize(l)} " for rw in ROLE_WORDS) and len(l.split()) <= 12]
    projects = bool(S.get("projects"))
    entry = roles == 0 and projects
    C.append(Check("experience", "dated_roles", m("Dated roles", "وظائف بتواريخ"), 25, min(1.0, roles / 1) if roles else (0.6 if entry else 0),
                   m(f"{roles} dated role(s) found; about {years:g} year(s) in total", f"{roles} وظيفة بتواريخ؛ نحو {years:g} سنة إجمالاً") if roles else m("No dated roles found", "لا توجد وظائف بتواريخ"),
                   m("Your roles have clear dates", "وظائفك بتواريخ واضحة"),
                   m("List each role with its start and end dates (for example 2022 – Present).", "اذكر كل وظيفة مع تاريخ البداية والنهاية (مثال: 2022 – الآن)."),
                   missing=roles == 0))
    per_role = (nb / roles) if roles else 0
    C.append(Check("experience", "detail", m("Detail per role", "تفاصيل كل وظيفة"), 20, min(1.0, per_role / 3) if roles else 0,
                   m(f"About {per_role:.1f} point(s) per role", f"نحو {per_role:.1f} نقطة لكل وظيفة"), m("Each role is described in enough detail", "كل وظيفة موصوفة بتفصيل كافٍ"),
                   m("Describe each role with at least 3 points about what you did and achieved.", "صف كل وظيفة بـ 3 نقاط على الأقل عمّا فعلته وحققته.")))
    C.append(Check("experience", "titles", m("Clear job titles", "مسميات وظيفية واضحة"), 15, min(1.0, len(role_lines) / max(roles, 1)) if roles else 0,
                   m(f"{len(role_lines)} title line(s) recognised", f"تم التعرف على {len(role_lines)} مسمى"), m("Your job titles are clear", "مسمياتك الوظيفية واضحة"),
                   m("Write the exact job title for each role, with the employer name.", "اكتب المسمى الوظيفي الدقيق لكل وظيفة مع اسم جهة العمل.")))
    C.append(Check("experience", "gaps", m("Continuous timeline", "تسلسل زمني متصل"), 15, 1.0 if not gaps else 0.4,
                   m("No unexplained gaps", "لا توجد فجوات غير مفسرة") if not gaps else m("Gaps of over a year: " + ", ".join(f"{a}–{b}" for a, b in gaps[:3]), "فجوات تتجاوز سنة: " + "، ".join(f"{a}–{b}" for a, b in gaps[:3])),
                   m("Your timeline is continuous", "تسلسلك الزمني متصل"),
                   m("Briefly explain gaps of over a year (study, freelance, training, family).", "اشرح باختصار أي فجوة تزيد عن سنة (دراسة، عمل حر، تدريب، ظروف عائلية)."), missing=bool(gaps)))
    C.append(Check("experience", "recent", m("Recent experience", "خبرة حديثة"), 15, 1.0 if recent else (0.5 if roles else 0),
                   m("Experience within the last two years", "خبرة خلال آخر سنتين") if recent else m("No role ending in the last two years", "لا توجد وظيفة منتهية خلال آخر سنتين"),
                   m("You show recent experience", "تُظهر خبرة حديثة"),
                   m("Make sure your most recent role or activity is included and dated.", "تأكد من إدراج آخر وظيفة أو نشاط مع التاريخ.")))

    # ---- education
    edu_text = "\n".join(S.get("education", []))
    level = degree_level(edu_text or text)
    has_inst = any(i in normalize(edu_text) for i in INSTITUTION) if edu_text else False
    has_year = bool(re.search(r"(?:19|20)\d{2}", _lite(edu_text)))
    C.append(Check("education", "degree", m("Degree or qualification", "الدرجة أو المؤهل"), 40, 1.0 if level else 0,
                   m(f"Detected: {EDU_NAMES[level][0]}", f"المؤهل: {EDU_NAMES[level][1]}") if level else m("No degree found", "لم يتم العثور على مؤهل"),
                   m("Your qualification is clear", "مؤهلك واضح"), m("State your degree (for example “B.Sc. in Computer Science”).", "اذكر مؤهلك (مثال: «بكالوريوس علوم الحاسب»)."), missing=not level))
    C.append(Check("education", "institution", m("Institution", "الجامعة أو المعهد"), 30, 1.0 if has_inst else 0,
                   m("An institution was found", "تم العثور على جهة تعليمية") if has_inst else m("No institution found", "لا توجد جهة تعليمية"),
                   m("Your institution is named", "جهة دراستك مذكورة"), m("Name the university or institute where you studied.", "اذكر الجامعة أو المعهد الذي درست فيه."), missing=not has_inst))
    C.append(Check("education", "grad_year", m("Graduation year", "سنة التخرج"), 30, 1.0 if has_year else 0,
                   m("A year was found", "تم العثور على سنة") if has_year else m("No graduation year found", "لا توجد سنة تخرج"),
                   m("The graduation year is included", "سنة التخرج مذكورة"), m("Add your graduation year (or expected year).", "أضف سنة التخرج (أو المتوقعة)."), missing=not has_year))

    # ---- fit with the target job
    if target:
        keys = target.required_skills
        have = p.skills_all
        matched, related, missing_skills = [], [], []
        for k in keys:
            if k in have or (k == "SQL" and ({"PostgreSQL", "MySQL"} & have)):
                matched.append(target.labels[k])
            elif any(k in fam and (fam & have) for fam in RELATED_FAMILIES):
                related.append(target.labels[k])
            elif normalize(target.labels[k]) in normalize(text).split() or normalize(target.labels[k]) in normalize(text):
                matched.append(target.labels[k])
            else:
                missing_skills.append(target.labels[k])
        if keys:
            frac = (len(matched) + 0.5 * len(related)) / len(keys)
            C.append(Check("target", "skills_fit", m("Required skills of the target job", "المهارات المطلوبة في الوظيفة المستهدفة"), 60, frac,
                           m(f"Mentions {len(matched)} of {len(keys)} required skills" + (f"; related: {', '.join(related)}" if related else ""),
                             f"يذكر {len(matched)} من {len(keys)} مهارات مطلوبة" + (f"؛ قريبة: {'، '.join(related)}" if related else "")),
                           m("Your resume covers the target job's required skills", "سيرتك تغطي المهارات المطلوبة للوظيفة"),
                           m("If you have them, add the missing skills to your skills section and show where you used them: " + ", ".join(missing_skills[:6]) + ". Only add skills you genuinely have.",
                             "إن كنت تمتلكها فأضف المهارات الناقصة إلى قسم المهارات واذكر أين استخدمتها: " + "، ".join(missing_skills[:6]) + ". أضف فقط ما تمتلكه فعلاً."),
                           missing=bool(missing_skills)))
        if target.title:
            from services.ai.smart_search import interpret, title_matches
            terms = interpret(target.title).role_terms
            hay = normalize("\n".join(p.lines[:6] + S.get("experience", [])[:40] + S.get("summary", [])))
            hit = any(title_matches(hay, t) for t in terms)
            words = [w for w in normalize(target.title).split() if len(w) > 2 and w not in ("senior", "junior", "and", "the", "for")]
            share = (sum(1 for w in words if w in hay.split()) / len(words)) if words else 0
            area = bool(role_areas_in(target.title) & role_areas_in(hay[:1500])) if role_areas_in(target.title) else False
            tf = 1.0 if hit else max(share, 0.6 if area else 0)
            C.append(Check("target", "title_fit", m("Alignment with the target job title", "التوافق مع المسمى الوظيفي المستهدف"), 25, tf,
                           m("Your resume mentions roles matching the target title", "تذكر سيرتك أدواراً تطابق المسمى المستهدف") if tf >= 0.99 else m(f"Partial overlap with “{target.title}”", f"توافق جزئي مع «{target.title}»"),
                           m("Your headline and roles match the target title", "عنوانك وأدوارك تطابق المسمى المستهدف"),
                           m(f"Use wording close to “{target.title}” in your summary and role descriptions where it is true.", f"استخدم صياغة قريبة من «{target.title}» في الملخص ووصف الأدوار متى كان ذلك صحيحاً.")))
        if target.years:
            need = target.years[0]
            est = years if roles else None
            f = 1.0 if (est is not None and est >= need) else (0.5 if est is not None and est >= need - 1 else 0.0)
            en_need = f"{need:g}+" if target.years[1] == INF else f"{need:g}"
            C.append(Check("target", "years_fit", m("Experience level required by the target job", "مستوى الخبرة المطلوب"), 15, f if est is not None else 0.3,
                           m(f"The job asks for {en_need} year(s); your resume shows about {est:g}", f"الوظيفة تطلب {en_need} سنة؛ وتُظهر سيرتك نحو {est:g}") if est is not None
                           else m(f"The job asks for {en_need} year(s) but your dates are unclear", f"الوظيفة تطلب {en_need} سنة لكن تواريخك غير واضحة"),
                           m("Your experience meets the job's requirement", "خبرتك تلبي متطلب الوظيفة"),
                           m("Make your total experience obvious: dated roles and, if it applies, a line such as “5 years of backend development”.", "أوضح مجموع خبرتك بتواريخ واضحة وسطر مثل «5 سنوات في تطوير الأنظمة» إن كان صحيحاً."), missing=est is None))
    return C


# ----------------------------------------------------------------- assembling the report
def _largest_remainder(values: List[float], total: int) -> List[int]:
    floors = [int(v) for v in values]
    order = sorted(range(len(values)), key=lambda i: (-(values[i] - floors[i]), i))
    for i in order[:max(total - sum(floors), 0)]:
        floors[i] += 1
    return floors


def analyze(text: str, pages: int = 1, lang: str = "en", target: Optional[Target] = None, truncated: bool = False) -> dict:
    lang = "ar" if lang == "ar" else "en"
    i = 1 if lang == "ar" else 0
    p = parse(text)
    checks = _checks(p, pages, lang, target, text)

    cats = [c for c in WEIGHTS if c != "target" or target]
    w_total = sum(WEIGHTS[c] for c in cats)
    cat_data = {}
    for c in cats:
        cc = [x for x in checks if x.category == c]
        mx = sum(x.max for x in cc)
        cat_data[c] = (cc, round(100 * sum(x.earned for x in cc) / mx) if mx else 0)
    exact = [WEIGHTS[c] * cat_data[c][1] / w_total for c in cats]
    overall = round(sum(exact))
    points = dict(zip(cats, _largest_remainder(exact, overall)))
    shares = dict(zip(cats, _largest_remainder([100.0 * WEIGHTS[c] / w_total for c in cats], 100)))
    label = next(lab[i] for lo, lab in LABELS if overall >= lo)

    categories = []
    for c in cats:
        cc, score = cat_data[c]
        categories.append({
            "key": c, "label": CATEGORY_LABELS[c][i], "score": score, "weight": shares[c], "points": points[c],
            "checks": [{"id": x.id, "label": x.label, "max": x.max, "earned": round(x.earned, 1), "status": x.status, "evidence": x.evidence} for x in cc],
        })

    strengths = [{"category": x.category, "title": x.label, "detail": x.good or x.evidence}
                 for x in sorted(checks, key=lambda x: -x.max) if x.status == "pass" and x.good][:6]
    order = {"high": 0, "medium": 1, "low": 2}
    improvements = []
    for x in checks:
        if x.status == "pass" or not x.fix:
            continue
        sev = "high" if x.max >= 15 and x.frac < 0.5 else ("medium" if x.max >= 8 else "low")
        improvements.append({"category": x.category, "severity": sev, "title": x.label, "detail": x.evidence, "suggestion": x.fix,
                             "example": x.example, "_k": (order[sev], -x.max)})
    improvements.sort(key=lambda d: d["_k"])
    for d in improvements:
        d.pop("_k")
    missing = [{"category": x.category, "title": x.label, "detail": x.evidence} for x in checks if x.missing and x.status != "pass"]

    years, gaps = merged_years(p.ranges)
    degree = degree_level("\n".join(p.sections.get("education", [])) or text)
    extracted = {
        "language": p.lang, "pages": pages, "words": p.words,
        "sections": sorted(p.sections.keys()),
        "skills": sorted(p.skills_all)[:25],
        "estimatedYears": years if p.ranges else None,
        "datedRoles": len(p.ranges),
        "education": EDU_NAMES[degree][i] if degree else "",
        "hasEmail": bool(EMAIL.search(text)), "hasPhone": bool(PHONE.search("\n".join(p.lines[:12]) + text[:600])),
        "truncated": truncated,
    }
    tinfo = None
    if target:
        tc = [x for x in checks if x.category == "target"]
        tinfo = {"title": target.title, "source": target.source, "requiredSkills": [target.labels[k] for k in target.required_skills],
                 "checks": [{"id": x.id, "label": x.label, "status": x.status, "evidence": x.evidence} for x in tc]}
    return {
        "score": overall, "label": label, "categories": categories, "strengths": strengths,
        "improvements": improvements[:10], "missing": missing, "extracted": extracted, "target": tinfo,
        "method": _m(lang,
                     "The score is the sum of visible checks grouped into categories. Each check shows its maximum points, the points earned and the evidence found in your resume.",
                     "الدرجة هي مجموع فحوصات ظاهرة مقسمة إلى فئات. يعرض كل فحص أقصى نقاطه والنقاط المحققة والدليل الموجود في سيرتك."),
        "notice": _m(lang,
                     "These are suggestions to review. Your original resume and profile were not changed or stored. Only add skills and experience you genuinely have.",
                     "هذه اقتراحات للمراجعة. لم يتم تغيير سيرتك الأصلية أو ملفك الشخصي ولم يتم حفظهما. أضف فقط المهارات والخبرات التي تمتلكها فعلاً."),
    }
