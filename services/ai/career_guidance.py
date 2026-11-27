"""
AI Career Guidance (deterministic, explainable, stateless).

Looks at what the candidate has told FAEDA (profile skills, education, experience level) plus optional interests and a
career goal typed on the page, and suggests career DIRECTIONS from the curated catalog (services/ai/skill_catalog.py).
For every direction it explains why it may be relevant (with the evidence), lists skills worth developing, suggests
practical next steps, and links to REAL published FAEDA vacancies whose titles (or listed skills) match the direction.

Honesty rules:
  * Everything is a suggestion to explore, never a prediction or a guarantee of employment.
  * A relevance score is built from visible factors (skills, interests, education) and says how well the direction fits
    what we know, not how likely a job offer is. Factors with no data are left out and the others rescaled.
  * Incomplete profiles are handled: guidance is based on whatever is available, and the page says what to add.
  * Nothing is stored; skills typed on the page are used for the request only.

Message protocol (JSON through the AI gateway, feature "career_guidance", candidates only):
    {"action": "guide",   "skills": [...] | null, "interests": "Artificial Intelligence", "goal": "..."}
    {"action": "explore", "career": "data_scientist", ...same optional fields...}
"""
import json
import logging
import re
from typing import Dict, List, Optional, Set, Tuple

from services.ai.job_recommendations import parse_skill_list, parse_years
from services.ai.job_search import _has_phrase, normalize
from services.ai.skill_catalog import CAREERS, IMPORTANCE, SKILLS
from services.ai.skill_gap import _catalog_key_for, _gap, clean_skills, owned_map, profile_skills

logger = logging.getLogger("faeda.ai.careers")

TOP_N = 5
MIN_SCORE = 25
TEXT_MAX = 300
WEIGHT = {"essential": 3, "important": 2, "nice": 1}
FACTOR_WEIGHTS = {"skills": 50, "interests": 35, "education": 15}

DISCLAIMER = {
    "en": "These are suggestions to explore, based on what you shared and on published vacancies. They are not predictions: no career path or learning plan guarantees an interview or a job offer.",
    "ar": "هذه اقتراحات للاستكشاف مبنية على ما شاركته وعلى الوظائف المنشورة. وهي ليست تنبؤات: لا يضمن أي مسار مهني أو خطة تعلم مقابلة أو عرض عمل.",
}


def _t(lang: str, en: str, ar: str) -> str:
    return ar if lang == "ar" else en


def _meta(titles_en, titles_ar, tags, edu, steps_en, steps_ar):
    return {"titles": tuple(normalize(x) for x in titles_en + titles_ar), "tags": tags, "edu": set(edu), "steps": (steps_en, steps_ar)}


