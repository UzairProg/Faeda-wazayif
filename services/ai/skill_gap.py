"""
AI Skill Gap Analysis (deterministic, explainable, stateless).

The candidate's skills (read from their own profile, or an edited list they send to try "what if I learn this?") are
compared with a target: either a curated career (services/ai/skill_catalog.py) or a REAL published FAEDA vacancy, in
which case the vacancy's own required skills are used (skills it lists are essential; skills only mentioned in its
description are important). Each requirement is matched, partly matched or missing; gaps are grouped by importance;
and a personalised learning roadmap is ordered by importance and prerequisites, with practical directions (topics and
a hands-on project), never invented courses or links.

Honesty rules: the match percentage is a skills-coverage estimate, not a prediction of employability, and the roadmap
never promises that completing it leads to an interview or a job. Nothing is stored: the analysis is computed per
request and the profile is only changed when the candidate explicitly saves skills through the normal profile screen.

Message protocol (JSON through the AI gateway, feature "skill_gap", candidates only):
    {"action": "careers"}
    {"action": "analyze", "target": {"type": "career", "key": "full_stack_developer"} | {"type": "vacancy", "jobId": 12},
                          "skills": ["HTML", "CSS", ...] (optional: overrides the profile skills for this analysis)}
"""
import json
import logging
import re
from functools import lru_cache
from typing import Dict, List, Optional, Tuple

from services.ai.job_recommendations import parse_skill_list, skills_in_text
from services.ai.job_search import _has_phrase, normalize
from services.ai.skill_catalog import CAREERS, IMPORTANCE, IMPORTANCE_LABELS, SKILLS

logger = logging.getLogger("faeda.ai.skillgap")

MAX_SKILLS = 60
SKILL_CHARS = 40
WEIGHT = {"essential": 3, "important": 2, "nice": 1}
PHASES = {
    "essential": (("Phase 1 — Close the core gaps", "المرحلة 1 — سدّ الفجوات الأساسية"),
                  ("Skills this target needs every day. Start here.", "مهارات يحتاجها هذا الهدف يومياً. ابدأ من هنا.")),
    "important": (("Phase 2 — Strengthen your profile", "المرحلة 2 — عزّز ملفك"),
                  ("Skills employers commonly expect on top of the core.", "مهارات يتوقعها أصحاب العمل عادةً إضافة إلى الأساس.")),
    "nice": (("Phase 3 — Stand out", "المرحلة 3 — تميّز"),
             ("Extra skills that make your profile stronger.", "مهارات إضافية تقوي ملفك.")),
}
DISCLAIMER = {
    "en": "This analysis and roadmap are learning guidance based on skills commonly needed for the target. The percentage measures skills coverage, "
          "not your chances: completing the roadmap does not guarantee an interview or a job offer, and employers decide on many other factors.",
    "ar": "هذا التحليل وخارطة الطريق إرشاد للتعلم مبني على المهارات المطلوبة عادةً للهدف. النسبة تقيس تغطية المهارات وليست فرصك: إتمام خارطة الطريق لا يضمن "
          "مقابلة أو عرض عمل، وأصحاب العمل يقررون بناءً على عوامل أخرى كثيرة.",
}
ESTIMATE_NOTE = {
    "en": "Time estimates assume steady part-time study and vary from person to person.",
    "ar": "تقديرات الوقت تفترض دراسة منتظمة بدوام جزئي وتختلف من شخص لآخر.",
}


def _t(lang: str, en: str, ar: str) -> str:
    return ar if lang == "ar" else en


def clean_skills(raw) -> List[str]:
    out, seen = [], set()
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, str):
            continue
        s = " ".join(re.sub(r"<[^>]*>", " ", item).replace("<", " ").replace(">", " ").split())[:SKILL_CHARS]
        if s and s.lower() not in seen:
            seen.add(s.lower())
            out.append(s)
        if len(out) >= MAX_SKILLS:
            break
    return out


