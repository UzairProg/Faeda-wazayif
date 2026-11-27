"""
Tool registry for AI features.

A tool is a named, schema-validated, role-restricted server function the model may
ask to run. Safety rules enforced here (not left to individual tools):

* The model supplies ONLY the arguments described by the tool's JSON schema.
  `additionalProperties` is always false, so it cannot smuggle extra fields such as a
  `candidate_id`. Identity ALWAYS comes from the server-side `AIActor`, never from args.
* Access is checked twice: the feature must list the tool, and the actor's role must
  be in the tool's `allowed_roles`.
* Handlers get no database handle from the registry; each tool must do its own narrow,
  parameterised, ownership-scoped query. Results are scrubbed (see privacy.py) and
  size-capped before the model sees them.
* Handler exceptions never leak to the model: it receives a generic error.
"""
import json
import logging
import re
from dataclasses import dataclass
from typing import Any, Callable, Dict, FrozenSet, Iterable, List, Optional

from services.ai.privacy import scrub_output

logger = logging.getLogger("faeda.ai.tools")

_NAME_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


@dataclass(frozen=True)
class AIActor:
    """The authenticated caller, derived server-side from the session/token."""
    role: str            # candidate | company | university | admin
    user_id: int
    language: str = "en"          # interface language (ar | en | hi)
    reply_language: str = "auto"  # the user's switcher choice: auto | ar | en


class ToolInputError(ValueError):
    """Raised when model-supplied tool arguments fail schema validation."""

    def __init__(self, problems: List[str]):
        super().__init__("; ".join(problems))
        self.problems = problems


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    input_schema: Dict[str, Any]
    handler: Callable[[dict, AIActor], Any]
    allowed_roles: FrozenSet[str]


@dataclass
class ToolOutcome:
    content: str
    is_error: bool = False


# ---------------------------------------------------------------- schema validation
_TYPE_CHECKS = {
    "string": lambda v: isinstance(v, str),
    "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
    "number": lambda v: isinstance(v, (int, float)) and not isinstance(v, bool),
    "boolean": lambda v: isinstance(v, bool),
    "array": lambda v: isinstance(v, list),
    "object": lambda v: isinstance(v, dict),
    "null": lambda v: v is None,
}


def validate_against_schema(schema: dict, value: Any, path: str = "input") -> List[str]:
    """Validate `value` against the small JSON-schema subset tools may use."""
    problems: List[str] = []
    stype = schema.get("type")
    if stype:
        allowed = stype if isinstance(stype, list) else [stype]
        if not any(_TYPE_CHECKS[t](value) for t in allowed):
            return [f"{path}: expected {'/'.join(allowed)}"]
    if "enum" in schema and value not in schema["enum"]:
        problems.append(f"{path}: must be one of {schema['enum']}")
    if isinstance(value, str):
        if "minLength" in schema and len(value) < schema["minLength"]:
            problems.append(f"{path}: too short")
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            problems.append(f"{path}: too long")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            problems.append(f"{path}: below minimum {schema['minimum']}")
        if "maximum" in schema and value > schema["maximum"]:
            problems.append(f"{path}: above maximum {schema['maximum']}")
    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            problems.append(f"{path}: too few items")
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            problems.append(f"{path}: too many items")
        if "items" in schema:
            for i, item in enumerate(value):
                problems += validate_against_schema(schema["items"], item, f"{path}[{i}]")
    if isinstance(value, dict):
        props = schema.get("properties", {})
        for req in schema.get("required", []):
            if req not in value:
                problems.append(f"{path}.{req}: is required")
        for key, sub in value.items():
            if key in props:
                problems += validate_against_schema(props[key], sub, f"{path}.{key}")
            elif schema.get("additionalProperties") is False:
                problems.append(f"{path}.{key}: is not allowed")
    return problems


# ---------------------------------------------------------------- registry
class ToolRegistry:
    def __init__(self, max_result_chars: int = 8000):
        self._tools: Dict[str, ToolSpec] = {}
        self.max_result_chars = max_result_chars

    def register(
        self,
        name: str,
        description: str,
        input_schema: dict,
        handler: Callable[[dict, AIActor], Any],
        allowed_roles: Iterable[str],
    ) -> ToolSpec:
        if not _NAME_RE.match(name or ""):
            raise ValueError(f"Invalid tool name: {name!r}")
        if name in self._tools:
            raise ValueError(f"Tool already registered: {name}")
        roles = frozenset(allowed_roles)
        if not roles:
            raise ValueError("A tool must declare at least one allowed role")
        if input_schema.get("type") != "object":
            raise ValueError("Tool input_schema must have type 'object'")
        if input_schema.get("additionalProperties", False) is not False:
            raise ValueError("Tool input_schema must not allow additionalProperties")
        schema = {**input_schema, "additionalProperties": False}
        spec = ToolSpec(name, description, schema, handler, roles)
        self._tools[name] = spec
        return spec

    def get(self, name: str) -> Optional[ToolSpec]:
        return self._tools.get(name)

    def names(self) -> List[str]:
        return sorted(self._tools)

    def to_anthropic_tools(self, role: str, names: Iterable[str]) -> List[dict]:
        """Tool definitions visible to `role`, restricted to `names` (the feature's tools)."""
        out = []
        for n in names:
            spec = self._tools.get(n)
            if spec and role in spec.allowed_roles:
                out.append({
                    "name": spec.name,
                    "description": spec.description,
                    "input_schema": spec.input_schema,
                })
        return out

    def execute(
        self, name: str, raw_input: Any, actor: AIActor, allowed_names: Iterable[str],
    ) -> ToolOutcome:
        """Run a model-requested tool. Never raises: failures become error outcomes."""
        spec = self._tools.get(name)
        if spec is None or name not in set(allowed_names) or actor.role not in spec.allowed_roles:
            logger.warning("Tool denied name=%s role=%s", name, actor.role)
            return ToolOutcome("Tool is not available.", is_error=True)

        problems = validate_against_schema(spec.input_schema, raw_input)
        if problems:
            return ToolOutcome("Invalid tool input: " + "; ".join(problems[:5]), is_error=True)

        try:
            result = spec.handler(dict(raw_input), actor)
        except Exception:  # noqa: BLE001 - handler bugs must not reach the model/user
            logger.exception("Tool handler failed name=%s", name)
            return ToolOutcome("The tool failed to run.", is_error=True)

        text = json.dumps(scrub_output(result), ensure_ascii=False, default=str)
        if len(text) > self.max_result_chars:
            text = text[: self.max_result_chars] + "...[truncated]"
        return ToolOutcome(text)
