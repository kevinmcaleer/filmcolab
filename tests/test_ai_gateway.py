"""The AI gateway (issue #159): provider adapters, the person's choices, the spend limit and the usage record."""
import asyncio
import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import anthropic
import httpx
import pytest

from app.models import AiUsage
from app.services import ai_gateway, ai_keys
from app.services.ai_gateway import catalog, providers
from app.services.ai_gateway.providers import ProviderError, Reply

SECRET = "sk-test-0123456789abcdefWXYZ"
SCHEMA = {"type": "object", "properties": {"answer": {"type": "string"}}, "required": ["answer"],
          "additionalProperties": False}


def run(coroutine):
    return asyncio.run(coroutine)


def transport(status=200, body=None, seen=None, error=None):
    def handler(request):
        if seen is not None:
            seen.append(request)
        if error:
            raise error
        if isinstance(body, str):
            return httpx.Response(status, text=body)
        return httpx.Response(status, json=body if body is not None else {})
    return httpx.MockTransport(handler)


def chat_answer(text='{"answer": "yes"}', finish="stop", **message):
    return {"model": "served-model", "usage": {"prompt_tokens": 120, "completion_tokens": 30},
            "choices": [{"finish_reason": finish, "message": {"content": text, **message}}]}


class TestCatalog:
    def test_every_provider_has_defaults_that_are_offered(self):
        for provider in ai_keys.PROVIDERS:
            for tier in catalog.TIERS:
                assert catalog.offered(provider, catalog.default_model(provider, tier))
            assert all(item["label"] and item["input"] >= 0 for item in catalog.models_of(provider))

    def test_cost_and_labels(self):
        assert catalog.cost_microdollars("anthropic", "claude-sonnet-5-5", 1000, 100) == 3000
        assert catalog.cost_microdollars("anthropic", "not-a-model", 1000, 100) == 0
        assert catalog.label_of("anthropic", "claude-haiku-5-5") == "Claude Haiku 5.5"
        assert catalog.label_of("anthropic", "not-a-model") == "not-a-model"
        assert not catalog.offered("openai", None) and not catalog.offered("openai", "claude-sonnet-5-5")
        assert catalog.takes_fallbacks("anthropic", "claude-sonnet-5-5")
        assert not catalog.takes_fallbacks("anthropic", "claude-haiku-5-5")
        assert not catalog.takes_fallbacks("openai", "gpt-6-luna")


class TestChatProviders:
    def test_sends_the_key_as_a_bearer_and_asks_for_the_schema(self):
        seen = []
        reply = run(providers.call_chat("openai", providers.OPENAI_URL, SECRET, "gpt-6-luna", "sys", "ask", SCHEMA,
                                        transport=transport(body=chat_answer(), seen=seen)))
        assert reply == Reply('{"answer": "yes"}', 120, 30, "served-model")
        request = seen[0]
        assert str(request.url) == "https://api.openai.com/v1/chat/completions"
        assert request.headers["authorization"] == f"Bearer {SECRET}"
        sent = json.loads(request.content)
        assert sent["model"] == "gpt-6-luna"
        assert sent["messages"] == [{"role": "system", "content": "sys"}, {"role": "user", "content": "ask"}]
        assert sent["response_format"]["json_schema"] == {"name": "answer", "strict": True, "schema": SCHEMA}
        assert SECRET not in request.content.decode()

    @pytest.mark.parametrize("status,kind", [(401, "bad_key"), (403, "bad_key"), (402, "no_credit"),
                                             (413, "too_long"), (429, "busy"), (500, "failed")])
    def test_errors_become_safe_messages(self, status, kind):
        with pytest.raises(ProviderError) as caught:
            run(providers.call_chat("openrouter", providers.OPENROUTER_URL, SECRET, "m", "s", "p", SCHEMA,
                                    transport=transport(status, {"error": {"message": f"bad key {SECRET}"}})))
        assert caught.value.kind == kind and caught.value.provider == "openrouter"
        assert SECRET not in str(caught.value)

    def test_unreachable_refused_too_long_and_malformed(self):
        def ask(**kwargs):
            return run(providers.call_chat("openai", providers.OPENAI_URL, SECRET, "m", "s", "p", SCHEMA, **kwargs))
        cases = [
            (transport(error=httpx.ConnectError("no route")), "unreachable"),
            (transport(body=chat_answer(finish="content_filter")), "refused"),
            (transport(body=chat_answer(refusal="I can't help with that")), "refused"),
            (transport(body=chat_answer(finish="length")), "too_long"),
            (transport(body={"choices": []}), "failed"),
            (transport(body="not json"), "failed"),
        ]
        for mock, kind in cases:
            with pytest.raises(ProviderError) as caught:
                ask(transport=mock)
            assert caught.value.kind == kind

    def test_check_asks_without_spending(self):
        seen = []
        run(providers.check_chat("openrouter", f"{providers.OPENROUTER_URL}/key", SECRET,
                                 transport=transport(body={"data": {}}, seen=seen)))
        assert seen[0].method == "GET" and seen[0].headers["authorization"] == f"Bearer {SECRET}"
        with pytest.raises(ProviderError) as caught:
            run(providers.check_chat("openai", f"{providers.OPENAI_URL}/models", SECRET, transport=transport(401)))
        assert caught.value.kind == "bad_key"