def profile_skills(customer_id: int) -> List[str]:
    from app import db
    from services.skills import Skills
    rows = db.session.query(Skills.skill_name).filter(Skills.customer_id == customer_id).limit(200).all()
    return clean_skills([r[0] for r in rows if r[0]])


# ----------------------------------------------------------------- matching skills to the catalog
_ALIAS_NORM: Dict[str, Tuple[str, ...]] = {}


def _aliases(key: str) -> Tuple[str, ...]:
    """Normalised aliases of a catalog skill, computed once (normalising on every comparison was the slowest part)."""
    cached = _ALIAS_NORM.get(key)
    if cached is None:
        cached = _ALIAS_NORM[key] = tuple(a for a in (normalize(x) for x in SKILLS[key]["aliases"]) if a)
    return cached


def _matches(skill: str, d: dict) -> bool:
    n = normalize(skill)
    if not n:
        return False
    return any(n == na or _has_phrase(n, na) for na in _aliases(d["key"]))


def owned_map(skills: List[str]) -> Dict[str, List[str]]:
    """catalog key -> the candidate's skills that satisfy it."""
    out: Dict[str, List[str]] = {}
    for key, d in SKILLS.items():
        hits = [s for s in skills if _matches(s, d)]
        if hits:
            out[key] = hits
    return out


@lru_cache(maxsize=8192)
def _catalog_key_for(raw: str) -> Optional[str]:
    """The most specific catalog skill a vacancy's raw skill name refers to (None = not in the catalog)."""
    n = normalize(raw)
    best: Optional[str] = None
    best_len = -1
    for key in SKILLS:
        if key == "frontend_framework":
            continue
        for na in _aliases(key):
            if n == na or (len(na) > 3 and _has_phrase(n, na)):
                if len(na) > best_len:
                    best, best_len = key, len(na)
                break
    return best


# ----------------------------------------------------------------- requirements
def career_requirements(key: str, lang: str) -> Tuple[dict, List[dict]]:
    c = CAREERS[key]
    li = 1 if lang == "ar" else 0
    reqs = []
    for skill_key, imp in c["skills"]:
        reqs.append({"key": skill_key, "label": SKILLS[skill_key]["label"][li], "importance": imp, "catalog": True,
                     "why": {"essential": _t(lang, f"A core skill for a {c['label'][0]}.", f"مهارة أساسية لـ{c['label'][1]}."),
                             "important": _t(lang, f"Commonly expected of a {c['label'][0]}.", f"يُتوقع عادةً من {c['label'][1]}."),
                             "nice": _t(lang, "A plus that strengthens your profile.", "ميزة إضافية تقوي ملفك.")}[imp]})
    info = {"type": "career", "key": key, "label": c["label"][li], "summary": c["summary"][li], "source": "curated"}
    return info, reqs


def vacancy_requirements(job, lang: str) -> Tuple[dict, List[dict]]:
    from services.company import Company
    from app import db
    li = 1 if lang == "ar" else 0
    named = parse_skill_list(job.required_skills)
    reqs: List[dict] = []
    seen = set()

    def add(raw: str, importance: str, why: str):
        ck = _catalog_key_for(raw)
        key = ck or "custom:" + normalize(raw)
        if key in seen or not normalize(raw):
            return
        seen.add(key)
        label = " ".join(raw.split())[:SKILL_CHARS]          # keep the vacancy's own wording ("Node.js", "PostgreSQL")
        reqs.append({"key": key, "label": label, "importance": importance, "catalog": bool(ck), "why": why, "raw": raw})

    for raw in named:
        add(raw, "essential", _t(lang, "Listed as a required skill in this vacancy.", "مذكورة كمهارة مطلوبة في هذه الوظيفة."))
    text = f"{job.title or ''} {str(job.job_description or '')[:2500]}"
    for raw in skills_in_text(text):
        add(raw, "important", _t(lang, "Mentioned in the vacancy's title or description.", "مذكورة في عنوان الوظيفة أو وصفها."))
    n = normalize(text)
    for words, label in ((("postgresql", "postgres"), "PostgreSQL"), (("mysql",), "MySQL")):
        if any(w in n.split() for w in words):
            add(label, "important", _t(lang, "Mentioned in the vacancy's title or description.", "مذكورة في عنوان الوظيفة أو وصفها."))
    reqs = reqs[:15]
    company = db.session.get(Company, job.company_id) if job.company_id else None
    cname = ""
    if company:
        cname = (company.company_arabic_name if lang == "ar" else company.company_english_name) or company.company_english_name or company.company_arabic_name or ""
    info = {"type": "vacancy", "jobId": job.id, "label": str(job.title or "")[:120], "company": cname[:80], "town": str(job.town or "")[:80],
            "experience": str(job.skills_years or "")[:60], "summary": "", "source": "vacancy"}
    return info, reqs


