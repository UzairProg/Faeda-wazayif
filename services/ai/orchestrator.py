"""
AI orchestrator: the single entry point every AI feature goes through.

    request -> kill switch -> feature lookup -> role check -> input validation
            -> configured? -> per-user rate limit -> Claude (+ tool loop) -> usage log

Future features are added by registering an `AIFeature` (see features.py); they get
auth, role checks, validation, rate limiting, error mapping and logging for free.
"""
import logging
import re
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, FrozenSet, List, Optional, Tuple, Union

from services.ai import usage as usage_store
from services.ai.claude_client import ClaudeService, ClaudeUsage
from services.ai.config import AIConfig, load_ai_config
from services.ai.errors import (
    AIDisabledError, AIError, AIFeatureNotFound, AINotConfiguredError, AIPermissionDenied,
    AIRateLimitExceeded, AIRefusalError, AIToolLoopError, AIValidationError,
)
from services.ai.tools import AIActor, ToolRegistry

logger = logging.getLogger("faeda.ai.orchestrator")

_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


@dataclass(frozen=True)
class AIFeature:
    name: str
    description: str
    # Static text, or a function of the actor (e.g. to localise the prompt).
    system_prompt: Union[str, Callable[[AIActor], str]]
    allowed_roles: FrozenSet[str]
    tool_names: Tuple[str, ...] = ()
    max_output_tokens: Optional[int] = None

    def build_system(self, actor: AIActor) -> str:
        return self.system_prompt(actor) if callable(self.system_prompt) else self.system_prompt


@dataclass
class AIResponse:
    feature: str
    text: str
    truncated: bool
    model: str
    usage: ClaudeUsage
    tool_calls: List[str] = field(default_factory=list)


