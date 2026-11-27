"""
AI configuration, read from backend environment variables only.

AI_PROVIDER selects the model backend:
  ollama     (default) a self-hosted open-weight model served by Ollama - no API key
  anthropic  the optional hosted Claude fallback (needs ANTHROPIC_API_KEY)

Secrets live ONLY in the server environment (.env). They are never sent to the
frontend, never included in error messages, and excluded from this dataclass' repr.
"""
import os
from dataclasses import dataclass, field
from typing import Mapping, Optional
from urllib.parse import urlsplit

DEFAULT_MODEL = "claude-opus-5-5"
PROVIDERS = ("ollama", "anthropic")
DEFAULT_PROVIDER = "ollama"
DEFAULT_LOCAL_MODEL = "qwen3:4b-instruct"
DEFAULT_LOCAL_URL = "http://127.0.0.1:11434"
_LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1"}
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
    provider: str = DEFAULT_PROVIDER
    local_base_url: str = DEFAULT_LOCAL_URL
    local_model: str = DEFAULT_LOCAL_MODEL
    local_timeout_seconds: float = 170.0
    local_connect_timeout_seconds: float = 5.0
    local_num_ctx: int = 4096
    local_temperature: float = 0.4
    local_keep_alive: str = "30m"
    local_max_concurrency: int = 2
    local_queue_wait_seconds: float = 5.0
    local_auth_token: str = field(default="", repr=False)
    # Ollama "think" switch: False (default) = non-thinking inference; None ("auto") = model default.
    # NOTE: thinking-only builds (e.g. qwen3:4b) must be set to auto, with False
    # they then print their reasoning as the answer.
    local_think: Optional[bool] = False

    @property
    def configured(self) -> bool:
        if self.provider == "ollama":
            return bool(self.local_base_url and self.local_model)
        return bool(self.api_key)


def _local_url(raw: str, allow_remote: bool) -> str:
    """Validate the Ollama endpoint. Returns "" (= not configured) when it is unsafe.

    Only http(s) URLs without embedded credentials are accepted, and by default only
    loopback hosts: the model server must not be pointed at (or exposed on) a network
    address by accident. Set LOCAL_AI_ALLOW_REMOTE_HOST=true for a private GPU box.
    """
    raw = (raw or "").strip() or DEFAULT_LOCAL_URL
    try:
        parts = urlsplit(raw)
        host = (parts.hostname or "").lower()
        if parts.scheme not in ("http", "https") or not host or parts.username or parts.password:
            return ""
        parts.port  # noqa: B018 - raises ValueError on a malformed port
    except ValueError:
        return ""
    if host not in _LOOPBACK_HOSTS and not allow_remote:
        return ""
    return raw.rstrip("/")


_OLLAMA_NAMES = {  # canonical OLLAMA_* name -> older LOCAL_AI_* alias
    "OLLAMA_BASE_URL": "LOCAL_AI_BASE_URL", "OLLAMA_MODEL": "LOCAL_AI_MODEL",
    "OLLAMA_TIMEOUT_SECONDS": "LOCAL_AI_TIMEOUT_SECONDS",
    "OLLAMA_CONNECT_TIMEOUT_SECONDS": "LOCAL_AI_CONNECT_TIMEOUT_SECONDS",
    "OLLAMA_NUM_CTX": "LOCAL_AI_NUM_CTX", "OLLAMA_TEMPERATURE": "LOCAL_AI_TEMPERATURE",
    "OLLAMA_KEEP_ALIVE": "LOCAL_AI_KEEP_ALIVE", "OLLAMA_MAX_CONCURRENCY": "LOCAL_AI_MAX_CONCURRENCY",
    "OLLAMA_QUEUE_WAIT_SECONDS": "LOCAL_AI_QUEUE_WAIT_SECONDS", "OLLAMA_AUTH_TOKEN": "LOCAL_AI_AUTH_TOKEN",
    "OLLAMA_ALLOW_REMOTE_HOST": "LOCAL_AI_ALLOW_REMOTE_HOST", "OLLAMA_THINK": "LOCAL_AI_THINK",
}


def _with_ollama_names(env: Mapping[str, str]) -> dict:
    out = dict(env)
    for new, old in _OLLAMA_NAMES.items():
        if not str(out.get(new, "")).strip() and str(out.get(old, "")).strip():
            out[new] = out[old]
    return out


