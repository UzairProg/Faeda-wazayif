"""
Live, read-only FAEDA data for the AI Career Assistant.

The assistant is given a SMALL summary of the signed-in user's own FAEDA data so it can
answer "which jobs fit me?", "what is the status of my applications?" or "how many
applicants do my jobs have?" from real records instead of guessing.

Security model
* Scope comes ONLY from the server-verified AIActor (role + id). Nothing in the request
  body can change whose data is read, so a candidate can never see another candidate's
  data and a company only ever sees its own jobs.
* Candidates see: their own profile completeness/skills/field, their own applications,
  and PUBLIC approved job listings. Companies see: their own jobs and applicant COUNTS.
  No other person's name, e-mail, phone or CV is ever included.
* Every value is redacted (e-mails/phones), stripped of newlines and length-capped, and
  the block is labelled as data, not instructions.
* Any database problem degrades to "data unavailable"; it never breaks the chat.

A deterministic summary (rather than model-driven tool calls) is used on purpose: the
self-hosted 4B model answers far more reliably and faster with the facts already present.
"""
import logging
from typing import Iterable, List, Optional

from services.ai.privacy import redact_text
from services.ai.tools import AIActor

logger = logging.getLogger("faeda.ai.context")

MAX_JOBS = 5
MAX_APPLICATIONS = 5
MAX_COMPANY_JOBS = 8
_FIELD_CAP = 80


def _clean(value, cap: int = _FIELD_CAP) -> str:
    """One safe line: no newlines, no e-mails/phones, bounded length."""
    if value is None:
        return ""
    text = " ".join(str(value).split())
    text = redact_text(text)
    return text if len(text) <= cap else text[: cap - 1] + "…"


def _salary(job) -> str:
    lo, hi = getattr(job, "salary_min", None), getattr(job, "salary_max", None)
    if lo and hi:
        return f", salary {lo}-{hi} SAR"
    if lo or hi:
        return f", salary from {lo or hi} SAR"
    return ""


def _job_line(job, company_name: str) -> str:
    parts = [f"- [job {job.id}] {_clean(job.title)}"]
    if company_name:
        parts.append(f" at {_clean(company_name, 60)}")
    details = ", ".join(p for p in (_clean(job.town, 40), _clean(job.job_type, 40)) if p)
    if details:
        parts.append(f" ({details}{_salary(job)})")
    elif _salary(job):
        parts.append(f" ({_salary(job)[2:]})")
    parts.append(f" - page /jobs/{job.id}")
    return "".join(parts)


# ---------------------------------------------------------------- candidate
def _candidate_block(customer_id: int) -> str:
    from app import db
    from services.company import Company
    from services.customer import Customers, customer_jobs, customer_saved_jobs
    from services.job import Jobs
    from services.skills import Skills

    cust = db.session.get(Customers, int(customer_id))
    if cust is None:
        return "No profile record was found for this account."

    skills: List[str] = [
        _clean(s.skill_name, 40) for s in Skills.query.filter_by(customer_id=cust.id).limit(15).all()
    ]
    checks = {
        "preferred field": bool(cust.preferred_field_of_work),
        "skills": bool(skills),
        "experience": bool(cust.years_of_skills),
        "education": bool(cust.educational_qualification or cust.education_statue),
        "about/summary": bool(cust.about),
        "CV": bool(cust.cv or cust.resume_text),
        "work type": bool(cust.work_type),
        "languages": bool(cust.languages_json),
    }
    done = sum(checks.values())
    missing = [k for k, ok in checks.items() if not ok]

    lines = ["PROFILE (the user's own):"]
    lines.append(f"- Preferred field: {_clean(cust.preferred_field_of_work) or 'not set'}")
    lines.append(f"- Experience: {_clean(cust.years_of_skills, 40) or 'not set'}")
    lines.append(f"- Education: {_clean(cust.educational_qualification or cust.education_statue) or 'not set'}")
    lines.append(f"- Work type: {_clean(cust.work_type, 40) or 'not set'}")
    lines.append(f"- Skills: {', '.join(skills) if skills else 'none added'}")
    lines.append(f"- CV uploaded: {'yes' if checks['CV'] else 'no'}")
    lines.append(f"- Profile completeness: {round(100 * done / len(checks))}%"
                 + (f" (missing: {', '.join(missing)})" if missing else ""))

    # Applications are keyed by the customer's string user_id in customer_jobs.
    rows = (
        db.session.query(Jobs, customer_jobs.c.status, customer_jobs.c.timestamp)
        .join(customer_jobs, customer_jobs.c.job_id == Jobs.id)
        .filter(customer_jobs.c.customer_id == cust.user_id)
        .order_by(customer_jobs.c.timestamp.desc())
        .all()
    )
    lines.append(f"APPLICATIONS (the user's own): {len(rows)} total")
    for job, status, _ts in rows[:MAX_APPLICATIONS]:
        lines.append(f"- [job {job.id}] {_clean(job.title)} - status: {_clean(status, 40) or 'submitted'}")

    saved = db.session.query(customer_saved_jobs).filter(customer_saved_jobs.c.customer_id == cust.id).count()
    lines.append(f"SAVED JOBS: {saved}")

    # Public, approved listings - preferably matching the user's field or skills.
    applied_ids = {job.id for job, _s, _t in rows}
    base = Jobs.query.filter(Jobs.status == "approved")
    if applied_ids:
        base = base.filter(~Jobs.id.in_(applied_ids))
    terms = [t for t in [cust.preferred_field_of_work, *skills[:5]] if t and len(t) >= 2]
    matched: list = []
    if terms:
        conds = []
        for term in terms[:6]:
            like = f"%{term.strip()}%"
            conds += [Jobs.title.ilike(like), Jobs.specialization.ilike(like),
                      Jobs.category.ilike(like), Jobs.required_skills.ilike(like)]
        matched = base.filter(db.or_(*conds)).order_by(Jobs.date_posted.desc()).limit(MAX_JOBS).all()
    label = "OPEN JOBS MATCHING THE USER'S FIELD/SKILLS (public listings):"
    jobs = matched
    if not jobs:
        jobs = base.order_by(Jobs.date_posted.desc()).limit(MAX_JOBS).all()
        label = "LATEST OPEN JOBS ON FAEDA (public listings, not personalised):"
    names = _company_names(c.company_id for c in jobs)
    lines.append(label if jobs else "OPEN JOBS: none are listed right now.")
    lines += [_job_line(j, names.get(j.company_id, "")) for j in jobs]
    return "\n".join(lines)