class TestGemini:
    def answer(self, reason="STOP", parts=None):
        parts = parts if parts is not None else [{"text": "musing", "thought": True}, {"text": '{"answer": "yes"}'}]
        return {"candidates": [{"finishReason": reason, "content": {"parts": parts}}],
                "usageMetadata": {"promptTokenCount": 50, "candidatesTokenCount": 10, "thoughtsTokenCount": 5}}

    def test_request_and_reply(self):
        seen = []
        reply = run(providers.call_gemini(SECRET, "gemini-3.5-flash", "sys", "ask", SCHEMA,
                                          transport=transport(body=self.answer(), seen=seen)))
        assert reply == Reply('{"answer": "yes"}', 50, 15, "gemini-3.5-flash")
        request = seen[0]
        assert request.url.path.endswith("/models/gemini-3.5-flash:generateContent")
        assert request.headers["x-goog-api-key"] == SECRET and SECRET not in str(request.url)
        sent = json.loads(request.content)
        assert sent["systemInstruction"] == {"parts": [{"text": "sys"}]}
        assert sent["generationConfig"]["responseMimeType"] == "application/json"
        assert "additionalProperties" not in json.dumps(sent["generationConfig"]["responseSchema"])
        assert sent["generationConfig"]["responseSchema"]["required"] == ["answer"]

    def test_refusals_and_limits(self):
        for body, kind in [({"candidates": []}, "refused"), (self.answer("SAFETY"), "refused"),
                           (self.answer("MAX_TOKENS"), "too_long")]:
            with pytest.raises(ProviderError) as caught:
                run(providers.call_gemini(SECRET, "m", "s", "p", SCHEMA, transport=transport(body=body)))
            assert caught.value.kind == kind

    def test_check(self):
        seen = []
        run(providers.check_gemini(SECRET, transport=transport(body={"models": []}, seen=seen)))
        assert seen[0].headers["x-goog-api-key"] == SECRET
        with pytest.raises(ProviderError):
            run(providers.check_gemini(SECRET, transport=transport(403)))


def a_message(text='{"answer": "yes"}', stop_reason="end_turn"):
    return SimpleNamespace(stop_reason=stop_reason, model="claude-served",
                           content=[SimpleNamespace(type="thinking", thinking=""),
                                    SimpleNamespace(type="text", text=text)],
                           usage=SimpleNamespace(input_tokens=200, output_tokens=40))