CAREER_META: Dict[str, dict] = {
    "machine_learning_engineer": _meta(
        ["machine learning engineer", "ml engineer", "ai engineer", "artificial intelligence engineer", "deep learning engineer", "machine learning"],
        ["مهندس تعلم الآلة", "مهندس ذكاء اصطناعي", "تعلم الآلة"], {"ai": 1.0, "data": 0.6, "software": 0.4}, {"cs", "stats", "engineering"},
        ["Train and evaluate models on public datasets (for example on Kaggle) and write up what you learned.", "Learn to package a model behind an API so others can use it."],
        ["درّب النماذج وقيّمها على مجموعات بيانات عامة (مثل Kaggle) ودوّن ما تعلمته.", "تعلّم تغليف النموذج خلف واجهة برمجية ليستخدمه الآخرون."]),
    "data_scientist": _meta(
        ["data scientist", "data science", "research scientist", "applied scientist"], ["عالم بيانات", "علم البيانات"],
        {"ai": 0.9, "data": 1.0}, {"cs", "stats", "engineering"},
        ["Complete one end-to-end analysis project: question, cleaning, modelling, and a short written conclusion.", "Strengthen statistics (distributions, hypothesis tests) alongside your coding."],
        ["أنجز مشروع تحليل متكاملاً: سؤال وتنظيف ونمذجة وخلاصة مكتوبة قصيرة.", "قوِّ الإحصاء (التوزيعات واختبارات الفرضيات) إلى جانب البرمجة."]),
    "ai_application_developer": _meta(
        ["ai developer", "ai application developer", "generative ai", "llm engineer", "prompt engineer", "ai software engineer", "chatbot developer"],
        ["مطور ذكاء اصطناعي", "مطور تطبيقات ذكاء اصطناعي", "مهندس نماذج لغوية"], {"ai": 1.0, "software": 0.7, "web": 0.3}, {"cs", "engineering"},
        ["Build a small assistant over your own documents and publish a short demo.", "Learn how to evaluate AI answers (accuracy, sources, cost) rather than only calling an API."],
        ["ابنِ مساعداً صغيراً فوق مستنداتك وانشر عرضاً قصيراً.", "تعلّم تقييم إجابات الذكاء الاصطناعي (الدقة والمصادر والتكلفة) وليس فقط استدعاء الواجهة."]),
    "data_analyst": _meta(
        ["data analyst", "business intelligence analyst", "bi analyst", "reporting analyst", "analytics specialist", "insights analyst"],
        ["محلل بيانات", "محلل أعمال", "محلل ذكاء الأعمال"], {"data": 1.0, "ai": 0.4, "business": 0.6}, {"cs", "stats", "engineering", "business"},
        ["Build a dashboard from a public dataset that answers one business question.", "Practise writing SQL queries on realistic tables (joins, grouping, filtering)."],
        ["ابنِ لوحة متابعة من مجموعة بيانات عامة تجيب عن سؤال عمل واحد.", "تدرب على كتابة استعلامات SQL على جداول واقعية (الربط والتجميع والتصفية)."]),
    "data_engineer": _meta(
        ["data engineer", "etl developer", "big data engineer", "data platform engineer", "analytics engineer"], ["مهندس بيانات", "مطور ETL"],
        {"data": 0.9, "cloud": 0.5, "software": 0.5, "ai": 0.3}, {"cs", "engineering"},
        ["Build a small scheduled pipeline that loads data into a database and checks its quality.", "Learn the basics of a cloud data warehouse."],
        ["ابنِ خط بيانات صغيراً مجدولاً يحمّل البيانات في قاعدة ويفحص جودتها.", "تعلّم أساسيات مستودع بيانات سحابي."]),
    "backend_developer": _meta(
        ["backend developer", "back end developer", "backend engineer", "python developer", "java developer", "node developer", "api developer", "software engineer", "software developer"],
        ["مطور خلفي", "مطور أنظمة خلفية", "مهندس برمجيات", "مطور بايثون"], {"software": 0.9, "web": 0.6, "cloud": 0.4}, {"cs", "engineering"},
        ["Build a documented REST API with a database and tests.", "Learn to containerise and deploy it."],
        ["ابنِ واجهة REST موثقة مع قاعدة بيانات واختبارات.", "تعلّم وضعها في حاوية ونشرها."]),
    "full_stack_developer": _meta(
        ["full stack developer", "fullstack developer", "full stack engineer", "web developer"], ["مطور متكامل", "مطور ويب", "مطور مواقع"],
        {"web": 1.0, "software": 0.9}, {"cs", "engineering"},
        ["Build one complete app with a front end, an API and a database, and deploy it.", "Write a short README explaining your design choices."],
        ["ابنِ تطبيقاً متكاملاً بواجهة وواجهة برمجية وقاعدة بيانات وانشره.", "اكتب ملف README قصيراً يشرح قراراتك التصميمية."]),
    "frontend_developer": _meta(
        ["frontend developer", "front end developer", "frontend engineer", "ui developer", "react developer", "javascript developer"], ["مطور واجهات أمامية", "مطور واجهات"],
        {"web": 0.9, "design": 0.6, "software": 0.7}, {"cs", "engineering", "design"},
        ["Rebuild a real website's key pages responsively and make them accessible.", "Publish your work on GitHub with a live link."],
        ["أعد بناء صفحات موقع حقيقي بتصميم متجاوب وبإمكانية وصول جيدة.", "انشر أعمالك على GitHub مع رابط فعّال."]),
    "qa_engineer": _meta(
        ["qa engineer", "quality assurance", "test engineer", "software tester", "qa analyst", "sdet"], ["مهندس جودة", "مختبر برمجيات", "اختبار البرمجيات"],
        {"quality": 1.0, "software": 0.5}, {"cs", "engineering"},
        ["Write a test plan and test cases for a real web app and file clear bug reports.", "Automate one user flow with Cypress, Playwright or Selenium."],
        ["اكتب خطة اختبار وحالات اختبار لتطبيق ويب حقيقي وقدّم تقارير أخطاء واضحة.", "أتمت مساراً واحداً للمستخدم باستخدام Cypress أو Playwright أو Selenium."]),
    "devops_engineer": _meta(
        ["devops engineer", "devops", "site reliability engineer", "sre", "cloud engineer", "platform engineer", "infrastructure engineer"], ["مهندس ديف أوبس", "مهندس سحابي", "مهندس بنية تحتية"],
        {"cloud": 1.0, "automation": 1.0, "software": 0.5}, {"cs", "engineering"},
        ["Containerise an app and automate its tests and deployment in a pipeline.", "Practise on a free cloud tier and document what you set up."],
        ["ضع تطبيقاً في حاوية وأتمت اختباراته ونشره في خط عمل.", "تدرب على طبقة سحابية مجانية ووثّق ما أعددته."]),
}

