# ==============================================================================
# AI usage log model. One row per AI request: who, which feature, outcome, token counts.
# Privacy: prompts, replies and tool data are NEVER stored here - metadata only.
# The same table backs the per-user rate limiter (see services/ai/usage.py).
# ==============================================================================
from datetime import datetime

from app import db


class AIUsageLog(db.Model):
    __tablename__ = 'ai_usage_log'
    __table_args__ = (
        db.Index('ix_ai_usage_actor_time', 'actor_role', 'actor_id', 'created_at'),
    )

    id = db.Column(db.Integer, primary_key=True)
    actor_role = db.Column(db.String(20), nullable=False)
    actor_id = db.Column(db.Integer, nullable=False)
    feature = db.Column(db.String(64), nullable=False)
    # pending | ok | error | refused | rate_limited | denied | invalid
    status = db.Column(db.String(20), nullable=False, default='pending')
    error_code = db.Column(db.String(64), nullable=True)
    model = db.Column(db.String(64), nullable=True)
    input_tokens = db.Column(db.Integer, default=0)
    output_tokens = db.Column(db.Integer, default=0)
    cache_read_tokens = db.Column(db.Integer, default=0)
    cache_creation_tokens = db.Column(db.Integer, default=0)
    tool_calls = db.Column(db.Integer, default=0)
    latency_ms = db.Column(db.Integer, nullable=True)
    provider_request_id = db.Column(db.String(80), nullable=True)
    created_at = db.Column(db.DateTime, default=datetime.utcnow, index=True)
