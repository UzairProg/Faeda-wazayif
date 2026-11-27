"""
AI Recruitment Assistant for the company dashboard (deterministic, explainable, read-only).

An employer picks one of THEIR OWN vacancies; the assistant reads the applications submitted to that vacancy and shows,
for each applicant, a short summary built only from stored data (profile fields and the application itself), the skills
and experience that match the vacancy's real requirements, anything a person should double-check, and an explainable
SUGGESTED shortlist. It never decides anything:

  * it does not shortlist, reject, contact or hire anyone and never changes an application's status (read-only queries);
  * a "suggested" candidate is only a suggestion for the employer to review and act on through the normal screens;
  * candidates are ranked by job-related criteria only (skills, experience, field, education level, city); name,
    gender, nationality, age, photo, salary expectation and GPA are never used.

Access: company accounts only. The vacancy must belong to the signed-in company (any other id, or a missing one, gets
the same neutral "not found"), only applications to that vacancy are read, and the output never contains e-mail, phone,
CV links, about text, GPA, university, birth or salary data. Deleted or suspended candidate accounts are shown only as
"account unavailable".

Message protocol (JSON through the AI gateway, feature "recruitment_assistant", companies only):
    {"action": "vacancies"}
    {"action": "analyze", "jobId": 12, "threshold": 60 (optional), "shortlistSize": 5 (optional)}
"""
import json
import logging
from typing import Dict, List, Optional, Tuple

from services.ai.candidate_recommendations import (
    EDU_NAMES, NOTICE as RECO_NOTICE, criteria_payload, load_requirements, score_candidate, _fmt_years,
)
from services.ai.job_recommendations import parse_years

logger = logging.getLogger("faeda.ai.recruitment")

MAX_APPLICATIONS = 200
DEFAULT_THRESHOLD = 60
DEFAULT_SHORTLIST = 5
MAX_SHORTLIST = 15
NOTE_MAX = 120
SEVERITY_ORDER = {"high": 0, "medium": 1, "low": 2}

DISCLAIMER = {
    "en": "These summaries and the suggested shortlist are aids for your review, built only from the applications and profiles shown. The assistant has not shortlisted, rejected, contacted or hired anyone: every decision is yours.",
    "ar": "هذه الملخصات والقائمة المقترحة وسائل مساعدة لمراجعتك، مبنية فقط على الطلبات والملفات المعروضة. لم يقم المساعد بترشيح أو رفض أو مراسلة أو توظيف أي شخص: كل قرار يعود إليك.",
}


def _t(lang: str, en: str, ar: str) -> str:
    return ar if lang == "ar" else en


def _clean(value, cap: int) -> str:
    return " ".join(str(value or "").split())[:cap]


# ----------------------------------------------------------------- vacancies the company owns
def list_vacancies(company_id: int) -> List[dict]:
    from app import db
    from services.customer import customer_jobs
    from services.job import Jobs

    counts = dict(
        db.session.query(customer_jobs.c.job_id, db.func.count(customer_jobs.c.id))
        .join(Jobs, Jobs.id == customer_jobs.c.job_id).filter(Jobs.company_id == company_id).group_by(customer_jobs.c.job_id).all()
    )
    rows = Jobs.query.filter(Jobs.company_id == company_id).order_by(Jobs.date_posted.desc()).limit(200).all()
    return [{"id": j.id, "title": _clean(j.title, 120), "town": _clean(j.town, 60), "status": str(j.status or ""), "applications": int(counts.get(j.id, 0))} for j in rows]


# ----------------------------------------------------------------- reading one application
def _status_api(status: Optional[str]) -> str:
    from app.blueprints.companies import normalize_db_status_to_api
    return normalize_db_status_to_api(status)


