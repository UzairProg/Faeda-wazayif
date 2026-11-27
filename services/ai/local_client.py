"""
Ollama model service: talks to a self-hosted open-weight model served by Ollama.

Drop-in sibling of `ClaudeService` (same `is_configured` / `complete()` contract and
the same `ClaudeResult` return type), so the orchestrator, tool registry, permissions,
rate limits and usage log work unchanged. No API key and no external vendor involved.

* Endpoint, model, timeouts and context size come from AIConfig (LOCAL_AI_* env vars).
* Failures become typed AIError subclasses with SAFE messages; raw response bodies and
  the endpoint URL are never shown to users (type/status are logged server-side only).
* A bounded semaphore stops a burst of users from queueing unlimited work on one box.
* The Ollama server is never reachable from the browser: only this backend calls it,
  and only after the FAEDA gateway has authenticated and authorised the user.
"""
import json
import logging
import re
import threading
import time
import uuid
from typing import Any, Dict, List, Optional

import requests

from services.ai.claude_client import ClaudeResult, ClaudeUsage, ToolUse
from services.ai.config import AIConfig, load_ai_config
from services.ai.errors import (
    AINotConfiguredError, AIProviderBusy, AIProviderError, AIProviderTimeout,
)

logger = logging.getLogger("faeda.ai.local")

_THINK_BLOCK = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)
_HEALTH_TTL_SECONDS = 10.0