# What a typed interest or goal points to (whole words / phrases, English and Arabic).
INTEREST_TAGS: Dict[str, Tuple[str, ...]] = {
    "ai": ("artificial intelligence", "ai", "machine learning", "ml", "deep learning", "neural networks", "generative ai", "llm", "nlp", "computer vision", "ذكاء اصطناعي", "الذكاء الاصطناعي", "تعلم الآلة", "التعلم الآلي", "تعلم الاله"),
    "data": ("data", "analytics", "statistics", "big data", "dashboards", "business intelligence", "bi", "data science", "بيانات", "البيانات", "تحليل", "احصاء", "إحصاء"),
    "web": ("web", "websites", "website", "frontend", "front end", "web development", "ويب", "مواقع", "الويب"),
    "software": ("software", "programming", "coding", "apps", "applications", "backend", "apis", "برمجة", "البرمجة", "تطوير", "برمجيات"),
    "cloud": ("cloud", "devops", "infrastructure", "servers", "aws", "sre", "سحابة", "الحوسبة السحابية", "بنية تحتية"),
    "automation": ("automation", "automate", "ci/cd", "أتمتة"),
    "quality": ("testing", "quality", "qa", "اختبار", "جودة"),
    "design": ("design", "ux", "ui", "user interface", "تصميم"),
    "business": ("business", "reports", "insights", "reporting", "أعمال", "تقارير"),
}
TAG_LABELS = {"ai": ("artificial intelligence", "الذكاء الاصطناعي"), "data": ("data", "البيانات"), "web": ("web development", "تطوير الويب"), "software": ("software development", "تطوير البرمجيات"),
              "cloud": ("cloud and infrastructure", "السحابة والبنية التحتية"), "automation": ("automation", "الأتمتة"), "quality": ("testing and quality", "الاختبار والجودة"),
              "design": ("design", "التصميم"), "business": ("business insights", "رؤى الأعمال")}
EDU_FIELDS: Dict[str, Tuple[str, ...]] = {
    "cs": ("computer science", "computer engineering", "information technology", "information systems", "software engineering", "artificial intelligence", "data science", "cybersecurity",
           "علوم الحاسب", "علوم الحاسوب", "هندسة الحاسب", "تقنية المعلومات", "نظم المعلومات", "هندسة البرمجيات", "الذكاء الاصطناعي", "علم البيانات"),
    "stats": ("statistics", "mathematics", "applied mathematics", "physics", "الإحصاء", "احصاء", "الرياضيات", "الفيزياء"),
    "engineering": ("engineering", "electrical", "mechanical", "industrial", "هندسة", "الهندسة"),
    "business": ("business", "economics", "finance", "accounting", "management", "marketing", "إدارة", "اقتصاد", "محاسبة", "تسويق", "مالية"),
    "design": ("design", "graphic", "multimedia", "تصميم"),
}
EDU_LABELS = {"cs": ("computing and IT", "الحاسب وتقنية المعلومات"), "stats": ("statistics or mathematics", "الإحصاء أو الرياضيات"), "engineering": ("engineering", "الهندسة"),
              "business": ("business", "الأعمال"), "design": ("design", "التصميم")}
LEVEL_WORDS = {"basic": 0.6, "beginner": 0.6, "intro": 0.6, "introductory": 0.6, "fundamentals": 0.6, "أساسي": 0.6, "مبتدئ": 0.6, "intermediate": 0.85, "متوسط": 0.85}


# ----------------------------------------------------------------- reading the candidate
def skill_level(skill: str) -> float:
    """Credit for a skill by the level the candidate wrote ("basic Machine Learning" counts partly)."""
    words = set(normalize(skill).split())
    return min([LEVEL_WORDS[w] for w in words if w in LEVEL_WORDS] or [1.0])


def text_tags(text: str) -> Set[str]:
    n = normalize(text)
    return {tag for tag, words in INTEREST_TAGS.items() if any(_has_phrase(n, normalize(w)) for w in words)}


def edu_fields(text: str) -> Set[str]:
    n = normalize(text)
    return {f for f, words in EDU_FIELDS.items() if any(normalize(w) in n for w in words)}


