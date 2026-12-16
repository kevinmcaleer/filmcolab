"""AI on your account (issues #158, #160, #624, #625): keys go in and never come back out."""
import asyncio
import json
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from app.api import ai as ai_api
from app.models import AiProviderKey
from app.services import ai_keys
from app.services.ai_gateway import providers
from app.services.ai_gateway.providers import ProviderError

SECRET = "sk-test-0123456789abcdefWXYZ"
PASSWORD = "testpassword123"


@pytest.fixture
def checked(monkeypatch):
    """Replace the provider's key check; set `.error` to have it turn the key down."""
    class Box:
        calls, error = [], None
    box = Box()
    box.calls = []

    async def check_key(provider, key):
        box.calls.append((provider, key))
        if box.error:
            raise box.error

    monkeypatch.setattr(providers, "check_key", check_key)
    return box


@pytest.fixture(autouse=True)
def no_waiting_connections():
    ai_api._openrouter_waiting.clear()
    yield
    ai_api._openrouter_waiting.clear()


def put_key(client, headers, provider="anthropic", key=SECRET, password=PASSWORD):
    return client.put(f"/api/me/ai/keys/{provider}", json={"key": key, "password": password}, headers=headers)


def held(body, provider):
    return next(item for item in body["providers"] if item["provider"] == provider)["key"]


class TestReading:
    def test_nothing_connected(self, client, auth_headers, ai_master_key):
        body = client.get("/api/me/ai", headers=auth_headers).json()
        assert body["available"] is True
        assert [item["provider"] for item in body["providers"]] == list(ai_keys.PROVIDERS)
        assert all(item["key"] is None for item in body["providers"])
        assert body["settings"]["provider"] is None and body["usage"] == {"spent_microdollars": 0, "calls": {}}

    def test_off_without_a_master_key(self, client, auth_headers, checked):
        assert client.get("/api/me/ai", headers=auth_headers).json()["available"] is False
        answer = put_key(client, auth_headers)
        assert answer.status_code == 503 and "master key" in answer.json()["detail"]
        assert client.post("/api/me/ai/openrouter/start", json={"password": PASSWORD},
                           headers=auth_headers).status_code == 503

    def test_needs_a_session_not_an_api_token(self, client, auth_headers, ai_master_key, checked):
        token = client.post("/api/auth/tokens", json={"name": "Agent"}, headers=auth_headers).json()["token"]
        headers = {"Authorization": f"Bearer {token}"}
        assert client.get("/api/me/ai", headers=headers).status_code == 403
        assert put_key(client, headers).status_code == 403
        assert client.get("/api/me/ai").status_code in (401, 403)


