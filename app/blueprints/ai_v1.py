# ==============================================================================
# FAEDA AI gateway (REST v1)
#   GET  /api/v1/ai/status  -> features available to the signed-in role + limits
#   POST /api/v1/ai/run     -> run a registered AI feature
# Authentication reuses the existing session / signed Bearer token system. The actor
# (role + id) is ALWAYS derived server-side and verified against the database; nothing
# identity-related is ever read from the request body.
# The legacy Groq chatbot (/api/chat in chat.py) is intentionally left untouched.
# ==============================================================================
import logging

from flask import Blueprint, jsonify, request, session

from app import db
from services.ai.config import load_ai_config
from services.ai.errors import AIAuthenticationRequired, AIError, AIValidationError
from services.ai.runtime import get_orchestrator
from services.ai.tools import AIActor
from services.auth_token import decode_auth_token
from services.rate_limiter import limiter

logger = logging.getLogger("faeda.ai.api")

ai_v1_bp = Blueprint("ai_v1", __name__)

_LANGUAGES = ("ar", "en", "hi")


def _bearer_token() -> str:
    header = request.headers.get("Authorization", "").strip()
    return header[7:].strip() if header.startswith("Bearer ") else ""


def _lookup(role: str):
    """Return the verified, active account row for `role` from the session, or None."""
    from services.admin import Admin
    from services.company import Company
    from services.customer import Customers
    from services.university import University

    try:
        if role == "candidate" and session.get("session_customer") and session.get("user_id"):
            row = db.session.get(Customers, int(session["user_id"]))
            ok = row and row.deleted_at is None and (row.status or "active") in ("active", "warned")
            return (row.id, "candidate") if ok else None
        if role == "company" and session.get("session_company") and session.get("company_id"):
            row = db.session.get(Company, int(session["company_id"]))
            ok = row and row.deleted_at is None and (row.status or "active") == "active"
            return (row.id, "company") if ok else None
        if role == "university" and session.get("session_university") and session.get("university_id"):
            row = db.session.get(University, int(session["university_id"]))
            ok = row and (row.status or "active") == "active"
            return (row.id, "university") if ok else None
        if role == "admin" and session.get("admin_id"):
            row = db.session.get(Admin, int(session["admin_id"]))
            ok = row and row.is_active is not False
            return (row.id, "admin") if ok else None
    except (TypeError, ValueError):
        return None
    return None


def resolve_actor(language: str = "en") -> AIActor:
    """Authenticate the caller or raise AIAuthenticationRequired."""
    token = _bearer_token()
    # Dev-only demo tokens must never be able to spend real AI credit.
    if token.startswith("demo-") or token == "demo-token":
        raise AIAuthenticationRequired()

    payload = decode_auth_token(token) if token else None
    wanted = payload.get("role") if isinstance(payload, dict) else None
    order = [wanted] if wanted in ("candidate", "company", "university", "admin") else [
        "candidate", "company", "university", "admin"]
    for role in order:
        found = _lookup(role)
        if found:
            return AIActor(role=found[1], user_id=found[0], language=language)
    raise AIAuthenticationRequired()


def _error_response(exc: AIError):
    # The accurate wait time is the JSON field `retry_after_seconds`. We do not set a
    # Retry-After header: Flask-Limiter (enabled app-wide) overwrites it with its own window.
    response = jsonify(exc.to_payload())
    response.status_code = exc.http_status
    return response


def _language(value) -> str:
    return value if value in _LANGUAGES else "en"


@ai_v1_bp.route("/api/v1/ai/status", methods=["GET"])
@limiter.limit(lambda: load_ai_config().route_limit)
def ai_status():
    try:
        actor = resolve_actor(_language(request.args.get("language")))
        orchestrator = get_orchestrator()
        cfg = load_ai_config()
        return jsonify({
            "success": True,
            "enabled": orchestrator.is_enabled(),
            "configured": orchestrator.claude.is_configured,
            "role": actor.role,
            "features": [
                {"name": f.name, "description": f.description}
                for f in orchestrator.features_for(actor.role)
            ],
            "limits": {
                "per_minute": cfg.user_limit_per_minute,
                "per_day": cfg.user_limit_per_day,
                "max_message_chars": cfg.max_message_chars,
            },
        })
    except AIError as exc:
        return _error_response(exc)


@ai_v1_bp.route("/api/v1/ai/run", methods=["POST"])
@limiter.limit(lambda: load_ai_config().route_limit)
def ai_run():
    try:
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            raise AIValidationError("A JSON body is required.")
        actor = resolve_actor(_language(body.get("language")))
        result = get_orchestrator().run(
            body.get("feature"), actor, body.get("message"), body.get("history"),
        )
        return jsonify({
            "success": True,
            "feature": result.feature,
            "reply": result.text,
            "truncated": result.truncated,
            "usage": {
                "input_tokens": result.usage.input_tokens,
                "output_tokens": result.usage.output_tokens,
            },
        })
    except AIError as exc:
        return _error_response(exc)
    except Exception:  # noqa: BLE001 - never leak internals from the AI gateway
        logger.exception("Unhandled error in /api/v1/ai/run")
        return _error_response(AIError())