def build_context(customer_id: int, skills_override, interests: str, goal: str, lang: str) -> dict:
    from app import db
    from services.customer import Customers

    cust = db.session.get(Customers, int(customer_id))
    profile = profile_skills(customer_id)
    override = skills_override is not None
    skills = clean_skills(skills_override) if override else profile
    clean = lambda v: " ".join(re.sub(r"<[^>]*>", " ", str(v or "")).split())[:TEXT_MAX]    # noqa: E731
    interests, goal = clean(interests), clean(goal)
    edu_text = " ".join(str(x or "") for x in ((cust.educational_qualification, cust.department_university, cust.education_statue) if cust else ()))
    years = parse_years(cust.years_of_skills) if cust else None
    field_text = str(cust.preferred_field_of_work or "") if cust else ""
    intent = f"{interests} {goal}".strip()
    owned = owned_map(skills)
    levels = {k: max(skill_level(s) for s in v) for k, v in owned.items()}
    tags = text_tags(intent) | (text_tags(field_text) if not intent else set())
    return {"skills": skills, "profile_skills": profile, "override": override, "owned": owned, "levels": levels, "interests": interests, "goal": goal,
            "intent_norm": normalize(intent), "tags": tags, "tag_source": "typed" if intent else ("profile" if tags else "none"), "edu_text": edu_text.strip(),
            "edu": edu_fields(edu_text), "years": years, "field": field_text.strip(), "lang": lang}


def completeness(ctx: dict, lang: str) -> dict:
    present, missing = [], []
    checks = [("skills", bool(ctx["skills"]), _t(lang, "Add your skills (Profile → Skills) so we can match directions to what you can already do.", "أضف مهاراتك (الملف الشخصي ← المهارات) لنطابق المسارات مع ما تستطيع فعله.")),
              ("education", bool(ctx["edu_text"]), _t(lang, "Add your education to your profile; some directions value related fields.", "أضف تعليمك إلى ملفك؛ بعض المسارات تقدّر المجالات المرتبطة.")),
              ("experience", ctx["years"] is not None, _t(lang, "Add your years of experience so next steps can match your level.", "أضف سنوات خبرتك لتناسب الخطوات التالية مستواك.")),
              ("interests", bool(ctx["interests"] or ctx["goal"] or ctx["tags"]), _t(lang, "Tell us your interests or a career goal below to sharpen the suggestions.", "اذكر اهتماماتك أو هدفك المهني أدناه لتحسين الاقتراحات."))]
    for key, ok, hint in checks:
        (present if ok else missing).append(key if ok else {"key": key, "hint": hint})
    return {"percent": round(100 * len(present) / len(checks)), "present": present, "missing": missing}


