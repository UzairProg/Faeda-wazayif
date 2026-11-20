"""
Claude service: the single place that talks to the Anthropic SDK.

* Model, timeout, retries and token limits come from AIConfig (env-driven).
* Provider failures are mapped to typed AIError subclasses with SAFE messages;
  raw SDK text, request bodies and the API key are only ever logged by type/status.
* Sampling params (temperature/top_p/top_k) and thinking budgets are NOT sent:
  current Claude models reject them. Thinking behaviour is the model default;
  depth is tuned with the optional ANTHROPIC_EFFORT setting.
"""
import logging
from dataclasses import dataclass, field
from typing import Any, List, Optional

from services.ai.config import AIConfig, load_ai_config
from services.ai.errors import (
    AINotConfiguredError, AIProviderBusy, AIProviderError, AIProviderTimeout, AIRefusalError,
)

logger = logging.getLogger("faeda.ai.claude")

# Models that accept the server-side refusal `fallbacks` parameter.
_FALLBACK_MODELS = {
    "claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5",
}
_FALLBACK_BETA = "server-side-fallback-2026-07-01"


@dataclass
class ToolUse:
    id: str
    name: str
    input: dict


@dataclass
class ClaudeUsage:
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_creation_tokens: int = 0

    def add(self, other: "ClaudeUsage") -> None:
        self.input_tokens += other.input_tokens
        self.output_tokens += other.output_tokens
        self.cache_read_tokens += other.cache_read_tokens
        self.cache_creation_tokens += other.cache_creation_tokens


@dataclass
class ClaudeResult:
    text: str
    stop_reason: Optional[str]
    usage: ClaudeUsage
    model: str
    request_id: Optional[str] = None
    tool_uses: List[ToolUse] = field(default_factory=list)
    # Raw content blocks, passed back unchanged when continuing a tool-use turn.
    assistant_content: Any = None


def _retry_after(exc: Exception) -> Optional[int]:
    try:
        return max(1, int(float(exc.response.headers.get("retry-after", ""))))
    except Exception:
        return None


class ClaudeService:
    """Thin, injectable wrapper around the Anthropic Messages API."""

    def __init__(self, config: Optional[AIConfig] = None, client: Any = None):
        self._config = config
        self._client = client

    @property
    def config(self) -> AIConfig:
        return self._config or load_ai_config()

    @property
    def is_configured(self) -> bool:
        return self._client is not None or self.config.configured

    def _get_client(self) -> Any:
        if self._client is not None:
            return self._client
        cfg = self.config
        if not cfg.configured:
            raise AINotConfiguredError()
        import anthropic  # imported lazily so the app boots without the SDK/key

        self._client = anthropic.Anthropic(
            api_key=cfg.api_key,
            timeout=cfg.timeout_seconds,
            max_retries=cfg.max_retries,
        )
        return self._client

    def complete(
        self,
        *,
        system: str,
        messages: list,
        tools: Optional[list] = None,
        max_tokens: Optional[int] = None,
    ) -> ClaudeResult:
        """Run one Messages API call. Raises a typed AIError on any provider problem."""
        import anthropic

        cfg = self.config
        client = self._get_client()
        kwargs = {
            "model": cfg.model,
            "max_tokens": min(max_tokens or cfg.max_output_tokens, cfg.max_output_tokens),
            "system": system,
            "messages": messages,
        }
        if tools:
            kwargs["tools"] = tools
        if cfg.effort:
            kwargs["output_config"] = {"effort": cfg.effort}

        try:
            if cfg.refusal_fallback and cfg.model in _FALLBACK_MODELS:
                response = client.beta.messages.create(
                    betas=[_FALLBACK_BETA], fallbacks="default", **kwargs
                )
            else:
                response = client.messages.create(**kwargs)
        except anthropic.APITimeoutError as exc:  # must precede APIConnectionError (subclass)
            self._log_failure("timeout", exc)
            raise AIProviderTimeout() from None
        except anthropic.APIConnectionError as exc:
            self._log_failure("connection", exc)
            raise AIProviderError() from None
        except anthropic.RateLimitError as exc:
            self._log_failure("provider_rate_limit", exc)
            raise AIProviderBusy(retry_after=_retry_after(exc)) from None
        except (anthropic.AuthenticationError, anthropic.PermissionDeniedError) as exc:
            # Misconfigured/revoked key: an operator problem, never shown to the user.
            self._log_failure("provider_auth", exc, level=logging.ERROR)
            raise AIProviderError() from None
        except anthropic.APIStatusError as exc:
            busy = exc.status_code in (429, 529)
            self._log_failure(f"http_{exc.status_code}", exc, level=logging.ERROR if not busy else logging.WARNING)
            if busy:
                raise AIProviderBusy(retry_after=_retry_after(exc)) from None
            raise AIProviderError() from None

        return self._normalize(response, cfg)

    @staticmethod
    def _log_failure(kind: str, exc: Exception, level: int = logging.WARNING) -> None:
        # Type, status and request id only: never the message body or credentials.
        logger.log(
            level,
            "Claude call failed kind=%s type=%s status=%s request_id=%s",
            kind, type(exc).__name__, getattr(exc, "status_code", None), getattr(exc, "request_id", None),
        )

    @staticmethod
    def _normalize(response: Any, cfg: AIConfig) -> ClaudeResult:
        stop_reason = getattr(response, "stop_reason", None)
        if stop_reason == "refusal":
            logger.warning("Claude refused request request_id=%s", getattr(response, "_request_id", None))
            raise AIRefusalError()

        text_parts, tool_uses = [], []
        for block in getattr(response, "content", None) or []:
            btype = getattr(block, "type", None)
            if btype == "text":
                text_parts.append(getattr(block, "text", "") or "")
            elif btype == "tool_use":
                tool_uses.append(ToolUse(
                    id=block.id, name=block.name,
                    input=block.input if isinstance(block.input, dict) else {},
                ))

        u = getattr(response, "usage", None)
        usage = ClaudeUsage(
            input_tokens=int(getattr(u, "input_tokens", 0) or 0),
            output_tokens=int(getattr(u, "output_tokens", 0) or 0),
            cache_read_tokens=int(getattr(u, "cache_read_input_tokens", 0) or 0),
            cache_creation_tokens=int(getattr(u, "cache_creation_input_tokens", 0) or 0),
        )
        return ClaudeResult(
            text="".join(text_parts).strip(),
            stop_reason=stop_reason,
            usage=usage,
            model=str(getattr(response, "model", None) or cfg.model),
            request_id=getattr(response, "_request_id", None),
            tool_uses=tool_uses,
            assistant_content=getattr(response, "content", None),
        )
