"""
Per-user AI rate limiting and usage logging, backed by the ai_usage_log table.

Using the database (not process memory) keeps limits correct across gunicorn workers
and restarts. A 'pending' row is inserted BEFORE the provider call to reserve the
slot, then finalised with the outcome. Only metadata is stored - never prompts,
replies or tool data.
"""
import logging
import math
from datetime import datetime, timedelta
from typing import Optional

from services.ai.config import AIConfig
from services.ai.errors import AIRateLimitExceeded

logger = logging.getLogger("faeda.ai.usage")

# Requests rejected before reaching the provider do not consume quota.
_NOT_COUNTED = ("rate_limited", "denied", "invalid")


def _db():
    from app import db
    from services.ai_usage import AIUsageLog
    return db, AIUsageLog


def _window_check(AIUsageLog, role: str, user_id: int, window: timedelta, limit: int, now: datetime):
    since = now - window
    base = AIUsageLog.query.filter(
        AIUsageLog.actor_role == role,
        AIUsageLog.actor_id == user_id,
        AIUsageLog.created_at >= since,
        ~AIUsageLog.status.in_(_NOT_COUNTED),
    )
    if base.count() < limit:
        return None
    oldest = base.order_by(AIUsageLog.created_at.asc()).first()
    wait = (oldest.created_at + window - now).total_seconds() if oldest else window.total_seconds()
    return max(1, math.ceil(wait))


def enforce_rate_limit(role: str, user_id: int, cfg: AIConfig) -> None:
    """Raise AIRateLimitExceeded if the user is over the per-minute or per-day quota."""
    _, AIUsageLog = _db()
    now = datetime.utcnow()
    for window, limit in ((timedelta(minutes=1), cfg.user_limit_per_minute),
                          (timedelta(days=1), cfg.user_limit_per_day)):
        retry = _window_check(AIUsageLog, role, user_id, window, limit, now)
        if retry is not None:
            raise AIRateLimitExceeded(retry_after=retry)


def begin_request(role: str, user_id: int, feature: str) -> Optional[int]:
    """Reserve a quota slot. Returns the row id (or None if logging itself failed)."""
    db, AIUsageLog = _db()
    try:
        row = AIUsageLog(actor_role=role, actor_id=user_id, feature=feature, status="pending")
        db.session.add(row)
        db.session.commit()
        return row.id
    except Exception:  # noqa: BLE001 - logging must never break the request
        db.session.rollback()
        logger.exception("Could not reserve AI usage slot")
        return None


def finish_request(
    row_id: Optional[int], *, status: str, error_code: Optional[str] = None,
    model: Optional[str] = None, usage=None, tool_calls: int = 0,
    latency_ms: Optional[int] = None, provider_request_id: Optional[str] = None,
) -> None:
    if row_id is None:
        return
    db, AIUsageLog = _db()
    try:
        row = db.session.get(AIUsageLog, row_id)
        if row is None:
            return
        row.status = status
        row.error_code = error_code
        row.model = model
        row.tool_calls = tool_calls
        row.latency_ms = latency_ms
        row.provider_request_id = provider_request_id
        if usage is not None:
            row.input_tokens = usage.input_tokens
            row.output_tokens = usage.output_tokens
            row.cache_read_tokens = usage.cache_read_tokens
            row.cache_creation_tokens = usage.cache_creation_tokens
        db.session.commit()
    except Exception:  # noqa: BLE001
        db.session.rollback()
        logger.exception("Could not finalise AI usage row")


def log_rejected(role: str, user_id: int, feature: str, status: str, error_code: str) -> None:
    """Record a request refused before the provider (denied / invalid / rate_limited)."""
    row_id = begin_request(role, user_id, feature)
    finish_request(row_id, status=status, error_code=error_code)
