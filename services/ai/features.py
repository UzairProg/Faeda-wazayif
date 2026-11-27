"""
Registration point for AI features.

Registered features:
    career_assistant           (services/ai/career_assistant.py)  candidates + companies
    job_description_generator  (services/ai/job_description.py)   companies
    job_post_improver          (services/ai/job_description.py)   companies
A future feature that needs tools is added here in two steps:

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
    """Register all production AI features."""
    from services.ai.career_assistant import register_career_assistant
    from services.ai.job_description import register_job_description_generator, register_job_post_improver

    register_career_assistant(orchestrator)
    register_job_description_generator(orchestrator)
    register_job_post_improver(orchestrator)

    from services.ai.candidate_recommendations import register_candidate_recommendations
    register_candidate_recommendations(orchestrator)

    from services.ai.smart_search import register_smart_search
    register_smart_search(orchestrator)

    from services.ai.interview_prep import register_interview_prep
    register_interview_prep(orchestrator)

    from services.ai.skill_gap import register_skill_gap
    register_skill_gap(orchestrator)

    from services.ai.career_guidance import register_career_guidance
    register_career_guidance(orchestrator)

    from services.ai.market_value import register_market_value
    register_market_value(orchestrator)

    from services.ai.recruitment_assistant import register_recruitment_assistant
    register_recruitment_assistant(orchestrator)

    from services.ai.hiring_insights import register_hiring_insights
    register_hiring_insights(orchestrator)