class TestKeys:
    def test_a_key_is_checked_stored_and_never_returned(self, client, db, auth_headers, test_user, ai_master_key,
                                                         checked, caplog):
        caplog.set_level("DEBUG")
        answer = put_key(client, auth_headers, key=f"  {SECRET}  ")
        assert answer.status_code == 200 and checked.calls == [("anthropic", SECRET)]
        key = held(answer.json(), "anthropic")
        assert key["last4"] == "WXYZ" and key["last_used_at"] is None
        row = db.query(AiProviderKey).one()
        assert row.user_id == test_user.id and SECRET.encode() not in row.ciphertext
        assert ai_keys.reveal(db, row) == SECRET
        again = client.get("/api/me/ai", headers=auth_headers)
        for text in (answer.text, again.text, caplog.text):
            assert SECRET not in text
        assert again.json()["settings"]["provider"] == "anthropic"

    def test_replacing_keeps_one_row(self, client, db, auth_headers, ai_master_key, checked):
        put_key(client, auth_headers)
        answer = put_key(client, auth_headers, key="sk-test-another-key-1234abcd")
        assert held(answer.json(), "anthropic")["last4"] == "abcd" and db.query(AiProviderKey).count() == 1

    def test_the_password_is_asked_again(self, client, db, auth_headers, ai_master_key, checked):
        answer = put_key(client, auth_headers, password="not-my-password")
        assert answer.status_code == 403 and answer.json()["detail"] == ai_api.WRONG_PASSWORD
        assert checked.calls == [] and db.query(AiProviderKey).count() == 0

    def test_a_key_the_provider_turns_down_is_not_kept(self, client, db, auth_headers, ai_master_key, checked):
        checked.error = ProviderError("anthropic", "bad_key")
        answer = put_key(client, auth_headers)
        assert answer.status_code == 400 and "Anthropic turned the key down" in answer.json()["detail"]
        assert SECRET not in answer.text and db.query(AiProviderKey).count() == 0

    def test_what_cannot_be_pasted(self, client, auth_headers, ai_master_key, checked):
        assert put_key(client, auth_headers, provider="openrouter").status_code == 422
        assert put_key(client, auth_headers, provider="mystery").status_code == 422
        for key in ("short", "k" * 401):
            answer = put_key(client, auth_headers, key=key)
            assert answer.status_code == 400 and answer.json()["detail"] == ai_api.NOT_A_KEY
            assert key not in answer.text
        assert checked.calls == []

    def test_removing(self, client, db, auth_headers, ai_master_key, checked):
        put_key(client, auth_headers, provider="openai")
        answer = client.delete("/api/me/ai/keys/openai", headers=auth_headers)
        assert answer.status_code == 200 and held(answer.json(), "openai") is None
        assert db.query(AiProviderKey).count() == 0
        assert client.delete("/api/me/ai/keys/openai", headers=auth_headers).status_code == 404

    def test_one_persons_key_is_not_anothers(self, client, auth_headers, premium_auth_headers, ai_master_key,
                                             checked):
        put_key(client, auth_headers)
        other = client.get("/api/me/ai", headers=premium_auth_headers).json()
        assert held(other, "anthropic") is None
        assert client.delete("/api/me/ai/keys/anthropic", headers=premium_auth_headers).status_code == 404


class TestSettings:
    def test_choices_are_saved_to_the_account(self, client, auth_headers, ai_master_key, checked):
        put_key(client, auth_headers)
        answer = client.put("/api/me/ai/settings", headers=auth_headers, json={
            "deep_model": "claude-opus-5-5", "tone": "gentle", "monthly_cap_cents": 1200})
        assert answer.status_code == 200
        saved = client.get("/api/me/ai", headers=auth_headers).json()["settings"]
        assert (saved["provider"], saved["deep_model"], saved["quick_model"]) == (
            "anthropic", "claude-opus-5-5", "claude-haiku-5-5")
        assert saved["tone"] == "gentle" and saved["monthly_cap_cents"] == 1200

    def test_a_model_must_be_offered_for_the_provider(self, client, auth_headers, ai_master_key, checked):
        put_key(client, auth_headers)
        for body in ({"deep_model": "gpt-6.2-sol"}, {"quick_model": "made-up"},
                     {"provider": "openai", "deep_model": "claude-opus-5-5"}):
            answer = client.put("/api/me/ai/settings", json=body, headers=auth_headers)
            assert answer.status_code == 400 and "isn't offered" in answer.json()["detail"]
        for body in ({"tone": "rude"}, {"monthly_cap_cents": -1}, {"provider": "mystery"}):
            assert client.put("/api/me/ai/settings", json=body, headers=auth_headers).status_code == 422

    def test_a_limit_can_be_set_before_any_key(self, client, auth_headers, ai_master_key):
        answer = client.put("/api/me/ai/settings", json={"monthly_cap_cents": 0}, headers=auth_headers)
        assert answer.status_code == 200 and answer.json()["settings"]["monthly_cap_cents"] == 0
        assert client.put("/api/me/ai/settings", json={"deep_model": "claude-opus-5-5"},
                          headers=auth_headers).status_code == 400