# ----------------------------------------------------------------- scoring one direction
def score_direction(key: str, ctx: dict, lang: str) -> dict:
    c = CAREERS[key]
    meta = CAREER_META[key]
    li = 1 if lang == "ar" else 0
    reqs = c["skills"]
    owned, levels = ctx["owned"], ctx["levels"]
    earned = total = 0.0
    have, partial, missing = [], [], []
    by_imp = {i: [0, 0] for i in IMPORTANCE}
    for skill_key, imp in reqs:
        d = SKILLS[skill_key]
        if skill_key in owned:
            credit = levels.get(skill_key, 1.0)
            via = owned[skill_key]
        else:
            rel = [(rk, rc) for rk, rc in d["related"].items() if rk in owned]
            credit = max([rc for _k, rc in rel] or [0.0])
            via = []
        w = WEIGHT[imp]
        total += w
        earned += w * credit
        by_imp[imp][1] += 1
        by_imp[imp][0] += 1 if credit >= 0.999 else 0
        row = {"key": skill_key, "label": d["label"][li], "importance": imp, "via": via[:2], "credit": round(credit, 2)}
        (have if credit >= 0.999 else partial if credit > 0 else missing).append(row)
        if via and credit < 0.999:
            by_imp[imp][0] += 0        # listed, but at a basic level: counted partly in the fit, not as "covered"
    skills_fit = earned / total if total else 0.0

    factors, parts = [], {}
    factors.append({"key": "skills", "label": _t(lang, "Your current skills", "مهاراتك الحالية"), "fit": round(100 * skills_fit),
                    "detail": _t(lang, f"{len(have)} of {len(reqs)} skills of this direction covered" + (f", {len(partial)} partly" if partial else "") + f" (essential: {by_imp['essential'][0]}/{by_imp['essential'][1]})",
                                 f"{len(have)} من {len(reqs)} مهارات هذا المسار مغطاة" + (f"، {len(partial)} جزئياً" if partial else "") + f" (الأساسية: {by_imp['essential'][0]}/{by_imp['essential'][1]})")})
    parts["skills"] = skills_fit

    interest_fit = None
    hit_tags: List[str] = []
    titled = any(t and _has_phrase(ctx["intent_norm"], t) for t in meta["titles"]) if ctx["intent_norm"] else False
    if ctx["tags"] or titled:
        weights = {t: meta["tags"].get(t, 0.0) for t in ctx["tags"]}
        interest_fit = 1.0 if titled else max(weights.values() or [0.0])
        hit_tags = [t for t, w in sorted(weights.items(), key=lambda kv: -kv[1]) if w > 0]
        src = {"typed": _t(lang, "your interests/goal", "اهتماماتك/هدفك"), "profile": _t(lang, "your profile's preferred field", "المجال المفضل في ملفك"), "none": ""}[ctx["tag_source"]]
        names = ", ".join(TAG_LABELS[t][li] for t in (hit_tags or list(ctx["tags"]))[:2])
        factors.append({"key": "interests", "label": _t(lang, "Your interests", "اهتماماتك"), "fit": round(100 * interest_fit),
                        "detail": _t(lang, f"From {src}: {names}" + (" — this direction is named in your goal" if titled else ""), f"من {src}: {names}" + (" — هذا المسار مذكور في هدفك" if titled else ""))})
        parts["interests"] = interest_fit
    else:
        factors.append({"key": "interests", "label": _t(lang, "Your interests", "اهتماماتك"), "fit": None,
                        "detail": _t(lang, "Not scored: no interests or goal were given", "غير محسوب: لم تُذكر اهتمامات أو هدف")})

    edu_fit = None
    if ctx["edu_text"]:
        edu_fit = 1.0 if (ctx["edu"] & meta["edu"]) else (0.5 if ctx["edu"] else 0.4)
        names = ", ".join(EDU_LABELS[f][li] for f in sorted(ctx["edu"] & meta["edu"])) or ""
        factors.append({"key": "education", "label": _t(lang, "Your education", "تعليمك"), "fit": round(100 * edu_fit),
                        "detail": _t(lang, f"Background in {names} is commonly relevant here" if names else "Your field is not a typical route here, which is not a barrier: skills matter more",
                                     f"الخلفية في {names} مرتبطة عادةً بهذا المسار" if names else "مجالك ليس مساراً معتاداً هنا وهذا ليس عائقاً: المهارات أهم")})
        parts["education"] = edu_fit
    else:
        factors.append({"key": "education", "label": _t(lang, "Your education", "تعليمك"), "fit": None,
                        "detail": _t(lang, "Not scored: no education on your profile", "غير محسوب: لا يوجد تعليم في ملفك")})

    tw = sum(FACTOR_WEIGHTS[k] for k in parts)
    score = round(100 * sum(FACTOR_WEIGHTS[k] * v for k, v in parts.items()) / tw) if tw else 0
    shares = {k: round(100 * FACTOR_WEIGHTS[k] / tw) for k in parts}
    for f in factors:
        f["weight"] = shares.get(f["key"], 0)
    return {"key": key, "score": score, "have": have, "partial": partial, "missing": missing, "factors": factors, "hitTags": hit_tags, "titled": titled,
            "interestWeight": 1.0 if titled else (max([meta["tags"].get(t, 0.0) for t in hit_tags] or [0.0])),
            "byImportance": {k: {"have": v[0], "total": v[1]} for k, v in by_imp.items()}}


def fit_label(score: int, lang: str) -> str:
    return (_t(lang, "Strong fit", "ملاءمة قوية") if score >= 70 else _t(lang, "Good fit", "ملاءمة جيدة") if score >= 50
            else _t(lang, "Worth exploring", "جدير بالاستكشاف") if score >= 30 else _t(lang, "A stretch for now", "بعيد حالياً"))