def _company_names(ids: Iterable[int]) -> dict:
    from services.company import Company
    ids = {i for i in ids if i}
    if not ids:
        return {}
    rows = Company.query.with_entities(Company.id, Company.company_english_name, Company.company_arabic_name) \
        .filter(Company.id.in_(ids)).all()
    return {r[0]: (r[1] or r[2] or "") for r in rows}


# ---------------------------------------------------------------- company
def _company_block(company_id: int) -> str:
    from app import db
    from sqlalchemy import func
    from services.company import Company
    from services.customer import customer_jobs
    from services.job import Jobs

    comp = db.session.get(Company, int(company_id))
    if comp is None:
        return "No company record was found for this account."

    jobs = Jobs.query.filter_by(company_id=comp.id).order_by(Jobs.date_posted.desc()).all()
    by_status: dict = {}
    for j in jobs:
        by_status[j.status or "pending"] = by_status.get(j.status or "pending", 0) + 1

    counts = dict(
        db.session.query(customer_jobs.c.job_id, func.count())
        .filter(customer_jobs.c.job_id.in_([j.id for j in jobs] or [-1]))
        .group_by(customer_jobs.c.job_id).all()
    )
    statuses = (
        db.session.query(customer_jobs.c.status, func.count())
        .filter(customer_jobs.c.job_id.in_([j.id for j in jobs] or [-1]))
        .group_by(customer_jobs.c.status).all()
    )

    lines = ["COMPANY (the user's own organisation):"]
    lines.append(f"- Name on FAEDA: {_clean(comp.company_english_name or comp.company_arabic_name, 60) or 'not set'}")
    lines.append(f"- Field: {_clean(comp.company_field, 60) or 'not set'}; size: {_clean(comp.company_size, 30) or 'not set'}")
    about = _clean(comp.about_company_english or comp.about_company_arabic, 300)
    lines.append(f"- Company description: {about}" if about else
                 "- Company description: none on file (do not describe what the company does)")
    lines.append(f"JOBS POSTED: {len(jobs)} total"
                 + (" (" + ", ".join(f"{k}: {v}" for k, v in sorted(by_status.items())) + ")" if by_status else ""))
    for j in jobs[:MAX_COMPANY_JOBS]:
        lines.append(f"- [job {j.id}] {_clean(j.title)} - status: {_clean(j.status, 20) or 'pending'}, "
                     f"applicants: {counts.get(j.id, 0)}")
    total = sum(counts.values())
    lines.append(f"APPLICANTS ACROSS ALL JOBS: {total}"
                 + (" (" + ", ".join(f"{_clean(s, 30) or 'new'}: {n}" for s, n in statuses) + ")" if statuses else ""))
    lines.append("Applicant identities are not shown here; they are reviewed in the Applications Pipeline page.")
    return "\n".join(lines)


# ---------------------------------------------------------------- entry point
def build_user_context(actor: AIActor, message: Optional[str] = None) -> Optional[str]:
    """Return the role-scoped data block for `actor`, or a short 'unavailable' note.

    `message` is accepted for future use; job searches are answered directly by services.ai.job_search.
    """
    try:
        if actor.role == "candidate":
            body = _candidate_block(actor.user_id)
        elif actor.role == "company":
            body = _company_block(actor.user_id)
        else:
            return None
    except Exception:  # noqa: BLE001 - data problems must never break the chat
        logger.exception("Could not build AI user context role=%s", actor.role)
        return "Live FAEDA data is temporarily unavailable; answer generally and say so if asked about the user's data."
    return body
