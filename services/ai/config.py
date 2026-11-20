"""
AI configuration, read from backend environment variables only.

The API key lives ONLY in the server environment (.env). It is never sent to the
frontend, never included in error messages, and excluded from this dataclass' repr.
"""
import os
from dataclasses import dataclass, field
from typing import Mapping, Optional

DEFAULT_MODEL = "claude-opus-5-5"
_PLACEHOLDER_KEYS = {"", "your_anthropic_api_key_here", "your_api_key", "changeme"}
_TRUE = {"1", "true", "yes", "on"}


def _int(env: Mapping[str, str], key: str, default: int, lo: int, hi: int) -> int:
    """Read an int env var, falling back to `default` when missing/invalid, clamped to [lo, hi]."""
    try:
        value = int(str(env.get(key, "")).strip())
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, value))


def _float(env: Mapping[str, str], key: str, default: float, lo: float, hi: float) -> float:
    try:
        value = float(str(env.get(key, "")).strip())
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, value))


@dataclass(frozen=True)
class AIConfig:
    enabled: bool
    api_key: str = field(repr=False)
    model: str
    timeout_seconds: float
    max_retries: int
    max_output_tokens: int
    effort: Optional[str]
    refusal_fallback: bool
    max_message_chars: int
    max_history_messages: int
    max_tool_iterations: int
    max_tool_result_chars: int
    user_limit_per_minute: int
    user_limit_per_day: int
    route_limit: str

    @property
    def configured(self) -> bool:
        return bool(self.api_key)


def load_ai_config(env: Optional[Mapping[str, str]] = None) -> AIConfig:
    """Build the config from the environment on every call (so tests/ops changes apply)."""
    env = os.environ if env is None else env
    key = str(env.get("ANTHROPIC_API_KEY", "")).strip()
    if key.lower() in _PLACEHOLDER_KEYS:
        key = ""
    effort = str(env.get("ANTHROPIC_EFFORT", "")).strip().lower() or None
    if effort not in (None, "low", "medium", "high", "xhigh", "max"):
        effort = None
    return AIConfig(
        enabled=str(env.get("AI_ENABLED", "true")).strip().lower() in _TRUE,
        api_key=key,
        model=str(env.get("ANTHROPIC_MODEL", "")).strip() or DEFAULT_MODEL,
        timeout_seconds=_float(env, "ANTHROPIC_TIMEOUT_SECONDS", 60.0, 5.0, 600.0),
        max_retries=_int(env, "ANTHROPIC_MAX_RETRIES", 2, 0, 5),
        max_output_tokens=_int(env, "AI_MAX_OUTPUT_TOKENS", 4096, 256, 16000),
        effort=effort,
        refusal_fallback=str(env.get("ANTHROPIC_REFUSAL_FALLBACK", "true")).strip().lower() in _TRUE,
        max_message_chars=_int(env, "AI_MAX_MESSAGE_CHARS", 4000, 50, 20000),
        max_history_messages=_int(env, "AI_MAX_HISTORY_MESSAGES", 10, 0, 50),
        max_tool_iterations=_int(env, "AI_MAX_TOOL_ITERATIONS", 5, 1, 15),
        max_tool_result_chars=_int(env, "AI_MAX_TOOL_RESULT_CHARS", 8000, 500, 50000),
        user_limit_per_minute=_int(env, "AI_USER_LIMIT_PER_MINUTE", 6, 1, 600),
        user_limit_per_day=_int(env, "AI_USER_LIMIT_PER_DAY", 100, 1, 100000),
        route_limit=str(env.get("AI_ROUTE_RATE_LIMIT", "")).strip() or "30 per minute",
    )