# ----------------------------------------------------------------- linking to real vacancies
def find_vacancies(key: str, ctx: dict, limit: int) -> Tuple[List[dict], int, List[dict]]:
    """(vacancies, total found, most-requested skills). Only published (approved) jobs; titles first, then strong skill overlap."""
    from app import db
    from services.company import Company
    from services.job import Jobs

    meta, career = CAREER_META[key], CAREERS[key]
    li = 1 if ctx["lang"] == "ar" else 0
    terms = [t for t in meta["titles"] if t]
    esc = lambda w: w.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")   # noqa: E731
    likes = [Jobs.title.ilike(f"%{esc(t.split()[0] if len(t.split()) == 1 else t)}%", escape="\\") for t in terms]
    rows = Jobs.query.filter(Jobs.status == "approved").filter(db.or_(*likes)).order_by(Jobs.date_posted.desc()).limit(300).all() if likes else []
    career_keys = {k for k, _i in career["skills"]}
    hits: List[Tuple[int, int, object, List[Tuple[str, str]]]] = []
    seen = set()
    for job in rows:
        title = normalize(job.title)
        if any(_has_phrase(title, t) for t in terms):
            listed = [(_catalog_key_for(r) or "", r) for r in parse_skill_list(job.required_skills)]
            hits.append((0, -len([1 for k, _r in listed if k in career_keys]), job, listed))
            seen.add(job.id)
    # strong skills overlap (>= 3 listed skills that belong to this direction) when titles alone give few results
    if len(hits) < 4:
        pool = Jobs.query.filter(Jobs.status == "approved").order_by(Jobs.date_posted.desc()).limit(400).all()
        for job in pool:
            if job.id in seen:
                continue
            listed = [(_catalog_key_for(r) or "", r) for r in parse_skill_list(job.required_skills)]
            overlap = len({k for k, _r in listed if k in career_keys})
            if overlap >= 3:
                hits.append((1, -overlap, job, listed))
    hits.sort(key=lambda h: (h[0], h[1]))
    company_ids = {h[2].company_id for h in hits[:limit] if h[2].company_id}
    names = {}
    if company_ids:
        for cid, en, ar in Company.query.with_entities(Company.id, Company.company_english_name, Company.company_arabic_name).filter(Company.id.in_(company_ids)).all():
            names[cid] = (ar if li else en) or en or ar or ""
    out = []
    for kind, _o, job, listed in hits[:limit]:
        you_have = [r for k, r in listed if k and k in ctx["owned"]][:4]
        you_miss = [r for k, r in listed if not (k and k in ctx["owned"])][:4]
        out.append({"id": job.id, "title": str(job.title or "")[:120], "company": str(names.get(job.company_id, ""))[:80], "town": str(job.town or "")[:80],
                    "match": "title" if kind == 0 else "skills", "youHave": you_have, "youMiss": you_miss})
    # which skills the matching vacancies ask for most (only meaningful with enough vacancies)
    market: List[dict] = []
    title_hits = [h for h in hits if h[0] == 0]
    if len(title_hits) >= 3:
        counts: Dict[str, int] = {}
        for _k, _o, _job, listed in title_hits:
            for r in {x for _ck, x in listed}:
                counts[r] = counts.get(r, 0) + 1
        market = [{"skill": s, "count": n, "youHave": any(normalize(s) == normalize(o) for o in ctx["skills"])} for s, n in sorted(counts.items(), key=lambda kv: -kv[1])[:5] if n >= 2]
    return out, len(hits), market