class FakeAnthropic:
    """Stands in for AsyncAnthropic: records what it was asked and answers or raises."""

    def __init__(self, answer=None, error=None):
        self.answer, self.error, self.calls, self.key = answer or a_message(), error, [], None
        self.messages = SimpleNamespace(create=self._plain)
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._beta))
        self.models = SimpleNamespace(list=self._list)

    def client_for(self, key):
        self.key = key
        return self

    async def _answer(self, door, kwargs):
        self.calls.append((door, kwargs))
        if self.error:
            raise self.error
        return self.answer

    async def _plain(self, **kwargs):
        return await self._answer("messages", kwargs)

    async def _beta(self, **kwargs):
        return await self._answer("beta", kwargs)

    async def _list(self, **kwargs):
        return await self._answer("models", kwargs)


def status_error(kind, status):
    response = httpx.Response(status, request=httpx.Request("POST", "https://api.anthropic.com/v1/messages"))
    return kind("nope", response=response, body=None)


class TestAnthropic:
    def test_a_model_with_fallbacks_goes_through_the_beta_door(self):
        fake = FakeAnthropic()
        reply = run(providers.call_anthropic(SECRET, "claude-sonnet-5-5", "sys", "ask", SCHEMA,
                                             client_for=fake.client_for))
        assert reply == Reply('{"answer": "yes"}', 200, 40, "claude-served") and fake.key == SECRET
        door, sent = fake.calls[0]
        assert door == "beta" and sent["betas"] == [providers.FALLBACK_BETA] and sent["fallbacks"] == "default"
        assert sent["model"] == "claude-sonnet-5-5" and sent["system"] == "sys"
        assert sent["messages"] == [{"role": "user", "content": "ask"}]
        assert sent["output_config"] == {"format": {"type": "json_schema", "schema": SCHEMA}}
        assert "thinking" not in sent and "temperature" not in sent

    def test_other_models_use_the_plain_door(self):
        fake = FakeAnthropic()
        run(providers.call_anthropic(SECRET, "claude-haiku-5-5", "s", "p", SCHEMA, client_for=fake.client_for))
        door, sent = fake.calls[0]
        assert door == "messages" and "fallbacks" not in sent and "betas" not in sent

    def test_stop_reasons(self):
        for reason, kind in [("refusal", "refused"), ("max_tokens", "too_long")]:
            fake = FakeAnthropic(a_message(stop_reason=reason))
            with pytest.raises(ProviderError) as caught:
                run(providers.call_anthropic(SECRET, "claude-haiku-5-5", "s", "p", SCHEMA,
                                             client_for=fake.client_for))
            assert caught.value.kind == kind

    def test_sdk_errors(self):
        connection = anthropic.APIConnectionError(request=httpx.Request("POST", "https://api.anthropic.com"))
        cases = [(status_error(anthropic.AuthenticationError, 401), "bad_key"),
                 (status_error(anthropic.PermissionDeniedError, 403), "bad_key"),
                 (status_error(anthropic.RateLimitError, 429), "busy"),
                 (status_error(anthropic.APIStatusError, 413), "too_long"),
                 (status_error(anthropic.InternalServerError, 500), "failed"),
                 (connection, "unreachable")]
        for error, kind in cases:
            with pytest.raises(ProviderError) as caught:
                run(providers.call_anthropic(SECRET, "claude-haiku-5-5", "s", "p", SCHEMA,
                                             client_for=FakeAnthropic(error=error).client_for))
            assert caught.value.kind == kind and SECRET not in str(caught.value)

    def test_check(self):
        fake = FakeAnthropic()
        run(providers.check_anthropic(SECRET, client_for=fake.client_for))
        assert fake.calls == [("models", {"limit": 1})]
        connection = anthropic.APIConnectionError(request=httpx.Request("GET", "https://api.anthropic.com"))
        for error, kind in [(status_error(anthropic.AuthenticationError, 401), "bad_key"),
                            (status_error(anthropic.InternalServerError, 500), "failed"),
                            (connection, "unreachable")]:
            with pytest.raises(ProviderError) as caught:
                run(providers.check_anthropic(SECRET, client_for=FakeAnthropic(error=error).client_for))
            assert caught.value.kind == kind