def _flags(cust, req, match, note: str, status_api: str, lang: str) -> List[dict]:
    """Things a person should double-check. Information for the employer, never a reason to reject."""
    flags = []

    def add(code: str, severity: str, en: str, ar: str):
        flags.append({"code": code, "severity": severity, "text": _t(lang, en, ar)})

    skills_n = len(match["_skills"])
    if skills_n == 0:
        add("no_skills", "high", "The profile lists no skills, so skills could not be matched. Open the application to review the CV.", "لا يذكر الملف مهارات لذلك تعذرت مطابقة المهارات. افتح الطلب لمراجعة السيرة الذاتية.")
    if parse_years(cust.years_of_skills) is None:
        add("experience_unclear", "medium", "Years of experience are missing or unclear on the profile.", "سنوات الخبرة غير مذكورة أو غير واضحة في الملف.")
    elif match.get("_cap"):
        add("experience_below", "medium", f"Stated experience ({match['_years_text']}) is below the vacancy's minimum ({match['_req_years']}).", f"الخبرة المذكورة ({match['_years_text']}) أقل من الحد الأدنى للوظيفة ({match['_req_years']}).")
    if req.education and not (cust.educational_qualification or cust.education_statue):
        add("education_missing", "medium", "No education level is stated, but the vacancy asks for one.", "لا يوجد مستوى تعليمي مذكور بينما تطلبه الوظيفة.")
    if not cust.cv:
        add("no_cv", "medium", "No CV is attached to the profile.", "لا توجد سيرة ذاتية مرفقة بالملف.")
    empties = [x for x in (cust.educational_qualification, cust.years_of_skills, cust.preferred_field_of_work, cust.government) if not str(x or "").strip()]
    if len(empties) >= 3 and skills_n > 0:
        add("incomplete_profile", "medium", "Several profile fields are empty, so this summary is based on limited information.", "عدة حقول في الملف فارغة لذلك يعتمد هذا الملخص على معلومات محدودة.")
    if note:
        add("application_note", "low", "The candidate wrote a note with the application: read it yourself.", "كتب المرشح ملاحظة مع الطلب: اقرأها بنفسك.")
    if status_api in ("shortlisted", "interview", "accepted", "rejected"):
        add("already_decided", "low", f"This application already has a decision status ({status_api}) set by your team: check before changing it.", f"لهذا الطلب حالة قرار محددة من فريقك ({status_api}): تحقق قبل تغييرها.")
    if match["_city_differs"]:
        add("city_differs", "low", "The candidate's city differs from the vacancy's city.", "مدينة المرشح تختلف عن مدينة الوظيفة.")
    flags.sort(key=lambda f: SEVERITY_ORDER[f["severity"]])
    return flags


def _summary_text(c: dict, req_labels: List[str], lang: str) -> str:
    parts = []
    if c["headline"]:
        parts.append(c["headline"])
    parts.append(_t(lang, f"{c['yearsText']} of experience" if c["yearsText"] else "experience not stated", f"خبرة {c['yearsText']}" if c["yearsText"] else "الخبرة غير مذكورة"))
    if c["education"]:
        parts.append(c["education"])
    if c["city"]:
        parts.append(c["city"])
    total = len(req_labels)
    parts.append(_t(lang, f"lists {len(c['skills'])} skill{'s' if len(c['skills']) != 1 else ''}", f"يذكر {len(c['skills'])} مهارة"))
    if total:
        parts.append(_t(lang, f"covers {len(c['matchedSkills'])} of {total} required skills" + (f" ({', '.join(c['matchedSkills'][:4])})" if c["matchedSkills"] else ""),
                        f"يغطي {len(c['matchedSkills'])} من {total} مهارات مطلوبة" + (f" ({'، '.join(c['matchedSkills'][:4])})" if c["matchedSkills"] else "")))
    return "; ".join(parts) + "."