# ----------------------------------------------------------------- one direction card
def direction_card(key: str, sc: dict, ctx: dict, lang: str, vac_limit: int, detailed: bool = True) -> dict:
    li = 1 if lang == "ar" else 0
    c, meta = CAREERS[key], CAREER_META[key]
    card = {"key": key, "label": c["label"][li], "summary": c["summary"][li], "score": sc["score"], "fit": fit_label(sc["score"], lang), "factors": sc["factors"],
            "matchedSkills": [h["label"] for h in sc["have"]][:6], "partlyMatched": [p["label"] for p in sc["partial"]][:4], "detailed": detailed}
    reasons = []
    if sc["have"]:
        names = ", ".join(f"{h['via'][0]}" if h["via"] else h["label"] for h in sc["have"][:4])
        reasons.append(_t(lang, f"Your skills ({names}) already cover {len(sc['have'])} of this direction's {len(c['skills'])} skills.", f"مهاراتك ({names}) تغطي {len(sc['have'])} من {len(c['skills'])} مهارات هذا المسار."))
    partly_levels = [h for h in sc["partial"] if h["via"]]
    if partly_levels:
        reasons.append(_t(lang, f"You listed {', '.join(h['label'] for h in partly_levels[:2])} at a basic level: it counts partly and there is room to grow.",
                          f"ذكرت {'، '.join(h['label'] for h in partly_levels[:2])} بمستوى أساسي: تُحتسب جزئياً وهناك مجال للتطور."))
    if sc["titled"]:
        reasons.append(_t(lang, "You named this direction in your goal.", "ذكرت هذا المسار في هدفك."))
    elif sc["hitTags"] and sc["interestWeight"] >= 0.8:
        reasons.append(_t(lang, f"It matches your interest in {TAG_LABELS[sc['hitTags'][0]][0]}.", f"يتوافق مع اهتمامك بـ{TAG_LABELS[sc['hitTags'][0]][1]}."))
    elif sc["hitTags"] and sc["interestWeight"] >= 0.3:
        reasons.append(_t(lang, f"It is related to your interest in {TAG_LABELS[sc['hitTags'][0]][0]}, though less directly.", f"مرتبط باهتمامك بـ{TAG_LABELS[sc['hitTags'][0]][1]} لكن بشكل أقل مباشرة."))
    if ctx["edu"] & meta["edu"]:
        reasons.append(_t(lang, f"Your background in {EDU_LABELS[sorted(ctx['edu'] & meta['edu'])[0]][0]} is commonly relevant.", f"خلفيتك في {EDU_LABELS[sorted(ctx['edu'] & meta['edu'])[0]][1]} مرتبطة عادةً بهذا المسار."))
    ess = sc["byImportance"]["essential"]
    if ess["total"] and ess["have"] < ess["total"]:
        reasons.append(_t(lang, f"You are partway there: {ess['have']} of {ess['total']} essential skills so far.", f"أنت في منتصف الطريق: {ess['have']} من {ess['total']} مهارات أساسية حتى الآن."))
    card["why"] = reasons[:4] or [_t(lang, "A direction in our catalog worth exploring.", "مسار في دليلنا يستحق الاستكشاف.")]
    if not detailed:
        return card

    # skills to develop (most important first), with practical direction
    order = {i: n for n, i in enumerate(IMPORTANCE)}
    gaps = []
    for row in sorted(sc["missing"] + sc["partial"], key=lambda r: (order[r["importance"]], c["skills"].index(next(s for s in c["skills"] if s[0] == r["key"])))):
        req = {"key": row["key"], "label": row["label"], "importance": row["importance"], "catalog": True,
               "why": {"essential": _t(lang, "A core skill for this direction.", "مهارة أساسية لهذا المسار."), "important": _t(lang, "Commonly expected in this direction.", "يُتوقع عادةً في هذا المسار."),
                       "nice": _t(lang, "A plus that strengthens your profile.", "ميزة إضافية تقوي ملفك.")}[row["importance"]]}
        g = _gap(req, ctx["owned"], 0.5 if row in sc["partial"] else 0.0, lang, ctx["skills"])
        gaps.append({"label": g["label"], "importance": g["importance"], "why": g["why"], "learn": g["learn"][:2], "practice": g["practice"], "weeks": g["weeks"], "note": g["note"],
                     "suggestedSkill": g["suggestedSkill"]})
    card["skillsToDevelop"] = gaps[:5]

    vacancies, total, market = find_vacancies(key, ctx, vac_limit)
    card["vacancies"] = vacancies
    card["vacancyCount"] = total
    card["marketSkills"] = market

    steps = []
    if gaps:
        first = gaps[0]
        steps.append(_t(lang, f"Start with {first['label']} (about {first['weeks'][0]}–{first['weeks'][1]} weeks): {first['practice']}.", f"ابدأ بـ{first['label']} (نحو {first['weeks'][0]}–{first['weeks'][1]} أسابيع): {first['practice']}."))
    steps += list(meta["steps"][li][:2])
    steps.append(_t(lang, "Open the Skill Gap Analysis for this direction to get a personalised learning roadmap.", "افتح تحليل فجوة المهارات لهذا المسار للحصول على خارطة تعلم مخصصة."))
    if ctx["years"] is not None and ctx["years"][1] <= 2:
        steps.append(_t(lang, "With limited experience so far, look first for junior, graduate or trainee openings.", "مع الخبرة المحدودة حالياً، ابحث أولاً عن فرص مبتدئين أو حديثي التخرج أو متدربين."))
    if vacancies:
        steps.append(_t(lang, f"Read the {total} published vacancies below and note which skills they ask for; update your profile as you learn.", f"اقرأ الوظائف المنشورة أدناه ({total}) ولاحظ المهارات المطلوبة؛ وحدّث ملفك أثناء تعلمك."))
    else:
        steps.append(_t(lang, "No published vacancy matches this direction right now: check back later, or explore a related direction.", "لا توجد وظيفة منشورة تطابق هذا المسار حالياً: تحقق لاحقاً أو استكشف مساراً قريباً."))
    card["nextSteps"] = steps[:6]
    card["skillGapTarget"] = key
    return card