class TestOneDoor:
    def test_call_and_check_pick_the_adapter(self, monkeypatch):
        seen = []

        async def note(*args, **kwargs):
            seen.append(args)
            return Reply("{}", 1, 1, "m")

        for name in ("call_anthropic", "call_gemini", "call_chat", "check_anthropic", "check_gemini", "check_chat"):
            monkeypatch.setattr(providers, name, note)
        for provider in ai_keys.PROVIDERS:
            run(providers.call(provider, SECRET, "m", "s", "p", SCHEMA))
            run(providers.check_key(provider, SECRET))
        assert ("openrouter", providers.OPENROUTER_URL, SECRET, "m", "s", "p", SCHEMA) in seen
        assert ("openai", providers.OPENAI_URL, SECRET, "m", "s", "p", SCHEMA) in seen
        assert ("openrouter", f"{providers.OPENROUTER_URL}/key", SECRET) in seen
        assert ("openai", f"{providers.OPENAI_URL}/models", SECRET) in seen
        assert len(seen) == 8


@pytest.fixture
def answers(monkeypatch):
    """Replace the provider call: records each call and answers with JSON text."""
    box = SimpleNamespace(calls=[], text='{"answer": "yes"}', error=None, tokens=(1000, 200))

    async def call(provider, key, model, system, prompt, schema, pictures=()):
        box.calls.append(SimpleNamespace(provider=provider, key=key, model=model, system=system, prompt=prompt))
        if box.error:
            raise box.error
        return Reply(box.text, box.tokens[0], box.tokens[1], model)

    monkeypatch.setattr(providers, "call", call)
    return box


class TestChoices:
    def test_no_key_means_not_connected(self, db, test_user, ai_master_key):
        with pytest.raises(ai_gateway.AiNotConnected):
            ai_gateway.choice_for(db, test_user, "deep")
        assert ai_gateway.settings_dict(db, test_user) == {
            "provider": None, "deep_model": None, "quick_model": None, "monthly_cap_cents": 500,
            "tone": "direct", "models": []}

    def test_defaults_then_saved_choices(self, db, test_user, ai_master_key):
        ai_keys.store_key(db, test_user, "openai", SECRET)
        ai_keys.store_key(db, test_user, "anthropic", SECRET)
        # With nothing saved, the first provider in the listed order that has a key
        assert ai_gateway.choice_for(db, test_user, "deep").model == "claude-sonnet-5-5"
        assert ai_gateway.choice_for(db, test_user, "quick").model == "claude-haiku-5-5"
        ai_gateway.change_settings(db, test_user, {"provider": "openai", "deep_model": "gpt-6.2-sol",
                                                   "tone": "gentle", "monthly_cap_cents": 250})
        choice = ai_gateway.choice_for(db, test_user, "deep")
        assert (choice.provider, choice.model, choice.key.provider) == ("openai", "gpt-6.2-sol", "openai")
        told = ai_gateway.settings_dict(db, test_user)
        assert told["quick_model"] == "gpt-6-luna" and told["tone"] == "gentle" and told["monthly_cap_cents"] == 250
        assert [item["id"] for item in told["models"]] == [item["id"] for item in catalog.models_of("openai")]

    def test_a_removed_key_falls_back_to_one_that_is_held(self, db, test_user, ai_master_key):
        ai_keys.store_key(db, test_user, "openai", SECRET)
        ai_keys.store_key(db, test_user, "gemini", SECRET)
        ai_gateway.change_settings(db, test_user, {"provider": "openai", "deep_model": "gpt-6.2-sol"})
        ai_keys.delete_key(db, test_user, "openai")
        choice = ai_gateway.choice_for(db, test_user, "deep")
        # The model saved for OpenAI is not carried over to another provider
        assert (choice.provider, choice.model) == ("gemini", "gemini-3.5-flash")

    def test_off_without_a_master_key(self, db, test_user, ai_master_key, monkeypatch):
        ai_keys.store_key(db, test_user, "openai", SECRET)
        monkeypatch.setattr(ai_gateway.settings, "AI_KEYS_MASTER_KEY", "")
        with pytest.raises(ai_gateway.AiNotConnected):
            ai_gateway.choice_for(db, test_user, "deep")


