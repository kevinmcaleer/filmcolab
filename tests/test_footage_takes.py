"""The best take by delivery (issue #679)."""
import asyncio
import json
from types import SimpleNamespace

import pytest

from app.models import AiUsage, CollaborationRole, Storyboard, StoryboardCollaborator
from app.services import ai_keys, footage_takes
from app.services.ai_gateway import providers
from app.services.ai_gateway.providers import ProviderError, Reply

SECRET = "sk-test-0123456789abcdefWXYZ"
LINES = [
    {"line": "So the left leg wobbles.", "takes": [
        {"clip": "C0001", "seconds": 3.2, "rate": 1.6, "words": "so the um left (pause 1.1s) leg wobbles"},
        {"clip": "C0002", "seconds": 2.1, "rate": 2.4, "words": "so the left leg wobbles"},
    ]},
    {"line": "The fix is a second bracket.", "takes": [
        {"clip": "C0003", "seconds": 2.5, "rate": 2.4, "words": "the fix is a second bracket"},
        {"clip": "C0004", "seconds": 2.4, "rate": 2.5, "words": "the fix is a second bracket"},
    ]},
]
ANSWER = {"picks": [
    {"line": 1, "take": 2, "why": "No filler and no pause"},
    {"line": 1, "take": 1, "why": "A second pick for line 1 is ignored"},
    {"line": 2, "take": 3, "why": "No such take"},
    {"line": 7, "take": 1, "why": "No such line"},
    "not an object",
]}


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(title="Open Duck Episode 5", user_id=test_user.id)
    db.add(storyboard)
    db.commit()
    return storyboard


@pytest.fixture
def model(monkeypatch):
    box = SimpleNamespace(calls=[], answer=ANSWER, error=None)

    async def call(provider, key, model, system, prompt, schema, pictures=()):
        box.calls.append(SimpleNamespace(model=model, prompt=prompt))
        if box.error:
            raise box.error
        return Reply(json.dumps(box.answer), 800, 120, model)

    monkeypatch.setattr(providers, "call", call)
    return box


@pytest.fixture
def connected(db, test_user, ai_master_key):
    return ai_keys.store_key(db, test_user, "anthropic", SECRET)


def url(project) -> str:
    return f"/api/storyboards/{project.id}/footage/best-takes"


def test_the_prompt_numbers_lines_and_takes(project):
    prompt = footage_takes.takes_prompt(project, LINES)
    assert "Line 1: So the left leg wobbles." in prompt
    assert "Take 1: C0001, 3.2 s, 1.6 words a second" in prompt and "(pause 1.1s)" in prompt
    assert "Line 2: The fix is a second bracket." in prompt


def test_picks_are_checked():
    picks = footage_takes.picks_from(ANSWER, LINES)
    assert [pick.as_dict() for pick in picks] == [{"line": 0, "take": 1, "why": "No filler and no pause"}]
    assert footage_takes.picks_from({"picks": [{"line": "x", "take": 1}]}, LINES) == []


class TestEndpoint:
    def test_picks(self, client, db, auth_headers, project, connected, model):
        answer = client.post(url(project), json={"lines": LINES}, headers=auth_headers)
        assert answer.status_code == 200
        body = answer.json()
        assert body["picks"] == [{"line": 0, "take": 1, "why": "No filler and no pause"}]
        assert body["model_label"] == "Claude Haiku 5.5" and body["cost_microdollars"] > 0
        assert db.query(AiUsage).one().task == footage_takes.TASK

    def test_checked(self, client, auth_headers, project, connected, model):
        one = [{"line": "x", "takes": LINES[0]["takes"][:1]}]
        assert client.post(url(project), json={"lines": one}, headers=auth_headers).status_code == 422
        assert client.post(url(project), json={"lines": []}, headers=auth_headers).status_code == 422
        model.answer = {"picks": []}
        assert client.post(url(project), json={"lines": LINES}, headers=auth_headers).status_code == 502
        model.error = ProviderError("anthropic", "busy")
        assert client.post(url(project), json={"lines": LINES}, headers=auth_headers).status_code == 502

    def test_before_a_key(self, client, auth_headers, project, ai_master_key, model):
        assert client.post(url(project), json={"lines": LINES}, headers=auth_headers).status_code == 409

    def test_viewers(self, client, db, premium_auth_headers, premium_user, project, connected, model):
        db.add(StoryboardCollaborator(storyboard_id=project.id, user_id=premium_user.id,
                                      role=CollaborationRole.VIEWER))
        db.commit()
        assert client.post(url(project), json={"lines": LINES}, headers=premium_auth_headers).status_code == 403
        assert model.calls == []


def test_the_service_checks(db, test_user, project):
    with pytest.raises(ValueError):
        asyncio.run(footage_takes.best_takes(db, project, test_user, []))
    with pytest.raises(ValueError):
        asyncio.run(footage_takes.best_takes(db, project, test_user, LINES * 21))
    with pytest.raises(ValueError):
        asyncio.run(footage_takes.best_takes(db, project, test_user, [{"line": "x", "takes": [{}]}]))