# ----------------------------------------------------------------- the guidance
def guide(customer_id: int, skills, interests: str, goal: str, lang: str, explore: Optional[str] = None) -> dict:
    lang = "ar" if lang == "ar" else "en"
    ctx = build_context(customer_id, skills, interests, goal, lang)
    base = {"type": "career_guidance", "disclaimer": DISCLAIMER[lang], "inputs": {"skills": ctx["skills"], "profileSkills": ctx["profile_skills"], "usedOverride": ctx["override"],
            "interests": ctx["interests"], "goal": ctx["goal"], "education": bool(ctx["edu_text"]), "yearsKnown": ctx["years"] is not None, "field": ctx["field"][:80]},
            "completeness": completeness(ctx, lang)}
    if explore is not None:
        if explore not in CAREERS:
            return {**base, "action": "explore", "status": "invalid_request"}
        sc = score_direction(explore, ctx, lang)
        return {**base, "action": "explore", "status": "ok", "direction": direction_card(explore, sc, ctx, lang, vac_limit=8)}

    scored = sorted((score_direction(k, ctx, lang) for k in CAREERS), key=lambda s: (-s["score"], -s["interestWeight"], list(CAREERS).index(s["key"])))
    li = 1 if lang == "ar" else 0
    if not ctx["skills"] and not ctx["tags"] and not ctx["intent_norm"]:
        others = [{"key": s["key"], "label": CAREERS[s["key"]]["label"][li], "summary": CAREERS[s["key"]]["summary"][li]} for s in scored]
        return {**base, "action": "guide", "status": "needs_info", "directions": [], "others": others,
                "message": _t(lang, "We need a little more to suggest directions: add skills to your profile or tell us an interest or a goal. Meanwhile, you can browse the directions below.",
                              "نحتاج إلى معلومات أكثر لنقترح مسارات: أضف مهارات إلى ملفك أو اذكر اهتماماً أو هدفاً. وفي الأثناء يمكنك تصفح المسارات أدناه.")}
    top = [s for s in scored if s["score"] >= MIN_SCORE][:TOP_N]
    rest = [s for s in scored if s not in top]
    directions = [direction_card(s["key"], s, ctx, lang, vac_limit=4) for s in top]
    others = []
    for s in rest:
        card = direction_card(s["key"], s, ctx, lang, vac_limit=0, detailed=False)
        others.append({k: card[k] for k in ("key", "label", "summary", "score", "fit", "matchedSkills", "why")})
    status = "ok" if directions else "limited"
    data = {**base, "action": "guide", "status": status, "directions": directions, "others": others}
    if not directions:
        data["message"] = _t(lang, "None of our catalog directions fits strongly yet. That is common early on: add skills, interests or a goal, or explore the directions below.",
                             "لا يوجد مسار في دليلنا يناسبك بقوة حتى الآن. وهذا شائع في البداية: أضف مهارات أو اهتمامات أو هدفاً أو استكشف المسارات أدناه.")
        data["fieldVacancies"] = _field_vacancies(ctx)
    return data


def _field_vacancies(ctx: dict) -> List[dict]:
    """When the catalog has no strong direction: published vacancies in the field the candidate describes (real rows only)."""
    from services.ai.smart_search import interpret, query_jobs
    text = " ".join(x for x in (ctx["interests"], ctx["goal"], ctx["field"]) if x)
    if not text:
        return []
    f = interpret(text)
    if f.empty:
        return []
    rows, _total = query_jobs(f, 4)
    return [{"id": j.id, "title": str(j.title or "")[:120], "town": str(j.town or "")[:80]} for j in rows]


# ----------------------------------------------------------------- gateway
def handle(actor, message: Optional[str]) -> Tuple[str, dict]:
    lang = "ar" if getattr(actor, "language", "en") == "ar" else "en"
    try:
        body = json.loads(message or "")
    except (TypeError, ValueError):
        body = None
    bad = (_t(lang, "Invalid request.", "طلب غير صالح."), {"type": "career_guidance", "status": "invalid_request", "disclaimer": DISCLAIMER[lang]})
    if not isinstance(body, dict) or body.get("action") not in ("guide", "explore"):
        return bad
    skills = body.get("skills")
    if skills is not None and not isinstance(skills, list):
        return bad
    interests, goal = body.get("interests", ""), body.get("goal", "")
    if not isinstance(interests, str) or not isinstance(goal, str):
        return bad
    data = guide(int(actor.user_id), skills, interests, goal, lang, explore=str(body.get("career") or "") if body.get("action") == "explore" else None)
    if data["status"] == "ok" and data["action"] == "guide":
        text = _t(lang, f"{len(data['directions'])} career directions to explore. These are suggestions, not guarantees.", f"{len(data['directions'])} مسارات مهنية للاستكشاف. هذه اقتراحات وليست ضمانات.")
    elif data["status"] == "ok":
        text = _t(lang, f"Details for {data['direction']['label']}. A suggestion, not a guarantee.", f"تفاصيل {data['direction']['label']}. اقتراح وليس ضماناً.")
    else:
        text = data.get("message") or bad[0]
    return text, data


CAREER_GUIDANCE = "career_guidance"


def _direct(actor, message):
    from services.ai.orchestrator import DirectAnswer
    try:
        text, data = handle(actor, message)
    except Exception:  # noqa: BLE001 - never fall through to the model
        logger.exception("career guidance failed")
        text = "Career guidance is temporarily unavailable. / الإرشاد المهني غير متاح مؤقتاً."
        data = {"type": "career_guidance", "status": "error"}
    return DirectAnswer(text=text, data=data, model="faeda-career-guidance")


def register_career_guidance(orchestrator) -> None:
    from services.ai.orchestrator import AIFeature
    orchestrator.register_feature(AIFeature(
        name=CAREER_GUIDANCE,
        description="Career directions that fit your skills and interests, with next steps and real vacancies (suggestions, not guarantees)",
        system_prompt="Career guidance is computed by the server; the model is not used.",
        allowed_roles=frozenset({"candidate"}),
        tool_names=(),
        max_output_tokens=200,
        message_aware=True,
        direct_answer=_direct,
    ))