def load_ai_config(env: Optional[Mapping[str, str]] = None) -> AIConfig:
    """Build the config from the environment on every call (so tests/ops changes apply)."""
    env = os.environ if env is None else env
    env = _with_ollama_names(env)
    key = str(env.get("ANTHROPIC_API_KEY", "")).strip()
    if key.lower() in _PLACEHOLDER_KEYS:
        key = ""
    effort = str(env.get("ANTHROPIC_EFFORT", "")).strip().lower() or None
    if effort not in (None, "low", "medium", "high", "xhigh", "max"):
        effort = None
    provider = str(env.get("AI_PROVIDER", "")).strip().lower()
    if provider == "local":  # accepted alias for the self-hosted Ollama provider
        provider = "ollama"
    if provider not in PROVIDERS:
        provider = DEFAULT_PROVIDER
    think_raw = str(env.get("OLLAMA_THINK", "false")).strip().lower()
    allow_remote = str(env.get("OLLAMA_ALLOW_REMOTE_HOST", "false")).strip().lower() in _TRUE
    return AIConfig(
        provider=provider,
        local_base_url=_local_url(env.get("OLLAMA_BASE_URL", ""), allow_remote),
        local_model=str(env.get("OLLAMA_MODEL", "")).strip() or DEFAULT_LOCAL_MODEL,
        local_timeout_seconds=_float(env, "OLLAMA_TIMEOUT_SECONDS", 170.0, 5.0, 900.0),
        local_connect_timeout_seconds=_float(env, "OLLAMA_CONNECT_TIMEOUT_SECONDS", 5.0, 1.0, 60.0),
        local_num_ctx=_int(env, "OLLAMA_NUM_CTX", 4096, 1024, 32768),
        local_temperature=_float(env, "OLLAMA_TEMPERATURE", 0.4, 0.0, 1.5),
        local_keep_alive=str(env.get("OLLAMA_KEEP_ALIVE", "")).strip() or "30m",
        local_max_concurrency=_int(env, "OLLAMA_MAX_CONCURRENCY", 2, 1, 16),
        local_queue_wait_seconds=_float(env, "OLLAMA_QUEUE_WAIT_SECONDS", 5.0, 0.0, 120.0),
        local_think=think_raw in _TRUE if think_raw in _TRUE | {"false", "0", "no", "off"} else None,
        local_auth_token=str(env.get("OLLAMA_AUTH_TOKEN", "")).strip(),
        enabled=str(env.get("AI_ENABLED", "true")).strip().lower() in _TRUE,
        api_key=key,
        model=str(env.get("ANTHROPIC_MODEL", "")).strip() or DEFAULT_MODEL,
        timeout_seconds=_float(env, "ANTHROPIC_TIMEOUT_SECONDS", 60.0, 5.0, 600.0),
        max_retries=_int(env, "ANTHROPIC_MAX_RETRIES", 2, 0, 5),
        # Local laptop model: bounded answers so replies finish in seconds (chat stops early on its
        # own; ~1000 leaves room for a full job description).
        max_output_tokens=_int(env, "AI_MAX_OUTPUT_TOKENS", 1000 if provider == "ollama" else 4096, 256, 16000),
        effort=effort,
        refusal_fallback=str(env.get("ANTHROPIC_REFUSAL_FALLBACK", "true")).strip().lower() in _TRUE,
        max_message_chars=_int(env, "AI_MAX_MESSAGE_CHARS", 8000, 50, 20000),
        max_history_messages=_int(env, "AI_MAX_HISTORY_MESSAGES", 10, 0, 50),
        max_tool_iterations=_int(env, "AI_MAX_TOOL_ITERATIONS", 5, 1, 15),
        max_tool_result_chars=_int(env, "AI_MAX_TOOL_RESULT_CHARS", 8000, 500, 50000),
        user_limit_per_minute=_int(env, "AI_USER_LIMIT_PER_MINUTE", 6, 1, 600),
        user_limit_per_day=_int(env, "AI_USER_LIMIT_PER_DAY", 100, 1, 100000),
        route_limit=str(env.get("AI_ROUTE_RATE_LIMIT", "")).strip() or "30 per minute",
    )