def analyze(company_id: int, job_id, lang: str, threshold: int = DEFAULT_THRESHOLD, shortlist_size: int = DEFAULT_SHORTLIST) -> dict:
    from app import db
    from services.customer import Customers, customer_jobs
    from services.job import Jobs
    from services.skills import Skills

    lang = "ar" if lang == "ar" else "en"
    base = {"type": "recruitment_assistant", "action": "analyze", "disclaimer": DISCLAIMER[lang]}
    try:
        job = db.session.get(Jobs, int(job_id))
    except (TypeError, ValueError):
        job = None
    if job is None or job.company_id != int(company_id):          # not yours and non-existent look identical
        return {**base, "status": "job_not_found"}
    req = load_requirements(job)
    li = 1 if lang == "ar" else 0
    job_info = {"id": job.id, "title": _clean(job.title, 120), "town": _clean(job.town, 60), "status": str(job.status or ""),
                "requirements": {"skills": [req.labels[k] for k in req.keys], "experience": _fmt_years(req.years, lang) if req.years else "",
                                 "education": EDU_NAMES[req.education][li] if req.education else ""}}

    rows = (db.session.query(customer_jobs.c.id, customer_jobs.c.status, customer_jobs.c.note, customer_jobs.c.timestamp, customer_jobs.c.type, customer_jobs.c.customer_id, customer_jobs.c.team_id)
            .filter(customer_jobs.c.job_id == job.id).order_by(customer_jobs.c.timestamp.desc()).limit(MAX_APPLICATIONS).all())
    individual = [r for r in rows if r.customer_id]
    team_apps = len(rows) - len(individual)
    by_uid = {c.user_id: c for c in Customers.query.filter(Customers.user_id.in_([r.customer_id for r in individual] or ["__none__"])).all()}
    skills_by: Dict[int, List[str]] = {}
    ids = [c.id for c in by_uid.values()]
    if ids:
        for cid, name in db.session.query(Skills.customer_id, Skills.skill_name).filter(Skills.customer_id.in_(ids)).all():
            if name:
                skills_by.setdefault(cid, []).append(_clean(name, 40))

    apps: List[dict] = []
    for r in individual:
        cust = by_uid.get(r.customer_id)
        status_api = _status_api(r.status)
        applied = r.timestamp.isoformat() if r.timestamp else None
        if cust is None or cust.deleted_at is not None or (cust.status or "active") not in ("active", "warned"):
            apps.append({"applicationId": r.id, "unavailable": True, "status": status_api, "appliedAt": applied, "score": None, "tier": "unavailable",
                         "summary": _t(lang, "This candidate's account is no longer available, so no profile information is shown.", "حساب هذا المرشح لم يعد متاحاً لذلك لا تُعرض أي معلومات من ملفه."),
                         "reviewFlags": [{"code": "account_unavailable", "severity": "high", "text": _t(lang, "Account unavailable: nothing could be summarised.", "الحساب غير متاح: لم يمكن تلخيص أي شيء.")}],
                         "suggested": False, "matchedSkills": [], "missingSkills": [], "relatedSkills": [], "skills": [], "factors": [], "reasons": [], "cautions": []})
            continue
        skills = skills_by.get(cust.id, [])
        m = score_candidate(req, cust, skills, lang, force=True)
        years_rng = parse_years(cust.years_of_skills)
        note = _clean(r.note, NOTE_MAX)
        town_city = req.cities
        from services.ai.job_recommendations import cities_in
        cand_cities = cities_in(str(cust.government or ""))
        meta = {"_skills": skills, "_cap": m.cap, "_years_text": _fmt_years(years_rng, lang) if years_rng else "", "_req_years": _fmt_years(req.years, lang) if req.years else "",
                "_city_differs": bool(town_city and cand_cities and not (town_city & cand_cities))}
        edu = " ".join(dict.fromkeys(x for x in (_clean(cust.educational_qualification, 60), _clean(cust.education_statue, 40)) if x))
        card = {
            "applicationId": r.id, "candidateId": cust.id, "unavailable": False,
            "name": _clean(cust.fullname, 60), "headline": _clean(cust.preferred_field_of_work, 80), "city": _clean(cust.government, 40),
            "yearsText": _clean(cust.years_of_skills, 40), "education": edu, "skills": skills[:20], "isVerified": bool(cust.is_verified),
            "status": status_api, "appliedAt": applied, "applicationType": str(r.type or "individual"), "note": note,
            "score": m.score, "matchedSkills": m.matched, "relatedSkills": m.related, "missingSkills": m.missing,
            "factors": m.factors, "scoreCap": m.cap, "reasons": m.reasons, "cautions": m.cautions,
        }
        card["reviewFlags"] = _flags(cust, req, {**meta, **{"cap": m.cap}}, note, status_api, lang)
        card["summary"] = _summary_text(card, [req.labels[k] for k in req.keys], lang)
        apps.append(card)

    threshold = max(0, min(100, int(threshold)))
    size = max(1, min(MAX_SHORTLIST, int(shortlist_size)))
    scored = [a for a in apps if a["score"] is not None]
    scored.sort(key=lambda a: (-a["score"], a["appliedAt"] or ""))
    nreq = len(req.keys)

    def coverage(a):
        return (len(a["matchedSkills"]) + 0.5 * len(a["relatedSkills"])) / nreq if nreq else 1.0

    def suggestible(a):
        # a suggestion needs a good overall score, at least half of the required skills, the stated minimum experience
        # (when it can be checked) and no high-priority review flag
        return a["score"] >= threshold and coverage(a) >= 0.5 and a["scoreCap"] is None and not any(f["severity"] == "high" for f in a["reviewFlags"])
    eligible = [a for a in scored if suggestible(a)]
    suggested_ids = [a["applicationId"] for a in eligible[:size]]
    for a in apps:
        a["suggested"] = a["applicationId"] in suggested_ids
        if a["score"] is None:
            continue
        a["tier"] = "suggested" if a["suggested"] else ("needs_review" if (a["score"] >= threshold and (a["scoreCap"] is not None or coverage(a) >= 0.5) or any(f["severity"] == "high" for f in a["reviewFlags"])) else "lower_match")
    apps.sort(key=lambda a: (-(a["score"] if a["score"] is not None else -1), a["appliedAt"] or ""))

    needs = sum(1 for a in apps if any(f["severity"] in ("high", "medium") for f in a["reviewFlags"]))
    return {**base, "status": "ok" if apps else "no_applications", "job": job_info, "applications": apps,
            "overview": {"total": len(rows), "summarised": len([a for a in apps if not a["unavailable"]]), "teamApplications": team_apps, "unavailable": sum(1 for a in apps if a["unavailable"]),
                         "suggested": len(suggested_ids), "needsReview": needs, "truncated": len(rows) >= MAX_APPLICATIONS},
            "shortlist": {"applicationIds": suggested_ids, "threshold": threshold, "size": size, "status": "suggestion",
                          "rule": _t(lang, f"Applicants with a match score of at least {threshold}, at least half of the required skills, the stated minimum experience and no high-priority review flag, best match first (up to {size}).",
                                     f"المتقدمون بدرجة تطابق {threshold} على الأقل وبنصف المهارات المطلوبة على الأقل والحد الأدنى للخبرة المذكورة وبدون ملاحظة مراجعة عالية الأولوية، الأفضل أولاً (حتى {size}).")},
            "criteria": criteria_payload(lang), "criteriaNote": RECO_NOTICE[lang],
            "employerControl": _t(lang, "Nothing was shortlisted, rejected, contacted or hired. Use the application screens to take any action.",
                                  "لم يتم ترشيح أو رفض أو مراسلة أو توظيف أي شخص. استخدم شاشات الطلبات لاتخاذ أي إجراء.")}