# ----------------------------------------------------------------- the analysis
# The short skill name added to the candidate's list when they say "I already know this" (the catalog label can be long).
_SUGGEST = {"backend": "Node.js", "frontend_framework": "React", "sql": "SQL", "rest": "REST APIs", "cloud": "Cloud deployment", "state": "Redux",
            "iac": "Terraform", "data_viz": "Power BI", "monitoring": "Monitoring", "test_automation": "Selenium", "auth": "Authentication",
            "caching": "Redis", "responsive": "Responsive design", "mongodb": "MongoDB", "docker": "Docker", "ci_cd": "CI/CD"}


def _gap(req: dict, owned: Dict[str, List[str]], credit: float, lang: str, current: List[str]) -> dict:
    li = 1 if lang == "ar" else 0
    d = SKILLS.get(req["key"]) if req.get("catalog") else None
    gap = {"key": req["key"], "label": req["label"], "importance": req["importance"], "why": req["why"], "partial": credit > 0, "learn": [], "practice": "",
           "suggestedSkill": (req.get("raw") and " ".join(str(req["raw"]).split())[:SKILL_CHARS]) or _SUGGEST.get(req["key"]) or req["label"][:SKILL_CHARS],
           "weeks": [1, 2], "buildsOn": [], "note": ""}
    if d:
        gap["learn"] = list(d["topics"][li])
        gap["practice"] = d["project"][li]
        gap["weeks"] = list(d["weeks"])
        gap["buildsOn"] = [SKILLS[p]["label"][li] for p in d["prereqs"] if p in owned]
        if credit > 0:
            via = [s for k in d["related"] if k in owned for s in owned[k]]
            gap["note"] = _t(lang, f"You already have related skills ({', '.join(via[:3])}): this is a smaller step for you.",
                             f"لديك مهارات قريبة ({'، '.join(via[:3])}): الخطوة أصغر بالنسبة لك.")
            gap["weeks"] = [max(1, d["weeks"][0] // 2), max(1, d["weeks"][1] // 2)]
        if req["key"] == "backend":
            gap["note"] = _backend_note(owned, current, lang)
    else:
        gap["learn"] = [_t(lang, f"Learn the fundamentals of {req['label']}", f"تعلّم أساسيات {req['label']}"),
                        _t(lang, "Practise with real tasks or exercises", "تدرب على مهام أو تمارين حقيقية"),
                        _t(lang, "Read the official documentation or a recognised guide", "اقرأ الوثائق الرسمية أو دليلاً معتمداً")]
        gap["practice"] = _t(lang, f"Complete a small project or case study that uses {req['label']}", f"أنجز مشروعاً صغيراً أو دراسة حالة تستخدم {req['label']}")
        gap["weeks"] = [2, 4]
    return gap


def _backend_note(owned: Dict[str, List[str]], current: List[str], lang: str) -> str:
    keys = {normalize(s) for s in current}
    if "python" in keys:
        return _t(lang, "You know Python: a Python framework such as Flask or Django is the shortest path.", "تعرف Python: إطار Python مثل Flask أو Django هو أقصر طريق.")
    if "java" in keys:
        return _t(lang, "You know Java: Spring Boot is the natural next step.", "تعرف Java: Spring Boot خطوة طبيعية تالية.")
    if "php" in keys:
        return _t(lang, "You know PHP: Laravel is the natural next step.", "تعرف PHP: Laravel خطوة طبيعية تالية.")
    if "javascript" in owned:
        return _t(lang, "You already know JavaScript: Node.js with Express lets you reuse it on the server.", "تعرف JavaScript: Node.js مع Express يتيح لك إعادة استخدامها على الخادم.")
    return ""


def analyze(target: dict, customer_id: int, skills_override, lang: str) -> dict:
    from app import db
    from services.job import Jobs

    lang = "ar" if lang == "ar" else "en"
    li = 1 if lang == "ar" else 0
    profile = profile_skills(customer_id)
    override = skills_override is not None
    current = clean_skills(skills_override) if override else profile

    base = {"type": "skill_gap", "action": "analyze", "disclaimer": DISCLAIMER[lang], "currentSkills": current, "profileSkills": profile, "usedOverride": override}
    if not isinstance(target, dict):
        return {**base, "status": "invalid_request"}
    if target.get("type") == "career" and target.get("key") in CAREERS:
        info, reqs = career_requirements(target["key"], lang)
    elif target.get("type") == "vacancy":
        try:
            job = db.session.get(Jobs, int(target.get("jobId")))
        except (TypeError, ValueError):
            job = None
        if job is None or job.status != "approved":        # unpublished and unknown vacancies look the same
            return {**base, "status": "vacancy_not_found"}
        info, reqs = vacancy_requirements(job, lang)
        if not reqs:
            return {**base, "status": "vacancy_no_skills", "target": info}
    else:
        return {**base, "status": "invalid_request"}

    owned = owned_map(current)
    cur_norm = [normalize(s) for s in current]
    matched, related, missing = [], [], []
    for r in reqs:
        key = r["key"]
        if r["catalog"]:
            via = owned.get(key, [])
            credit_keys = [(rk, c) for rk, c in SKILLS[key]["related"].items() if rk in owned]
            credit = 1.0 if via else (max(c for _k, c in credit_keys) if credit_keys else 0.0)
        else:
            via = [s for s, n in zip(current, cur_norm) if _has_phrase(n, normalize(r["label"])) or n == normalize(r["label"])]
            credit = 1.0 if via else 0.0
        r["credit"] = credit
        if credit >= 1.0:
            matched.append({"key": key, "label": r["label"], "importance": r["importance"], "via": via[:3]})
        else:
            gap = _gap(r, owned, credit, lang, current)
            (related if credit > 0 else missing).append(gap)
    gaps = related + missing

    total_w = sum(WEIGHT[r["importance"]] for r in reqs)
    earned = sum(WEIGHT[r["importance"]] * r["credit"] for r in reqs)
    percent = round(100 * earned / total_w) if total_w else 0
    counts = {imp: {"have": sum(1 for r in reqs if r["importance"] == imp and r["credit"] >= 1.0), "partial": sum(1 for r in reqs if r["importance"] == imp and 0 < r["credit"] < 1.0),
                    "total": sum(1 for r in reqs if r["importance"] == imp)} for imp in IMPORTANCE}
    grouped = {imp: [g for g in gaps if g["importance"] == imp] for imp in IMPORTANCE}

    roadmap = build_roadmap(gaps, owned, info, lang)
    explanation = (_t(lang, "Importance comes from the target: for a vacancy, skills it lists as required are essential and skills only mentioned in its description are important; "
                            "for a career, the catalog marks each skill as essential, important or nice to have.",
                      "تأتي الأهمية من الهدف: في الوظيفة، المهارات المذكورة كمطلوبة أساسية والمذكورة في الوصف فقط مهمة؛ "
                      "وفي المسار المهني يحدد الدليل كل مهارة كأساسية أو مهمة أو ميزة إضافية."))
    return {**base, "status": "ok", "target": info, "summary": {
                "matchPercent": percent, "counts": counts, "totalRequirements": len(reqs), "matched": len(matched), "missing": len(missing), "partial": len(related),
                "label": _t(lang, f"{len(matched)} of {len(reqs)} target skills covered", f"{len(matched)} من {len(reqs)} مهارة مستهدفة مغطاة")},
            "matched": matched, "partial": related, "gaps": {imp: grouped[imp] for imp in IMPORTANCE},
            "importanceLabels": {k: IMPORTANCE_LABELS[k][li] for k in IMPORTANCE}, "roadmap": roadmap, "explanation": explanation,
            "estimateNote": ESTIMATE_NOTE[lang]}


# ----------------------------------------------------------------- roadmap
def build_roadmap(gaps: List[dict], owned: Dict[str, List[str]], target: dict, lang: str) -> dict:
    """Phases by importance, ordered so that a prerequisite that is itself a gap always comes first."""
    li = 1 if lang == "ar" else 0
    by_key = {g["key"]: g for g in gaps}
    phase_of = {g["key"]: IMPORTANCE.index(g["importance"]) for g in gaps}
    prereq = {g["key"]: [p for p in (SKILLS[g["key"]]["prereqs"] if g["key"] in SKILLS else ()) if p in by_key] for g in gaps}
    changed = True
    while changed:                                         # a prerequisite is never scheduled after the skill that needs it
        changed = False
        for k, ps in prereq.items():
            for p in ps:
                if phase_of[p] > phase_of[k]:
                    phase_of[p], changed = phase_of[k], True
    order_index = {g["key"]: i for i, g in enumerate(gaps)}
    ordered: List[str] = []
    remaining = set(by_key)
    while remaining:
        ready = [k for k in remaining if all(p in ordered for p in prereq[k])]
        if not ready:                                      # cannot happen with the catalog (no cycles); stay safe
            ready = list(remaining)
        pick = min(ready, key=lambda k: (phase_of[k], order_index[k]))
        ordered.append(pick)
        remaining.discard(pick)

    steps_by_phase: Dict[int, List[dict]] = {}
    n = 0
    for k in ordered:
        g = by_key[k]
        n += 1
        step = {"order": n, "key": k, "skill": g["label"], "suggestedSkill": g["suggestedSkill"], "importance": g["importance"], "why": g["why"], "learn": g["learn"], "practice": g["practice"],
                "weeks": g["weeks"], "buildsOn": g["buildsOn"], "note": g["note"], "partial": g["partial"],
                "after": [by_key[p]["label"] for p in prereq[k]]}
        steps_by_phase.setdefault(phase_of[k], []).append(step)
    phases = []
    for p_index in sorted(steps_by_phase):
        steps = steps_by_phase[p_index]
        imp = IMPORTANCE[p_index]
        lo, hi = sum(s["weeks"][0] for s in steps), sum(s["weeks"][1] for s in steps)
        phases.append({"number": len(phases) + 1, "importance": imp, "title": PHASES[imp][0][li], "goal": PHASES[imp][1][li], "steps": steps, "weeks": [lo, hi],
                       "milestone": _t(lang, "Milestone: " + steps[-1]["practice"], "المعلم: " + steps[-1]["practice"])})
    total = [sum(p["weeks"][0] for p in phases), sum(p["weeks"][1] for p in phases)]
    if target.get("type") == "career":
        cap = CAREERS[target["key"]]["capstone"][li]
    else:
        names = [s["skill"] for p in phases for s in p["steps"]][:4] or [g for g in []]
        cap = (_t(lang, "Build one project that uses the skills this vacancy asks for" + (": " + ", ".join(names) if names else "") + ", and describe it in your portfolio.",
                  "ابنِ مشروعاً واحداً يستخدم المهارات التي تطلبها هذه الوظيفة" + (": " + "، ".join(names) if names else "") + "، ووصفه في معرض أعمالك."))
    return {"phases": phases, "totalWeeks": total, "capstone": cap, "disclaimer": DISCLAIMER["ar" if lang == "ar" else "en"],
            "note": ESTIMATE_NOTE["ar" if lang == "ar" else "en"]}


# ----------------------------------------------------------------- gateway
def handle(actor, message: Optional[str]) -> Tuple[str, dict]:
    lang = "ar" if getattr(actor, "language", "en") == "ar" else "en"
    li = 1 if lang == "ar" else 0
    try:
        body = json.loads(message or "")
    except (TypeError, ValueError):
        body = None
    if not isinstance(body, dict):
        return _t(lang, "Invalid request.", "طلب غير صالح."), {"type": "skill_gap", "status": "invalid_request", "disclaimer": DISCLAIMER[lang]}
    if body.get("action") == "careers":
        careers = [{"key": k, "label": c["label"][li], "summary": c["summary"][li], "skillCount": len(c["skills"])} for k, c in CAREERS.items()]
        return _t(lang, "Choose a target career or a vacancy.", "اختر مساراً مهنياً أو وظيفة مستهدفة."), {
            "type": "skill_gap", "action": "careers", "status": "ok", "careers": careers, "disclaimer": DISCLAIMER[lang]}
    if body.get("action") != "analyze":
        return _t(lang, "Unknown action.", "إجراء غير معروف."), {"type": "skill_gap", "status": "invalid_request", "disclaimer": DISCLAIMER[lang]}
    skills = body.get("skills")
    if skills is not None and not isinstance(skills, list):
        return _t(lang, "Invalid skills list.", "قائمة مهارات غير صالحة."), {"type": "skill_gap", "status": "invalid_request", "disclaimer": DISCLAIMER[lang]}
    data = analyze(body.get("target"), int(actor.user_id), skills, lang)
    texts = {"ok": _t(lang, f"Skill gap analysis for {data.get('target', {}).get('label', '')}: {data.get('summary', {}).get('matchPercent', 0)}% of the target skills covered. "
                            "This is guidance, not a guarantee of employment.",
                      f"تحليل فجوة المهارات لـ{data.get('target', {}).get('label', '')}: {data.get('summary', {}).get('matchPercent', 0)}% من المهارات المستهدفة مغطاة. هذا إرشاد وليس ضماناً للتوظيف."),
             "vacancy_not_found": _t(lang, "That vacancy was not found among published jobs.", "لم يتم العثور على هذه الوظيفة بين الوظائف المنشورة."),
             "vacancy_no_skills": _t(lang, "This vacancy does not list recognisable skills. Pick a target career instead.", "هذه الوظيفة لا تذكر مهارات واضحة. اختر مساراً مهنياً بدلاً منها."),
             "invalid_request": _t(lang, "Please choose a target career or vacancy.", "يرجى اختيار مسار مهني أو وظيفة مستهدفة.")}
    return texts.get(data["status"], ""), data


SKILL_GAP = "skill_gap"


def _direct(actor, message):
    from services.ai.orchestrator import DirectAnswer
    try:
        text, data = handle(actor, message)
    except Exception:  # noqa: BLE001 - never fall through to the model
        logger.exception("skill gap analysis failed")
        text = "Skill gap analysis is temporarily unavailable. / تحليل فجوة المهارات غير متاح مؤقتاً."
        data = {"type": "skill_gap", "status": "error"}
    return DirectAnswer(text=text, data=data, model="faeda-skill-gap")


def register_skill_gap(orchestrator) -> None:
    from services.ai.orchestrator import AIFeature
    orchestrator.register_feature(AIFeature(
        name=SKILL_GAP,
        description="Compare your skills with a target career or a real vacancy and get a learning roadmap (guidance, not a job guarantee)",
        system_prompt="Skill gap analysis is computed by the server; the model is not used.",
        allowed_roles=frozenset({"candidate"}),
        tool_names=(),
        max_output_tokens=200,
        message_aware=True,
        direct_answer=_direct,
    ))