class AIOrchestrator:
    def __init__(
        self,
        claude: ClaudeService,
        tools: ToolRegistry,
        config_provider: Callable[[], AIConfig] = load_ai_config,
        kill_switch: Optional[Callable[[], bool]] = None,
    ):
        self.claude = claude
        self.tools = tools
        self._config_provider = config_provider
        # Returns True when AI is switched on (admin setting). Defaults to "on".
        self._kill_switch = kill_switch
        self._features: Dict[str, AIFeature] = {}

    # ------------------------------------------------------------ registration
    def register_feature(self, feature: AIFeature) -> None:
        if feature.name in self._features:
            raise ValueError(f"AI feature already registered: {feature.name}")
        for tool_name in feature.tool_names:
            if self.tools.get(tool_name) is None:
                raise ValueError(f"Feature {feature.name!r} references unknown tool {tool_name!r}")
        self._features[feature.name] = feature

    def features_for(self, role: str) -> List[AIFeature]:
        return sorted(
            (f for f in self._features.values() if role in f.allowed_roles), key=lambda f: f.name
        )

    # ------------------------------------------------------------ status
    def is_enabled(self) -> bool:
        if not self._config_provider().enabled:
            return False
        return self._kill_switch() if self._kill_switch else True

    # ------------------------------------------------------------ run
    def run(
        self, feature_name: str, actor: AIActor, message: Any, history: Any = None,
    ) -> AIResponse:
        cfg = self._config_provider()
        if not self.is_enabled():
            raise AIDisabledError()

        feature = self._features.get(feature_name) if isinstance(feature_name, str) else None
        if feature is None:
            raise AIFeatureNotFound()
        if actor.role not in feature.allowed_roles:
            usage_store.log_rejected(actor.role, actor.user_id, feature.name, "denied", "forbidden")
            raise AIPermissionDenied()

        try:
            messages = self._build_messages(cfg, message, history)
        except AIValidationError as exc:
            usage_store.log_rejected(actor.role, actor.user_id, feature.name, "invalid", exc.code)
            raise

        if not self.claude.is_configured:
            raise AINotConfiguredError()

        try:
            usage_store.enforce_rate_limit(actor.role, actor.user_id, cfg)
        except AIRateLimitExceeded as exc:
            usage_store.log_rejected(actor.role, actor.user_id, feature.name, "rate_limited", exc.code)
            raise

        row_id = usage_store.begin_request(actor.role, actor.user_id, feature.name)
        started = time.monotonic()
        total = ClaudeUsage()
        state = {"model": None, "request_id": None, "tool_calls": []}
        try:
            response = self._converse(cfg, feature, actor, messages, total, state)
        except AIError as exc:
            usage_store.finish_request(
                row_id,
                status="refused" if isinstance(exc, AIRefusalError) else "error",
                error_code=exc.code, model=state["model"], usage=total,
                tool_calls=len(state["tool_calls"]),
                latency_ms=int((time.monotonic() - started) * 1000),
                provider_request_id=state["request_id"],
            )
            raise
        except Exception:
            logger.exception("Unexpected AI failure feature=%s", feature.name)
            usage_store.finish_request(
                row_id, status="error", error_code="internal_error", usage=total,
                latency_ms=int((time.monotonic() - started) * 1000),
            )
            raise AIError() from None

        usage_store.finish_request(
            row_id, status="ok", model=response.model, usage=total,
            tool_calls=len(state["tool_calls"]),
            latency_ms=int((time.monotonic() - started) * 1000),
            provider_request_id=state["request_id"],
        )
        return response

    # ------------------------------------------------------------ internals
    def _converse(
        self, cfg: AIConfig, feature: AIFeature, actor: AIActor,
        messages: list, total: ClaudeUsage, state: dict,
    ) -> AIResponse:
        system = feature.build_system(actor)
        tool_defs = self.tools.to_anthropic_tools(actor.role, feature.tool_names)
        max_tokens = feature.max_output_tokens or cfg.max_output_tokens

        for iteration in range(cfg.max_tool_iterations + 1):
            result = self.claude.complete(
                system=system, messages=messages, tools=tool_defs or None, max_tokens=max_tokens,
            )
            total.add(result.usage)
            state["model"], state["request_id"] = result.model, result.request_id

            if result.stop_reason == "tool_use" and result.tool_uses:
                if iteration >= cfg.max_tool_iterations:
                    raise AIToolLoopError()
                messages.append({"role": "assistant", "content": result.assistant_content})
                tool_results = []
                for call in result.tool_uses:  # all results go back in ONE user message
                    state["tool_calls"].append(call.name)
                    outcome = self.tools.execute(call.name, call.input, actor, feature.tool_names)
                    tool_results.append({
                        "type": "tool_result", "tool_use_id": call.id,
                        "content": outcome.content, "is_error": outcome.is_error,
                    })
                messages.append({"role": "user", "content": tool_results})
                continue

            return AIResponse(
                feature=feature.name, text=result.text,
                truncated=result.stop_reason == "max_tokens",
                model=result.model, usage=total, tool_calls=list(state["tool_calls"]),
            )
        raise AIToolLoopError()  # defensive: loop always returns/raises above

    @staticmethod
    def _clean(text: str) -> str:
        return _CONTROL_CHARS.sub("", text).strip()

    def _build_messages(self, cfg: AIConfig, message: Any, history: Any) -> list:
        if not isinstance(message, str) or not self._clean(message):
            raise AIValidationError("A non-empty text message is required.")
        text = self._clean(message)
        if len(text) > cfg.max_message_chars:
            raise AIValidationError(f"Message is too long (max {cfg.max_message_chars} characters).")

        turns: list = []
        if history is not None:
            if not isinstance(history, list):
                raise AIValidationError("history must be a list.")
            for item in history[-cfg.max_history_messages:] if cfg.max_history_messages else []:
                if (
                    not isinstance(item, dict)
                    or item.get("role") not in ("user", "assistant")
                    or not isinstance(item.get("content"), str)
                ):
                    raise AIValidationError("Invalid history entry.")
                content = self._clean(item["content"])
                if not content or len(content) > cfg.max_message_chars:
                    raise AIValidationError("Invalid history entry.")
                turns.append({"role": item["role"], "content": content})
            while turns and turns[0]["role"] != "user":  # conversations must start with the user
                turns.pop(0)
        turns.append({"role": "user", "content": text})
        return turns
