#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
scripts/test_ai_foundation_suite.py
=============================================================================
FAEDA JOBS - AI FOUNDATION TEST SUITE (no network, no real Anthropic calls)
=============================================================================
Covers:
  Config            defaults, clamping, placeholder keys, key never in repr
  Tool registry     schema validation, role access, feature allow-list, PII scrub,
                    handler failures, extra-argument (identity smuggling) rejection
  Claude service    provider failure -> typed error mapping, no key leakage,
                    request shape (no temperature/thinking), fallback routing
  HTTP gateway      authentication (session, Bearer, demo token, suspended user),
                    role permissions, validation, kill switches, not-configured,
                    provider failures, per-user rate limits, usage logging,
                    tool loop (identity from server, denied tools, loop cap)

Run:  venv\\Scripts\\python.exe scripts\\test_ai_foundation_suite.py
The suite forces an in-memory SQLite database; it never touches instance/database.db.
"""
import os
import sys
import unittest
from types import SimpleNamespace
from unittest import mock

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

# Must be set BEFORE importing the app so config picks them up.
SECRET = "sk-ant-test-SECRETKEY123"
os.environ["DATABASE_URL"] = "sqlite:///:memory:"
os.environ["FLASK_ENV"] = "development"
os.environ["ANTHROPIC_API_KEY"] = SECRET
os.environ["ANTHROPIC_MODEL"] = "claude-opus-5-5"
os.environ["AI_USER_LIMIT_PER_MINUTE"] = "3"
os.environ["AI_ROUTE_RATE_LIMIT"] = "1000 per minute"
os.environ["AI_MAX_TOOL_ITERATIONS"] = "2"
os.environ.pop("ANTHROPIC_EFFORT", None)

import anthropic  # noqa: E402
import httpx2  # noqa: E402

from services.ai.claude_client import ClaudeService  # noqa: E402
from services.ai.config import load_ai_config  # noqa: E402
from services.ai.errors import (  # noqa: E402
    AINotConfiguredError, AIProviderBusy, AIProviderError, AIProviderTimeout, AIRefusalError,
)
from services.ai.orchestrator import AIFeature, AIOrchestrator  # noqa: E402
from services.ai.tools import AIActor, ToolRegistry  # noqa: E402

REQ = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")


# ----------------------------------------------------------------- fakes
def text_response(text="Hello", stop="end_turn", model="claude-opus-5-5"):
    return SimpleNamespace(
        content=[SimpleNamespace(type="text", text=text)], stop_reason=stop, model=model,
        usage=SimpleNamespace(input_tokens=11, output_tokens=7,
                              cache_read_input_tokens=0, cache_creation_input_tokens=0),
        _request_id="req_test_1",
    )


def tool_response(name, tool_input, tool_id="toolu_1"):
    return SimpleNamespace(
        content=[SimpleNamespace(type="tool_use", id=tool_id, name=name, input=tool_input)],
        stop_reason="tool_use", model="claude-opus-5-5",
        usage=SimpleNamespace(input_tokens=5, output_tokens=3,
                              cache_read_input_tokens=0, cache_creation_input_tokens=0),
        _request_id="req_test_tool",
    )


def status_error(cls, status, headers=None):
    return cls("provider said " + SECRET, response=httpx2.Response(status, request=REQ, headers=headers or {}), body=None)


class FakeAnthropic:
    """Mimics client.messages.create and client.beta.messages.create."""

    def __init__(self, *queue):
        self.queue = list(queue)
        self.calls = []
        self.messages = SimpleNamespace(create=self._create)
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create_beta))

    def _next(self, kwargs):
        self.calls.append(kwargs)
        item = self.queue.pop(0) if len(self.queue) > 1 else self.queue[0]
        if isinstance(item, Exception):
            raise item
        return item

    def _create(self, **kwargs):
        return self._next({**kwargs, "_path": "messages"})

    def _create_beta(self, **kwargs):
        return self._next({**kwargs, "_path": "beta"})


# ----------------------------------------------------------------- config
class TestConfig(unittest.TestCase):
    def test_defaults_and_clamping(self):
        cfg = load_ai_config({"AI_PROVIDER": "anthropic"})
        self.assertEqual(cfg.model, "claude-opus-5-5")
        self.assertFalse(cfg.configured)
        self.assertEqual(load_ai_config({}).provider, "ollama")  # self-hosted model is the default
        self.assertTrue(cfg.enabled)
        cfg = load_ai_config({"AI_MAX_OUTPUT_TOKENS": "999999", "ANTHROPIC_TIMEOUT_SECONDS": "abc",
                              "AI_USER_LIMIT_PER_MINUTE": "-5", "ANTHROPIC_EFFORT": "bogus"})
        self.assertEqual(cfg.max_output_tokens, 16000)
        self.assertEqual(cfg.timeout_seconds, 60.0)
        self.assertEqual(cfg.user_limit_per_minute, 1)
        self.assertIsNone(cfg.effort)

    def test_placeholder_key_is_not_configured_and_key_hidden_in_repr(self):
        self.assertFalse(load_ai_config({"AI_PROVIDER": "anthropic", "ANTHROPIC_API_KEY": "your_anthropic_api_key_here"}).configured)
        cfg = load_ai_config({"AI_PROVIDER": "anthropic", "ANTHROPIC_API_KEY": SECRET})
        self.assertTrue(cfg.configured)
        self.assertNotIn(SECRET, repr(cfg))


# ----------------------------------------------------------------- tool registry
class TestToolRegistry(unittest.TestCase):
    def setUp(self):
        self.reg = ToolRegistry()
        self.calls = []

        def handler(args, actor):
            self.calls.append((args, actor))
            return {"skills": ["python"], "email": "a@b.com", "note": "call +966501234567 or a@b.com",
                    "nested": {"mobile": "0501234567", "level": 3}}

        self.reg.register(
            "get_skills", "Own skills", {
                "type": "object",
                "properties": {"limit": {"type": "integer", "minimum": 1, "maximum": 5},
                               "kind": {"type": "string", "enum": ["a", "b"]}},
                "required": ["limit"],
            }, handler, {"candidate"})
        self.actor = AIActor(role="candidate", user_id=7)

    def run_tool(self, args, actor=None, allowed=("get_skills",)):
        return self.reg.execute("get_skills", args, actor or self.actor, allowed)

    def test_valid_call_uses_server_identity_and_scrubs_pii(self):
        out = self.run_tool({"limit": 2})
        self.assertFalse(out.is_error)
        self.assertEqual(self.calls[0][1].user_id, 7)
        self.assertNotIn("a@b.com", out.content)
        self.assertNotIn("966501234567", out.content)
        self.assertNotIn("0501234567", out.content)
        self.assertNotIn('"email"', out.content)
        self.assertNotIn("mobile", out.content)
        self.assertIn("python", out.content)
        self.assertIn('"level": 3', out.content)

    def test_validation_failures(self):
        for bad in ({}, {"limit": "2"}, {"limit": True}, {"limit": 99}, {"limit": 1, "kind": "z"},
                    {"limit": 1, "candidate_id": 99}):
            out = self.run_tool(bad)
            self.assertTrue(out.is_error, bad)
        self.assertEqual(self.calls, [])

    def test_non_dict_input_rejected(self):
        self.assertTrue(self.run_tool(["x"]).is_error)

    def test_role_and_feature_allowlist(self):
        self.assertTrue(self.run_tool({"limit": 1}, AIActor("company", 1)).is_error)
        self.assertTrue(self.run_tool({"limit": 1}, allowed=("other_tool",)).is_error)
        self.assertTrue(self.reg.execute("nope", {}, self.actor, ("nope",)).is_error)
        self.assertEqual(self.calls, [])

    def test_definitions_filtered_by_role(self):
        self.assertEqual(len(self.reg.to_anthropic_tools("candidate", ["get_skills"])), 1)
        self.assertEqual(self.reg.to_anthropic_tools("company", ["get_skills"]), [])
        self.assertFalse(self.reg.to_anthropic_tools("candidate", ["get_skills"])[0]["input_schema"]["additionalProperties"])

    def test_handler_exception_is_generic(self):
        self.reg.register("boom", "x", {"type": "object", "properties": {}}, lambda a, c: 1 / 0, {"candidate"})
        out = self.reg.execute("boom", {}, self.actor, ("boom",))
        self.assertTrue(out.is_error)
        self.assertNotIn("division", out.content)

    def test_registration_rules(self):
        with self.assertRaises(ValueError):
            self.reg.register("bad name!", "x", {"type": "object"}, lambda a, c: 1, {"candidate"})
        with self.assertRaises(ValueError):
            self.reg.register("t1", "x", {"type": "object", "additionalProperties": True}, lambda a, c: 1, {"candidate"})
        with self.assertRaises(ValueError):
            self.reg.register("t2", "x", {"type": "object"}, lambda a, c: 1, set())
        with self.assertRaises(ValueError):
            self.reg.register("get_skills", "x", {"type": "object"}, lambda a, c: 1, {"candidate"})

    def test_result_size_cap(self):
        small = ToolRegistry(max_result_chars=50)
        small.register("big", "x", {"type": "object", "properties": {}}, lambda a, c: {"t": "x" * 500}, {"candidate"})
        out = small.execute("big", {}, self.actor, ("big",))
        self.assertLessEqual(len(out.content), 50 + len("...[truncated]"))


# ----------------------------------------------------------------- Claude service
class TestClaudeService(unittest.TestCase):
    def call(self, fake, **env):
        with mock.patch.dict(os.environ, env):
            return ClaudeService(client=fake).complete(system="s", messages=[{"role": "user", "content": "hi"}])

    def test_error_mapping_and_no_key_leak(self):
        cases = [
            (anthropic.APITimeoutError(request=REQ), AIProviderTimeout),
            (anthropic.APIConnectionError(request=REQ), AIProviderError),
            (status_error(anthropic.RateLimitError, 429, {"retry-after": "7"}), AIProviderBusy),
            (status_error(anthropic.AuthenticationError, 401), AIProviderError),
            (status_error(anthropic.PermissionDeniedError, 403), AIProviderError),
            (status_error(anthropic.BadRequestError, 400), AIProviderError),
            (status_error(anthropic.InternalServerError, 500), AIProviderError),
            (status_error(anthropic.APIStatusError, 529), AIProviderBusy),
        ]
        for exc, expected in cases:
            with self.subTest(exc=type(exc).__name__, status=getattr(exc, "status_code", None)):
                with self.assertLogs("faeda.ai.claude", level="WARNING") as logs:
                    with self.assertRaises(expected) as ctx:
                        self.call(FakeAnthropic(exc))
                self.assertNotIn(SECRET, str(ctx.exception))
                self.assertNotIn(SECRET, ctx.exception.message_en + ctx.exception.message_ar)
                self.assertNotIn(SECRET, "\n".join(logs.output))
        with self.assertRaises(AIProviderBusy) as ctx:
            self.call(FakeAnthropic(status_error(anthropic.RateLimitError, 429, {"retry-after": "7"})))
        self.assertEqual(ctx.exception.retry_after, 7)

    def test_refusal_maps_to_typed_error(self):
        with self.assertRaises(AIRefusalError):
            self.call(FakeAnthropic(SimpleNamespace(content=[], stop_reason="refusal", usage=None, model="m")))

    def test_missing_key_is_not_configured(self):
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": ""}):
            with self.assertRaises(AINotConfiguredError):
                ClaudeService().complete(system="s", messages=[])

    def test_request_shape(self):
        fake = FakeAnthropic(text_response())
        result = self.call(fake, AI_MAX_OUTPUT_TOKENS="1000")
        sent = fake.calls[0]
        self.assertEqual(result.text, "Hello")
        self.assertEqual(result.usage.input_tokens, 11)
        self.assertEqual(sent["model"], "claude-opus-5-5")
        self.assertEqual(sent["max_tokens"], 1000)
        for banned in ("temperature", "top_p", "top_k", "thinking"):
            self.assertNotIn(banned, sent)
        self.assertEqual(sent["_path"], "beta")  # refusal fallback on by default for this model
        self.assertEqual(sent["fallbacks"], "default")

    def test_plain_path_when_fallback_off_or_model_unsupported(self):
        fake = FakeAnthropic(text_response())
        self.call(fake, ANTHROPIC_REFUSAL_FALLBACK="false")
        self.assertEqual(fake.calls[0]["_path"], "messages")
        fake = FakeAnthropic(text_response())
        self.call(fake, ANTHROPIC_MODEL="claude-haiku-5-5")
        self.assertEqual(fake.calls[0]["_path"], "messages")
        self.assertEqual(fake.calls[0]["model"], "claude-haiku-5-5")

    def test_effort_only_sent_when_configured(self):
        fake = FakeAnthropic(text_response())
        self.call(fake, ANTHROPIC_EFFORT="low")
        self.assertEqual(fake.calls[0]["output_config"], {"effort": "low"})


# ----------------------------------------------------------------- HTTP gateway
class TestGateway(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import logging
        from app import create_app, db
        from services.customer import Customers
        from services.company import Company

        logging.disable(logging.CRITICAL)  # keep expected-failure logs out of the test output
        cls.addClassCleanup(logging.disable, logging.NOTSET)
        cls.app = create_app()
        cls.app.config["TESTING"] = True
        cls.app.config["WTF_CSRF_ENABLED"] = False
        assert "memory" in cls.app.config["SQLALCHEMY_DATABASE_URI"], "tests must not use a real DB"
        cls.db = db
        with cls.app.app_context():
            db.create_all()
            mk = lambda n: Customers(fullname=f"Cand {n}", email=f"ai_c{n}@faeda.test", mobile=f"+96650000000{n}",
                                      password="x", user_id=f"ai_uuid_{n}", activated=True)
            c1, c2, c3 = mk(1), mk(2), mk(3)
            c3.status = "suspended"
            comp = Company(company_arabic_name="شركة", company_english_name="Co",
                           company_email="ai_comp@faeda.test", login_password="x", activated=True)
            db.session.add_all([c1, c2, c3, comp])
            db.session.commit()
            cls.c1, cls.c2, cls.c3, cls.comp = c1.id, c2.id, c3.id, comp.id

    def setUp(self):
        from services.ai import runtime
        from services.ai_usage import AIUsageLog
        from services.system_settings import SystemSetting

        self.AIUsageLog = AIUsageLog
        with self.app.app_context():
            AIUsageLog.query.delete()
            SystemSetting.set_value("ai_assistant_active", "true")
        runtime.set_orchestrator(None)
        self.addCleanup(runtime.set_orchestrator, None)
        self.tool_calls = []

    # -- helpers
    def install(self, *queue, tool_names=("get_skills", "company_tool")):
        """Install an orchestrator backed by a fake Anthropic client."""
        from services.ai import runtime

        registry = ToolRegistry()

        def get_skills(args, actor):
            self.tool_calls.append(("get_skills", args, actor))
            return {"skills": ["python"], "email": "leak@faeda.test"}

        registry.register("get_skills", "Own skills",
                          {"type": "object", "properties": {"limit": {"type": "integer"}}}, get_skills, {"candidate"})
        registry.register("company_tool", "Company only", {"type": "object", "properties": {}},
                          lambda a, c: self.tool_calls.append(("company_tool", a, c)) or {"ok": 1}, {"company"})
        fake = FakeAnthropic(*queue)
        orch = AIOrchestrator(ClaudeService(client=fake), registry, kill_switch=runtime._admin_switch_on)
        orch.register_feature(AIFeature("echo", "Echo", "You are a test.", frozenset({"candidate", "company"})))
        orch.register_feature(AIFeature("cand_only", "Candidates", "You are a test.", frozenset({"candidate"}),
                                        tool_names=tool_names))
        runtime.set_orchestrator(orch)
        self.fake = fake
        return fake

    def client_as(self, role, user_id=None):
        client = self.app.test_client()
        with client.session_transaction() as s:
            if role == "candidate":
                s["session_customer"], s["user_id"] = True, user_id or self.c1
            elif role == "company":
                s["session_company"], s["company_id"] = True, user_id or self.comp
        return client

    def post(self, client, feature="echo", message="Hello there", **extra):
        return client.post("/api/v1/ai/run", json={"feature": feature, "message": message, **extra})

    def rows(self):
        with self.app.app_context():
            return self.AIUsageLog.query.order_by(self.AIUsageLog.id).all()

    # -- authentication
    def test_unauthenticated_is_401_and_provider_untouched(self):
        fake = self.install(text_response())
        c = self.app.test_client()
        self.assertEqual(self.post(c).status_code, 401)
        self.assertEqual(c.get("/api/v1/ai/status").status_code, 401)
        self.assertEqual(fake.calls, [])

    def test_demo_and_garbage_tokens_rejected(self):
        fake = self.install(text_response())
        for token in ("demo-candidate-token", "demo-token", "garbage"):
            r = self.app.test_client().post("/api/v1/ai/run", json={"feature": "echo", "message": "hi"},
                                            headers={"Authorization": f"Bearer {token}"})
            self.assertEqual(r.status_code, 401, token)
        self.assertEqual(fake.calls, [])

    def test_valid_bearer_token_works(self):
        from services.auth_token import generate_auth_token
        self.install(text_response("via bearer"))
        with self.app.app_context():
            token = generate_auth_token({"id": self.c1, "user_id": self.c1, "role": "candidate"})
        r = self.app.test_client().post("/api/v1/ai/run", json={"feature": "echo", "message": "hi"},
                                        headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["reply"], "via bearer")

    def test_bearer_for_deleted_user_rejected(self):
        from services.auth_token import generate_auth_token
        self.install(text_response())
        with self.app.app_context():
            token = generate_auth_token({"id": 99999, "user_id": 99999, "role": "candidate"})
        r = self.app.test_client().post("/api/v1/ai/run", json={"feature": "echo", "message": "hi"},
                                        headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(r.status_code, 401)

    def test_suspended_account_rejected(self):
        self.install(text_response())
        self.assertEqual(self.post(self.client_as("candidate", self.c3)).status_code, 401)

    # -- permissions
    def test_role_not_allowed_is_403_and_logged(self):
        fake = self.install(text_response())
        r = self.post(self.client_as("company"), feature="cand_only")
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.get_json()["error"], "forbidden")
        self.assertEqual(fake.calls, [])
        self.assertEqual([x.status for x in self.rows()], ["denied"])

    def test_status_lists_only_role_features(self):
        self.install(text_response())
        cand = self.client_as("candidate").get("/api/v1/ai/status").get_json()
        comp = self.client_as("company").get("/api/v1/ai/status").get_json()
        self.assertEqual([f["name"] for f in cand["features"]], ["cand_only", "echo"])
        self.assertEqual([f["name"] for f in comp["features"]], ["echo"])
        self.assertTrue(cand["configured"])
        self.assertNotIn(SECRET, str(cand))

    def test_unknown_feature_404(self):
        self.install(text_response())
        for feature in ("nope", None, 5, ["echo"]):
            self.assertEqual(self.post(self.client_as("candidate"), feature=feature).status_code, 404)

    # -- validation
    def test_input_validation(self):
        fake = self.install(text_response())
        c = self.client_as("candidate")
        self.assertEqual(c.post("/api/v1/ai/run", data="not json", content_type="text/plain").status_code, 400)
        for message in ("", "   ", None, 123, ["x"], "x" * (load_ai_config().max_message_chars + 1)):
            self.assertEqual(self.post(c, message=message).status_code, 400, repr(message)[:20])
        for history in ("str", [{"role": "system", "content": "x"}], [{"role": "user", "content": 5}], ["x"]):
            self.assertEqual(self.post(c, history=history).status_code, 400, repr(history))
        self.assertEqual(fake.calls, [])

    def test_history_is_trimmed_and_starts_with_user(self):
        fake = self.install(text_response())
        history = [{"role": "assistant", "content": "a0"}] + [
            {"role": "user" if i % 2 == 0 else "assistant", "content": f"m{i}"} for i in range(30)]
        self.assertEqual(self.post(self.client_as("candidate"), history=history).status_code, 200)
        sent = fake.calls[0]["messages"]
        self.assertEqual(sent[0]["role"], "user")
        self.assertLessEqual(len(sent), 11)
        self.assertEqual(sent[-1], {"role": "user", "content": "Hello there"})

    # -- switches
    def test_admin_kill_switch(self):
        from services.system_settings import SystemSetting
        fake = self.install(text_response())
        with self.app.app_context():
            SystemSetting.set_value("ai_assistant_active", "false")
        r = self.post(self.client_as("candidate"))
        self.assertEqual((r.status_code, r.get_json()["error"]), (503, "ai_disabled"))
        self.assertEqual(fake.calls, [])

    def test_env_kill_switch(self):
        self.install(text_response())
        with mock.patch.dict(os.environ, {"AI_ENABLED": "false"}):
            self.assertEqual(self.post(self.client_as("candidate")).get_json()["error"], "ai_disabled")

    def test_not_configured(self):
        from services.ai import runtime
        orch = AIOrchestrator(ClaudeService(), ToolRegistry())
        orch.register_feature(AIFeature("echo", "Echo", "s", frozenset({"candidate"})))
        runtime.set_orchestrator(orch)
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": ""}):
            r = self.post(self.client_as("candidate"))
        self.assertEqual((r.status_code, r.get_json()["error"]), (503, "ai_not_configured"))

    # -- provider failures
    def test_provider_failures_are_safe_and_logged(self):
        cases = [
            (anthropic.APITimeoutError(request=REQ), 504, "ai_timeout"),
            (anthropic.APIConnectionError(request=REQ), 502, "ai_provider_error"),
            (status_error(anthropic.RateLimitError, 429, {"retry-after": "9"}), 503, "ai_busy"),
            (status_error(anthropic.AuthenticationError, 401), 502, "ai_provider_error"),
            (status_error(anthropic.InternalServerError, 500), 502, "ai_provider_error"),
            (SimpleNamespace(content=[], stop_reason="refusal", usage=None, model="m"), 422, "ai_refused"),
        ]
        for exc, status, code in cases:
            with self.subTest(code=code, exc=type(exc).__name__):
                with self.app.app_context():
                    self.AIUsageLog.query.delete()
                    self.db.session.commit()
                self.install(exc)
                r = self.post(self.client_as("candidate"))
                self.assertEqual((r.status_code, r.get_json()["error"]), (status, code))
                self.assertNotIn(SECRET, r.get_data(as_text=True))
                self.assertNotIn("provider said", r.get_data(as_text=True))
                rows = self.rows()
                self.assertEqual(len(rows), 1)
                self.assertEqual(rows[0].error_code, code)
                self.assertIn(rows[0].status, ("error", "refused"))
        self.install(status_error(anthropic.RateLimitError, 429, {"retry-after": "9"}))
        r = self.post(self.client_as("candidate"))
        self.assertEqual(r.get_json()["retry_after_seconds"], 9)

    def test_unexpected_exception_is_generic_500(self):
        self.install(RuntimeError("db password is hunter2"))
        r = self.post(self.client_as("candidate"))
        self.assertEqual(r.status_code, 500)
        self.assertNotIn("hunter2", r.get_data(as_text=True))
        self.assertEqual(self.rows()[0].status, "error")

    # -- usage logging
    def test_usage_logged_without_content(self):
        self.install(text_response("Secret reply text"))
        r = self.post(self.client_as("candidate"), message="my private question about salary")
        body = r.get_json()
        self.assertEqual((r.status_code, body["reply"], body["usage"]), (200, "Secret reply text", {"input_tokens": 11, "output_tokens": 7}))
        (row,) = self.rows()
        self.assertEqual((row.actor_role, row.actor_id, row.feature, row.status), ("candidate", self.c1, "echo", "ok"))
        self.assertEqual((row.input_tokens, row.output_tokens, row.provider_request_id), (11, 7, "req_test_1"))
        self.assertIsNotNone(row.latency_ms)
        dump = " ".join(str(getattr(row, col.name)) for col in row.__table__.columns)
        self.assertNotIn("private question", dump)
        self.assertNotIn("Secret reply", dump)

    # -- rate limits
    def test_per_user_rate_limit(self):
        fake = self.install(text_response())
        u1 = self.client_as("candidate", self.c1)
        for _ in range(3):
            self.assertEqual(self.post(u1).status_code, 200)
        r = self.post(u1)
        self.assertEqual((r.status_code, r.get_json()["error"]), (429, "rate_limited"))
        self.assertTrue(1 <= r.get_json()["retry_after_seconds"] <= 60)
        self.assertEqual(len(fake.calls), 3)  # blocked request never reached the provider
        self.assertEqual(self.post(self.client_as("candidate", self.c2)).status_code, 200)  # other user unaffected
        self.assertEqual(self.post(self.client_as("company")).status_code, 200)  # same id space, different role

    def test_rejected_requests_do_not_consume_quota(self):
        self.install(text_response())
        c = self.client_as("candidate")
        for _ in range(5):
            self.assertEqual(self.post(c, message="").status_code, 400)
            self.assertEqual(self.post(c, feature="nope").status_code, 404)
        for _ in range(3):
            self.assertEqual(self.post(c).status_code, 200)

    def test_failed_provider_calls_still_count(self):
        self.install(anthropic.APIConnectionError(request=REQ))
        c = self.client_as("candidate")
        for _ in range(3):
            self.assertEqual(self.post(c).status_code, 502)
        self.assertEqual(self.post(c).status_code, 429)

    # -- tool loop
    def test_tool_loop_uses_server_identity_and_scrubs(self):
        fake = self.install(tool_response("get_skills", {"limit": 3}), text_response("Your skills: python"))
        r = self.post(self.client_as("candidate", self.c2), feature="cand_only")
        self.assertEqual((r.status_code, r.get_json()["reply"]), (200, "Your skills: python"))
        name, args, actor = self.tool_calls[0]
        self.assertEqual((args, actor.role, actor.user_id), ({"limit": 3}, "candidate", self.c2))
        tool_msg = fake.calls[1]["messages"][-1]["content"][0]
        self.assertEqual(tool_msg["tool_use_id"], "toolu_1")
        self.assertFalse(tool_msg["is_error"])
        self.assertNotIn("leak@faeda.test", tool_msg["content"])
        self.assertEqual([t["name"] for t in fake.calls[0]["tools"]], ["get_skills"])  # company tool hidden
        (row,) = self.rows()
        self.assertEqual((row.tool_calls, row.input_tokens, row.output_tokens), (1, 16, 10))

    def test_model_cannot_call_tool_outside_role_or_with_extra_args(self):
        fake = self.install(tool_response("company_tool", {}), text_response("done"))
        self.assertEqual(self.post(self.client_as("candidate"), feature="cand_only").status_code, 200)
        self.assertTrue(fake.calls[1]["messages"][-1]["content"][0]["is_error"])
        self.assertEqual(self.tool_calls, [])

        fake = self.install(tool_response("get_skills", {"candidate_id": self.c2}), text_response("done"))
        self.assertEqual(self.post(self.client_as("candidate", self.c1), feature="cand_only").status_code, 200)
        self.assertTrue(fake.calls[1]["messages"][-1]["content"][0]["is_error"])
        self.assertEqual(self.tool_calls, [])

    def test_feature_without_tool_cannot_run_it(self):
        fake = self.install(tool_response("get_skills", {}), text_response("done"), tool_names=())
        self.post(self.client_as("candidate"), feature="cand_only")
        self.assertNotIn("tools", fake.calls[0])
        self.assertTrue(fake.calls[1]["messages"][-1]["content"][0]["is_error"])
        self.assertEqual(self.tool_calls, [])

    def test_tool_loop_limit(self):
        self.install(tool_response("get_skills", {}))  # model never stops asking for tools
        r = self.post(self.client_as("candidate"), feature="cand_only")
        self.assertEqual((r.status_code, r.get_json()["error"]), (500, "ai_tool_loop_limit"))
        self.assertEqual(self.rows()[0].status, "error")

    # -- existing integrations preserved
    def test_legacy_groq_route_still_registered(self):
        rules = {r.rule for r in self.app.url_map.iter_rules()}
        self.assertIn("/api/chat", rules)
        self.assertIn("/api/v1/ai/run", rules)


if __name__ == "__main__":
    unittest.main(verbosity=2)
