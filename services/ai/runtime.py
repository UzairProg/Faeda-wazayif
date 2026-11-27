"""
Process-wide AI singletons, created lazily on first use.

The existing Groq chatbot (/api/chat) is untouched and independent of this module.
"""
import logging
from typing import Optional

from services.ai.claude_client import ClaudeService
from services.ai.config import load_ai_config
from services.ai.local_client import OllamaModelService
from services.ai.orchestrator import AIOrchestrator
from services.ai.tools import ToolRegistry

logger = logging.getLogger("faeda.ai.runtime")

_registry: Optional[ToolRegistry] = None
_orchestrator: Optional[AIOrchestrator] = None


def _admin_switch_on() -> bool:
    """Respect the existing admin 'ai_assistant_active' setting. Fails open like /api/chat."""
    try:
        from services.system_settings import SystemSetting
        return str(SystemSetting.get_value("ai_assistant_active", "true")).lower() == "true"
    except Exception:  # noqa: BLE001
        logger.warning("Could not read ai_assistant_active; assuming enabled")
        return True


def get_tool_registry() -> ToolRegistry:
    global _registry
    if _registry is None:
        _registry = ToolRegistry(max_result_chars=load_ai_config().max_tool_result_chars)
    return _registry


def create_provider():
    """Pick the model backend from AI_PROVIDER: the self-hosted local model (default) or Claude."""
    if load_ai_config().provider == "anthropic":
        return ClaudeService()
    return OllamaModelService()


def get_orchestrator() -> AIOrchestrator:
    global _orchestrator
    if _orchestrator is None:
        orchestrator = AIOrchestrator(
            claude=create_provider(), tools=get_tool_registry(), kill_switch=_admin_switch_on,
        )
        from services.ai.features import register_features
        register_features(orchestrator, get_tool_registry())
        _orchestrator = orchestrator
    return _orchestrator


def set_orchestrator(orchestrator: Optional[AIOrchestrator]) -> None:
    """Swap the singleton (used by tests); pass None to reset to lazy defaults."""
    global _orchestrator, _registry
    _orchestrator = orchestrator
    if orchestrator is None:
        _registry = None
