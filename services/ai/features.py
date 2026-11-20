"""
Registration point for AI features.

This step ships only the shared foundation, so nothing is registered yet. A future
feature (e.g. the career assistant) is added here in two steps:

    registry.register(
        name="get_my_profile_summary",
        description="Return the signed-in candidate's own skills and experience.",
        input_schema={"type": "object", "properties": {}, "required": []},
        handler=lambda args, actor: load_summary(actor.user_id),   # identity from actor ONLY
        allowed_roles={"candidate"},
    )
    orchestrator.register_feature(AIFeature(
        name="career_assistant",
        description="Career guidance for candidates",
        system_prompt=lambda actor: build_prompt(actor.language),
        allowed_roles=frozenset({"candidate"}),
        tool_names=("get_my_profile_summary",),
    ))
"""
from services.ai.orchestrator import AIOrchestrator
from services.ai.tools import ToolRegistry


def register_features(orchestrator: AIOrchestrator, registry: ToolRegistry) -> None:
    """Register all production AI features. Intentionally empty in the foundation step."""
    return None
