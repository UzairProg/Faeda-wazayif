"""
AI orchestrator: the single entry point every AI feature goes through.

    request -> kill switch -> feature lookup -> role check -> input validation
            -> configured? -> per-user rate limit -> model provider (+ tool loop) -> usage log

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
from services.ai.privacy import redact_text, to_plain_text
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
    # Mask e-mail addresses / phone numbers in user-typed text before it reaches the model.
    redact_pii: bool = False
    # The UI shows raw text: strip markdown the model may still emit (open models often do).
    plain_text: bool = False
    # When True, system_prompt is called as system_prompt(actor, latest_user_message) so the
    # prompt can use the current request (reply language, live data for a search, ...).
    message_aware: bool = False
    # Optional deterministic step on the final text: postprocess(actor, latest_user_message, text) -> text.
    postprocess: Optional[Callable[[AIActor, Optional[str], str], str]] = None
    # Optional deterministic answer: direct_answer(actor, latest_user_message) -> text or None. When it
    # returns text, the model is not called (used for requests the server can answer exactly, such as
    # a job search). Returning None lets the model answer as usual.
    direct_answer: Optional[Callable[[AIActor, Optional[str]], Union[str, "DirectAnswer", None]]] = None

    def build_system(self, actor: AIActor, message: Optional[str] = None) -> str:
        if not callable(self.system_prompt):
            return self.system_prompt
        return self.system_prompt(actor, message) if self.message_aware else self.system_prompt(actor)


@dataclass
class DirectAnswer:
    """A server-written answer: `text` goes into the conversation, `data` is structured UI data (cards)."""
    text: str
    data: Optional[dict] = None
    model: str = "faeda-direct"


@dataclass
class AIResponse:
    feature: str
    text: str
    truncated: bool
    model: str
    usage: ClaudeUsage
    tool_calls: List[str] = field(default_factory=list)
    data: Optional[dict] = None  # structured payload for the UI (for example recommendation cards)


class AIOrchestrator:
    def __init__(
        self,
        claude: ClaudeService,
        tools: ToolRegistry,
        config_provider: Callable[[], AIConfig] = load_ai_config,
        kill_switch: Optional[Callable[[], bool]] = None,
    ):
        # `claude` is historical: any provider with is_configured/complete() works
        # (OllamaModelService or ClaudeService). `provider` is the neutral name.
        self.claude = claude
        self.tools = tools
        self._config_provider = config_provider
        # Returns True when AI is switched on (admin setting). Defaults to "on".
        self._kill_switch = kill_switch
        self._features: Dict[str, AIFeature] = {}

    @property
    def provider(self):
        return self.claude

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
            messages = self._build_messages(cfg, message, history, feature.redact_pii)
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
        latest = messages[-1]["content"] if messages and isinstance(messages[-1].get("content"), str) else None
        if feature.direct_answer is not None:
            try:
                direct = feature.direct_answer(actor, latest)
            except Exception:  # noqa: BLE001 - fall back to the model rather than fail the request
                logger.exception("direct_answer failed feature=%s", feature.name)
                direct = None
            if direct:
                if isinstance(direct, str):
                    direct = DirectAnswer(text=direct, model="faeda-job-search")
                state["model"] = direct.model
                return AIResponse(
                    feature=feature.name, text=direct.text, truncated=False,
                    model=direct.model, usage=total, tool_calls=[], data=direct.data,
                )
        system = feature.build_system(actor, latest)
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

            text = to_plain_text(result.text) if feature.plain_text else result.text
            if feature.postprocess is not None:
                try:
                    text = feature.postprocess(actor, latest, text)
                except Exception:  # noqa: BLE001 - a post-processing problem must never lose the answer
                    logger.exception("Postprocess failed feature=%s", feature.name)
            return AIResponse(
                feature=feature.name, text=text,
                truncated=result.stop_reason == "max_tokens",
                model=result.model, usage=total, tool_calls=list(state["tool_calls"]),
            )
        raise AIToolLoopError()  # defensive: loop always returns/raises above

    @staticmethod
    def _clean(text: str) -> str:
        return _CONTROL_CHARS.sub("", text).strip()

    def _build_messages(self, cfg: AIConfig, message: Any, history: Any, redact: bool = False) -> list:
        if not isinstance(message, str) or not self._clean(message):
            raise AIValidationError("A non-empty text message is required.")
        text = self._clean(message)
        if len(text) > cfg.max_message_chars:
            raise AIValidationError(f"Message is too long (max {cfg.max_message_chars} characters).")
        if redact:
            text = redact_text(text)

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
                turns.append({"role": item["role"], "content": redact_text(content) if redact else content})
            while turns and turns[0]["role"] != "user":  # conversations must start with the user
                turns.pop(0)
        turns.append({"role": "user", "content": text})
        return turns