# ----------------------------------------------------------------- gateway
def handle(actor, message: Optional[str]) -> Tuple[str, dict]:
    lang = "ar" if getattr(actor, "language", "en") == "ar" else "en"
    bad = (_t(lang, "Invalid request.", "طلب غير صالح."), {"type": "recruitment_assistant", "status": "invalid_request", "disclaimer": DISCLAIMER[lang]})
    try:
        body = json.loads(message or "")
    except (TypeError, ValueError):
        body = None
    if not isinstance(body, dict):
        return bad
    if body.get("action") == "vacancies":
        return _t(lang, "Choose one of your vacancies.", "اختر إحدى وظائفك."), {"type": "recruitment_assistant", "action": "vacancies", "status": "ok", "vacancies": list_vacancies(int(actor.user_id)), "disclaimer": DISCLAIMER[lang]}
    if body.get("action") != "analyze":
        return bad
    try:
        threshold = int(body.get("threshold", DEFAULT_THRESHOLD))
        size = int(body.get("shortlistSize", DEFAULT_SHORTLIST))
        job_id = int(body.get("jobId"))
    except (TypeError, ValueError):
        return bad
    data = analyze(int(actor.user_id), job_id, lang, threshold, size)
    if data["status"] == "ok":
        text = _t(lang, f"{len(data['applications'])} application(s) summarised for “{data['job']['title']}”; {data['overview']['suggested']} suggested for your review. Nothing was shortlisted, rejected or contacted.",
                  f"تم تلخيص {len(data['applications'])} طلب لوظيفة «{data['job']['title']}»؛ {data['overview']['suggested']} مقترح لمراجعتك. لم يتم ترشيح أو رفض أو مراسلة أي أحد.")
    elif data["status"] == "no_applications":
        text = _t(lang, "This vacancy has no applications yet.", "لا توجد طلبات على هذه الوظيفة بعد.")
    else:
        text = _t(lang, "That vacancy was not found among your jobs.", "لم يتم العثور على هذه الوظيفة بين وظائفك.")
    return text, data


RECRUITMENT_ASSISTANT = "recruitment_assistant"


def _direct(actor, message):
    from services.ai.orchestrator import DirectAnswer
    try:
        text, data = handle(actor, message)
    except Exception:  # noqa: BLE001 - never fall through to the model, never log applicant data
        logger.exception("recruitment assistant failed")
        text = "The recruitment assistant is temporarily unavailable. / مساعد التوظيف غير متاح مؤقتاً."
        data = {"type": "recruitment_assistant", "status": "error"}
    return DirectAnswer(text=text, data=data, model="faeda-recruitment-assistant")


def register_recruitment_assistant(orchestrator) -> None:
    from services.ai.orchestrator import AIFeature
    orchestrator.register_feature(AIFeature(
        name=RECRUITMENT_ASSISTANT,
        description="Summaries, matching skills, review flags and a suggested shortlist for the applications to one of your vacancies (read-only; you decide)",
        system_prompt="The recruitment assistant is computed by the server from stored applications; the model is not used.",
        allowed_roles=frozenset({"company"}),
        tool_names=(),
        max_output_tokens=200,
        message_aware=True,
        direct_answer=_direct,
    ))
