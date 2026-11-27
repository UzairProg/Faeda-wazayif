"""
FAEDA AI FOUNDATION
===================
Shared, provider-agnostic-at-the-edges infrastructure for every AI feature.

Layers (each file has a single job):
    config.py        - environment-driven settings (model, timeout, token + rate limits)
    errors.py        - typed errors with safe bilingual client messages
    local_client.py  - self-hosted open-weight model via Ollama (default provider)
    claude_client.py - the ONLY module that talks to the Anthropic SDK (optional fallback)
    privacy.py       - scrubs private fields / PII from anything shown to the model
    tools.py         - tool registry: JSON-schema validation + role access control
    usage.py         - per-user rate limiting + usage logging (no prompt content stored)
    orchestrator.py  - routes a request to a registered feature, runs the tool loop
    features.py      - where FUTURE features are registered (empty in this step)
    runtime.py       - process-wide singletons used by the Flask blueprint

Import the submodules you need directly; this package intentionally exports nothing
so that importing it never pulls in the Anthropic SDK or the database.
"""