class TestOpenRouter:
    def start(self, client, headers, password=PASSWORD):
        return client.post("/api/me/ai/openrouter/start", json={"password": password}, headers=headers)

    def test_start_sends_a_challenge_and_keeps_the_verifier(self, client, auth_headers, test_user, ai_master_key):
        answer = self.start(client, auth_headers)
        assert answer.status_code == 200
        url = urlparse(answer.json()["url"])
        query = parse_qs(url.query)
        assert f"{url.scheme}://{url.netloc}{url.path}" == ai_api.OPENROUTER_AUTH
        assert query["callback_url"] == [ai_api.callback_url()] and query["callback_url"][0].endswith(
            "/profile/openrouter")
        assert query["code_challenge_method"] == ["S256"] and query["limit"] == ["5"]
        verifier, _ = ai_api._openrouter_waiting[test_user.id]
        assert query["code_challenge"] == [ai_api._challenge(verifier)]
        assert verifier not in answer.text
        assert self.start(client, auth_headers, "wrong").status_code == 403

    def test_finish_stores_the_key_and_chooses_openrouter(self, client, db, auth_headers, test_user, ai_master_key,
                                                          monkeypatch):
        seen = []

        async def exchange(code, verifier, transport=None):
            seen.append((code, verifier))
            return "sk-or-v1-0123456789abcdef9876"

        monkeypatch.setattr(ai_api, "exchange_code", exchange)
        self.start(client, auth_headers)
        verifier, _ = ai_api._openrouter_waiting[test_user.id]
        answer = client.post("/api/me/ai/openrouter/finish", json={"code": "one-time"}, headers=auth_headers)
        assert answer.status_code == 200 and seen == [("one-time", verifier)]
        assert held(answer.json(), "openrouter")["last4"] == "9876"
        assert answer.json()["settings"]["provider"] == "openrouter" and "sk-or-v1" not in answer.text
        # The code works once
        again = client.post("/api/me/ai/openrouter/finish", json={"code": "one-time"}, headers=auth_headers)
        assert again.status_code == 400 and again.json()["detail"] == ai_api.OPENROUTER_FAILED

    def test_finish_without_a_start_or_after_ten_minutes(self, client, auth_headers, test_user, ai_master_key,
                                                         monkeypatch):
        assert client.post("/api/me/ai/openrouter/finish", json={"code": "x"},
                           headers=auth_headers).status_code == 400
        self.start(client, auth_headers)
        verifier, expires = ai_api._openrouter_waiting[test_user.id]
        monkeypatch.setattr(ai_api.time, "monotonic", lambda: expires + 1)
        assert client.post("/api/me/ai/openrouter/finish", json={"code": "x"},
                           headers=auth_headers).status_code == 400

    def test_finish_when_openrouter_gives_no_key(self, client, db, auth_headers, ai_master_key, monkeypatch):
        async def exchange(code, verifier, transport=None):
            raise ProviderError("openrouter", "failed")

        monkeypatch.setattr(ai_api, "exchange_code", exchange)
        self.start(client, auth_headers)
        answer = client.post("/api/me/ai/openrouter/finish", json={"code": "x"}, headers=auth_headers)
        assert answer.status_code == 400 and db.query(AiProviderKey).count() == 0

    def test_exchange(self):
        seen = []

        def handler(request):
            seen.append(request)
            return httpx.Response(200, json={"key": "sk-or-v1-0123456789abcdef9876"})

        key = asyncio.run(ai_api.exchange_code("code", "verifier", transport=httpx.MockTransport(handler)))
        assert key == "sk-or-v1-0123456789abcdef9876" and str(seen[0].url) == ai_api.OPENROUTER_EXCHANGE
        assert json.loads(seen[0].content) == {"code": "code", "code_verifier": "verifier",
                                               "code_challenge_method": "S256"}

        def fails(answer):
            with pytest.raises(ProviderError) as caught:
                asyncio.run(ai_api.exchange_code("code", "verifier", transport=httpx.MockTransport(answer)))
            return caught.value.kind

        assert fails(lambda request: httpx.Response(403, json={"error": "no"})) == "failed"
        assert fails(lambda request: httpx.Response(200, json={"key": "tiny"})) == "failed"
        assert fails(lambda request: httpx.Response(200, text="not json")) == "unreachable"

        def down(request):
            raise httpx.ConnectError("no route")
        assert fails(down) == "unreachable"