class OllamaModelService:
    """Thin, injectable wrapper around Ollama's /api/chat endpoint."""

    def __init__(self, config: Optional[AIConfig] = None, session: Any = None):
        self._config = config
        self._http = session or requests.Session()
        self._slots: Optional[threading.BoundedSemaphore] = None
        self._slots_size = 0
        self._lock = threading.Lock()
        self._health_cache: Optional[tuple] = None  # (expires_at, result)

    # ------------------------------------------------------------ config
    @property
    def config(self) -> AIConfig:
        return self._config or load_ai_config()

    @property
    def is_configured(self) -> bool:
        cfg = self.config
        return bool(cfg.local_base_url and cfg.local_model)

    def _headers(self, cfg: AIConfig) -> Dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if cfg.local_auth_token:  # for a reverse proxy in front of a remote GPU host
            headers["Authorization"] = f"Bearer {cfg.local_auth_token}"
        return headers

    def _semaphore(self, cfg: AIConfig) -> threading.BoundedSemaphore:
        with self._lock:
            if self._slots is None or self._slots_size != cfg.local_max_concurrency:
                self._slots = threading.BoundedSemaphore(cfg.local_max_concurrency)
                self._slots_size = cfg.local_max_concurrency
            return self._slots

    # ------------------------------------------------------------ health
    def health(self, *, force: bool = False) -> Dict[str, Any]:
        """Is the Ollama server reachable and is the configured model installed?

        Never raises and never includes the endpoint or raw errors in its result, so it
        is safe to expose a summary of it to authenticated users.
        """
        cfg = self.config
        now = time.monotonic()
        cached = self._health_cache
        if not force and cached and cached[0] > now:
            return cached[1]

        result = {"provider": "ollama", "reachable": False, "model_installed": False, "model": cfg.local_model}
        if self.is_configured:
            try:
                resp = self._http.get(
                    f"{cfg.local_base_url}/api/tags", headers=self._headers(cfg),
                    timeout=(cfg.local_connect_timeout_seconds, 10),
                )
                if resp.status_code == 200:
                    result["reachable"] = True
                    names = {m.get("name", "") for m in (resp.json().get("models") or []) if isinstance(m, dict)}
                    wanted = cfg.local_model
                    result["model_installed"] = wanted in names or (
                        ":" not in wanted and f"{wanted}:latest" in names
                    )
            except (requests.RequestException, ValueError) as exc:
                logger.warning("Local model health check failed type=%s", type(exc).__name__)
        self._health_cache = (now + _HEALTH_TTL_SECONDS, result)
        return result

    # ------------------------------------------------------------ completion
    def complete(
        self,
        *,
        system: str,
        messages: list,
        tools: Optional[list] = None,
        max_tokens: Optional[int] = None,
    ) -> ClaudeResult:
        """Run one chat completion. Raises a typed AIError on any provider problem."""
        cfg = self.config
        if not self.is_configured:
            raise AINotConfiguredError()

        payload: Dict[str, Any] = {
            "model": cfg.local_model,
            "messages": self._to_ollama_messages(system, messages),
            "stream": False,
            "keep_alive": cfg.local_keep_alive,
            "options": {
                "num_ctx": cfg.local_num_ctx,
                "num_predict": min(max_tokens or cfg.max_output_tokens, cfg.max_output_tokens),
                "temperature": cfg.local_temperature,
            },
        }
        if cfg.local_think is not None:
            payload["think"] = cfg.local_think
        if tools:
            payload["tools"] = [self._to_ollama_tool(t) for t in tools]

        slots = self._semaphore(cfg)
        if not slots.acquire(timeout=cfg.local_queue_wait_seconds):
            logger.warning("Local model busy: all %s slots in use", cfg.local_max_concurrency)
            raise AIProviderBusy(retry_after=10)
        try:
            data = self._post_chat(cfg, payload)
        finally:
            slots.release()
        return self._normalize(data, cfg)

    def _post_chat(self, cfg: AIConfig, payload: dict) -> dict:
        try:
            resp = self._http.post(
                f"{cfg.local_base_url}/api/chat", data=json.dumps(payload), headers=self._headers(cfg),
                timeout=(cfg.local_connect_timeout_seconds, cfg.local_timeout_seconds),
            )
        except requests.Timeout as exc:  # ConnectTimeout and ReadTimeout
            self._log_failure("timeout", exc)
            raise AIProviderTimeout() from None
        except requests.RequestException as exc:  # refused / DNS / reset: server not running
            self._log_failure("connection", exc)
            raise AIProviderError() from None

        if resp.status_code == 404:
            # Ollama answers 404 when the model has not been pulled. Operator problem.
            logger.error("Local model %r is not installed on the model server (run: ollama pull)", cfg.local_model)
            raise AINotConfiguredError()
        if resp.status_code in (429, 503):
            self._log_failure(f"http_{resp.status_code}", None, status=resp.status_code)
            raise AIProviderBusy(retry_after=10)
        if resp.status_code != 200:
            self._log_failure(f"http_{resp.status_code}", None, status=resp.status_code)
            raise AIProviderError()
        try:
            data = resp.json()
        except ValueError:
            self._log_failure("bad_json", None)
            raise AIProviderError() from None
        if not isinstance(data, dict) or not isinstance(data.get("message"), dict):
            self._log_failure("bad_shape", None)
            raise AIProviderError()
        return data

    @staticmethod
    def _log_failure(kind: str, exc: Optional[Exception], status: Optional[int] = None) -> None:
        # Type and status only: never the endpoint URL, prompt or response body.
        logger.warning(
            "Local model call failed kind=%s type=%s status=%s",
            kind, type(exc).__name__ if exc else None, status,
        )

    # ------------------------------------------------------------ format conversion
    @staticmethod
    def _to_ollama_tool(tool: dict) -> dict:
        """Anthropic-style tool definition -> Ollama/OpenAI function tool."""
        return {
            "type": "function",
            "function": {
                "name": tool["name"],
                "description": tool.get("description", ""),
                "parameters": tool.get("input_schema") or {"type": "object", "properties": {}},
            },
        }

    @staticmethod
    def _to_ollama_messages(system: str, messages: list) -> List[dict]:
        """Orchestrator (Anthropic-shaped) conversation -> Ollama chat messages."""
        out: List[dict] = [{"role": "system", "content": system}]
        for msg in messages:
            content = msg["content"]
            if isinstance(content, str):
                out.append({"role": msg["role"], "content": content})
                continue
            blocks = [b for b in (content or []) if isinstance(b, dict)]
            if msg["role"] == "assistant":
                text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text")
                calls = [
                    {"function": {"name": b["name"], "arguments": b.get("input") or {}}}
                    for b in blocks if b.get("type") == "tool_use"
                ]
                entry: Dict[str, Any] = {"role": "assistant", "content": text}
                if calls:
                    entry["tool_calls"] = calls
                out.append(entry)
            else:  # user turn carrying tool results
                for b in blocks:
                    if b.get("type") == "tool_result":
                        out.append({"role": "tool", "content": str(b.get("content", ""))})
        return out

    @staticmethod
    def _normalize(data: dict, cfg: AIConfig) -> ClaudeResult:
        message = data["message"]
        text = _THINK_BLOCK.sub("", message.get("content") or "").strip()

        tool_uses: List[ToolUse] = []
        for call in message.get("tool_calls") or []:
            fn = call.get("function") if isinstance(call, dict) else None
            if not isinstance(fn, dict) or not isinstance(fn.get("name"), str):
                continue
            args = fn.get("arguments")
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except ValueError:
                    args = {}
            tool_uses.append(ToolUse(
                id=f"call_{uuid.uuid4().hex[:12]}", name=fn["name"],
                input=args if isinstance(args, dict) else {},
            ))

        if tool_uses:
            stop_reason = "tool_use"
        elif data.get("done_reason") == "length":
            stop_reason = "max_tokens"
        else:
            stop_reason = "end_turn"

        if not text and not tool_uses:
            logger.warning("Local model returned an empty reply")
            raise AIProviderError()

        content: list = [{"type": "text", "text": text}] if text else []
        content += [{"type": "tool_use", "id": t.id, "name": t.name, "input": t.input} for t in tool_uses]
        timing = {k: data.get(k) for k in ("total_duration", "load_duration", "eval_duration") if data.get(k)}
        if timing:  # Ollama reports nanoseconds; logged for tuning only, never user content
            logger.info("Ollama timing ms: %s", {k: int(v / 1e6) for k, v in timing.items()})
        return ClaudeResult(
            text=text,
            stop_reason=stop_reason,
            usage=ClaudeUsage(
                input_tokens=int(data.get("prompt_eval_count") or 0),
                output_tokens=int(data.get("eval_count") or 0),
            ),
            model=str(data.get("model") or cfg.local_model)[:64],
            request_id=None,
            tool_uses=tool_uses,
            assistant_content=content,
        )