class TestComplete:
    def test_spends_the_callers_key_and_records_the_call(self, db, test_user, ai_master_key, answers, caplog):
        ai_keys.store_key(db, test_user, "anthropic", SECRET)
        caplog.set_level("DEBUG")
        result = run(ai_gateway.complete(db, test_user, "script_review", "sys", "ask", SCHEMA))
        db.commit()
        assert result.data == {"answer": "yes"} and result.model_label == "Claude Sonnet 5.5"
        assert result.cost_microdollars == 1000 * 2 + 200 * 10
        call = answers.calls[0]
        assert (call.provider, call.key, call.model) == ("anthropic", SECRET, "claude-sonnet-5-5")
        usage = db.query(AiUsage).one()
        assert (usage.user_id, usage.task, usage.input_tokens, usage.output_tokens) == (
            test_user.id, "script_review", 1000, 200)
        assert usage.cost_microdollars == 4000 and usage.storyboard_id is None
        key = ai_keys.key_row(db, test_user.id, "anthropic")
        assert key.last_used_for == "script_review" and key.last_used_at is not None
        assert SECRET not in caplog.text
        assert ai_gateway.usage_summary(db, test_user.id) == {"spent_microdollars": 4000,
                                                              "calls": {"script_review": 1}}

    def test_quick_tier_uses_the_quick_model(self, db, test_user, ai_master_key, answers):
        ai_keys.store_key(db, test_user, "anthropic", SECRET)
        run(ai_gateway.complete(db, test_user, "ask", "s", "p", SCHEMA, tier="quick"))
        assert answers.calls[0].model == "claude-haiku-5-5"

    def test_stops_at_the_monthly_limit(self, db, test_user, ai_master_key, answers):
        ai_keys.store_key(db, test_user, "anthropic", SECRET)
        ai_gateway.change_settings(db, test_user, {"monthly_cap_cents": 1})
        answers.tokens = (5000, 0)   # one cent on Sonnet
        run(ai_gateway.complete(db, test_user, "script_review", "s", "p", SCHEMA))
        db.commit()
        with pytest.raises(ai_gateway.OverMonthlyLimit):
            run(ai_gateway.complete(db, test_user, "script_review", "s", "p", SCHEMA))
        assert len(answers.calls) == 1

    def test_last_months_spend_does_not_count(self, db, test_user):
        now = datetime(2026, 12, 16, tzinfo=timezone.utc)
        for when, cost in [(now - timedelta(days=20), 9000), (now - timedelta(days=2), 700)]:
            db.add(AiUsage(user_id=test_user.id, provider="openai", model="m", task="t", input_tokens=1,
                           output_tokens=1, cost_microdollars=cost, created_at=when))
        db.commit()
        assert ai_gateway.spent_this_month(db, test_user.id, now) == 700

    def test_too_many_calls_in_a_minute(self, db, test_user, ai_master_key, answers, monkeypatch):
        ai_keys.store_key(db, test_user, "anthropic", SECRET)
        monkeypatch.setattr(ai_gateway.settings, "AI_CALLS_PER_MINUTE", 2)
        for _ in range(2):
            run(ai_gateway.complete(db, test_user, "t", "s", "p", SCHEMA))
        with pytest.raises(ai_gateway.TooManyCalls):
            run(ai_gateway.complete(db, test_user, "t", "s", "p", SCHEMA))

    def test_not_connected_and_provider_errors(self, db, test_user, ai_master_key, answers):
        with pytest.raises(ai_gateway.AiNotConnected):
            run(ai_gateway.complete(db, test_user, "t", "s", "p", SCHEMA))
        ai_keys.store_key(db, test_user, "openai", SECRET)
        answers.error = ProviderError("openai", "busy")
        with pytest.raises(ProviderError):
            run(ai_gateway.complete(db, test_user, "t", "s", "p", SCHEMA))
        assert db.query(AiUsage).count() == 0

    def test_an_answer_that_is_not_a_json_object_fails(self, db, test_user, ai_master_key, answers):
        ai_keys.store_key(db, test_user, "openai", SECRET)
        for text in ("not json", "[1, 2]"):
            answers.text = text
            with pytest.raises(ProviderError) as caught:
                run(ai_gateway.complete(db, test_user, "t", "s", "p", SCHEMA))
            assert caught.value.kind == "failed"

    def test_estimate(self, db, test_user, ai_master_key):
        ai_keys.store_key(db, test_user, "anthropic", SECRET)
        choice = ai_gateway.choice_for(db, test_user, "deep")
        assert ai_gateway.estimate_microdollars(choice, "s" * 2000, "p" * 2000, 3000) == 1000 * 2 + 3000 * 10


class TestPictures:
    """Stills sent with a prompt (issue #678), in each provider's own shape."""
    PICTURES = [providers.Picture("image/jpeg", "AAAA", "Clip 1 at 0:04:"), providers.Picture("image/jpeg", "BBBB")]

    def test_chat(self):
        seen = []
        run(providers.call_chat("openai", providers.OPENAI_URL, SECRET, "m", "s", "ask", SCHEMA,
                                transport=transport(body=chat_answer(), seen=seen), pictures=self.PICTURES))
        content = json.loads(seen[0].content)["messages"][1]["content"]
        assert content[0] == {"type": "text", "text": "ask"}
        assert content[1] == {"type": "text", "text": "Clip 1 at 0:04:"}
        assert content[2] == {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,AAAA", "detail": "low"}}
        assert content[3]["image_url"]["url"].endswith("BBBB") and len(content) == 4

    def test_gemini(self):
        seen = []
        answer = {"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": "{}"}]}}]}
        run(providers.call_gemini(SECRET, "m", "s", "ask", SCHEMA, transport=transport(body=answer, seen=seen),
                                  pictures=self.PICTURES))
        parts = json.loads(seen[0].content)["contents"][0]["parts"]
        assert parts == [{"text": "ask"}, {"text": "Clip 1 at 0:04:"},
                         {"inlineData": {"mimeType": "image/jpeg", "data": "AAAA"}},
                         {"inlineData": {"mimeType": "image/jpeg", "data": "BBBB"}}]

    def test_anthropic(self):
        fake = FakeAnthropic()
        run(providers.call_anthropic(SECRET, "claude-haiku-5-5", "s", "ask", SCHEMA, client_for=fake.client_for,
                                     pictures=self.PICTURES))
        content = fake.calls[0][1]["messages"][0]["content"]
        assert content[0] == {"type": "text", "text": "ask"} and content[1]["text"] == "Clip 1 at 0:04:"
        assert content[2] == {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": "AAAA"}}
        assert content[3]["source"]["data"] == "BBBB"

    def test_the_gateway_passes_them_on_and_estimates_them(self, db, test_user, ai_master_key, monkeypatch):
        ai_keys.store_key(db, test_user, "anthropic", SECRET)
        seen = []

        async def call(provider, key, model, system, prompt, schema, pictures=()):
            seen.append(list(pictures))
            return Reply('{"answer": "yes"}', 10, 10, model)

        monkeypatch.setattr(providers, "call", call)
        run(ai_gateway.complete(db, test_user, "footage_brief", "s", "p", SCHEMA, pictures=self.PICTURES))
        assert seen == [self.PICTURES]
        choice = ai_gateway.choice_for(db, test_user, "quick")
        plain = ai_gateway.estimate_microdollars(choice, "s" * 400, "p" * 400, 100)
        assert ai_gateway.estimate_microdollars(choice, "s" * 400, "p" * 400, 100, pictures=10) > plain
