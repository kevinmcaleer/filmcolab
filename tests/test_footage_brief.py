"""Footage brief (epic #674, issues #676 and #677): clip summaries and scenes from the caller's own AI model."""
import asyncio
import base64
import json
from types import SimpleNamespace

import pytest

from app.models import AiUsage, Card, CardType, CollaborationRole, Storyboard, StoryboardCollaborator
from app.services import ai_keys, footage_brief
from app.services.ai_gateway import providers
from app.services.ai_gateway.providers import ProviderError, Reply
from app.services.api_tokens import create_api_token

SECRET = "sk-test-0123456789abcdefWXYZ"
CLIPS = [
    {"key": "/clips/C0001.MP4", "name": "C0001", "seconds": 151,
     "transcript": "so this is the left leg servo going in, two screws and then we test the range"},
    {"key": "/clips/C0002.MP4", "name": "C0002", "seconds": 40, "transcript": ""},
    {"key": "/clips/C0003.MP4", "name": "C0003", "seconds": 12, "transcript": "right where was I"},
]


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(title="Open Duck Episode 5", user_id=test_user.id)
    db.add(storyboard)
    db.commit()
    intro = Card(storyboard_id=storyboard.id, title="Intro", card_type=CardType.SCENE, position=0,
                 markdown_content="Say what we're building today")
    legs = Card(storyboard_id=storyboard.id, title="Building the legs", card_type=CardType.SCENE, position=1,
                markdown_content="// servos, brackets, range test")
    db.add_all([intro, legs])
    db.commit()
    shots = [
        Card(storyboard_id=storyboard.id, parent_card_id=intro.id, title="Hello", card_type=CardType.SHOT,
             position=0, markdown_content="Today we finish the duck."),
        Card(storyboard_id=storyboard.id, parent_card_id=legs.id, title="Fit the servo", card_type=CardType.SHOT,
             position=0, camera_direction="CLOSE UP", markdown_content="Two screws hold the servo."),
        Card(storyboard_id=storyboard.id, parent_card_id=legs.id, title="Range test", card_type=CardType.SHOT,
             position=1),
    ]
    db.add_all(shots)
    db.commit()
    return SimpleNamespace(storyboard=storyboard, intro=intro, legs=legs, shots=shots)


ANSWER = {"clips": [
    {"clip": 1, "summary": "Fits the left leg servo and tests its range", "scene": 2, "shot": 1,
     "confidence": 85, "reason": "Talks about the leg servo and screws"},
    {"clip": 2, "summary": "No speech", "scene": 0, "shot": 0, "confidence": 0, "reason": ""},
    {"clip": 3, "summary": "A restart", "scene": 7, "shot": 3, "confidence": 90, "reason": "Made up"},
    {"clip": 1, "summary": "A second answer for clip 1 is ignored", "scene": 1, "shot": 0, "confidence": 99,
     "reason": ""},
    {"clip": 9, "summary": "No such clip", "scene": 1, "shot": 0, "confidence": 50, "reason": ""},
    "not an object",
]}


@pytest.fixture
def model(monkeypatch):
    box = SimpleNamespace(calls=[], answer=ANSWER, error=None)

    async def call(provider, key, model, system, prompt, schema, pictures=()):
        box.calls.append(SimpleNamespace(provider=provider, model=model, system=system, prompt=prompt, schema=schema,
                                         pictures=list(pictures)))
        if box.error:
            raise box.error
        return Reply(json.dumps(box.answer), 1500, 300, model)

    monkeypatch.setattr(providers, "call", call)
    return box


@pytest.fixture
def connected(db, test_user, ai_master_key):
    return ai_keys.store_key(db, test_user, "anthropic", SECRET)


def url(project) -> str:
    return f"/api/storyboards/{project.storyboard.id}/footage/brief"


class TestPrompt:
    def test_the_plan_is_numbered_like_the_shoot_page(self, db, project):
        text = footage_brief.plan_text(footage_brief.plan_of(db, project.storyboard))
        assert "Scene 1: Intro" in text
        assert "Notes: Say what we're building today" in text
        assert "Shot 2.1: Fit the servo | CLOSE UP | Two screws hold the servo." in text
        assert "Shot 2.2: Range test" in text

    def test_an_empty_plan(self):
        assert footage_brief.plan_text([]) == "The project has no scenes yet."

    def test_clips_carry_name_length_and_words(self):
        text = footage_brief.clips_text(CLIPS)
        assert "Clip 1: C0001 (2:31)" in text
        assert "left leg servo" in text
        assert "Clip 2: C0002 (0:40)\n<words>\n(no words heard)" in text

    def test_long_text_is_cut(self):
        assert footage_brief._short("word " * 100, 20).endswith("…")
        assert len(footage_brief._short("word " * 100, 20)) == 20


class TestAnswers:
    def test_numbers_become_ids_and_nonsense_is_dropped(self, db, project):
        scenes = footage_brief.plan_of(db, project.storyboard)
        answers = footage_brief.answers_from(ANSWER, scenes, CLIPS)
        assert [answer.key for answer in answers] == [clip["key"] for clip in CLIPS]
        first, second, third = answers
        assert (first.scene_id, first.shot_id, first.confidence) == (project.legs.id, project.shots[1].id, 0.85)
        assert first.summary == "Fits the left leg servo and tests its range"
        assert (second.scene_id, second.shot_id, second.confidence) == (None, None, 0)
        # A scene that isn't there is not trusted, and its confidence goes
        assert (third.scene_id, third.shot_id, third.confidence) == (None, None, 0)

    def test_bad_numbers(self, db, project):
        scenes = footage_brief.plan_of(db, project.storyboard)
        data = {"clips": [{"clip": "x"}, {"clip": 1, "summary": "", "scene": "two", "shot": 0, "confidence": 5},
                          {"clip": 2, "summary": "Fine", "scene": 1, "shot": 4, "confidence": 250}]}
        answers = footage_brief.answers_from(data, scenes, CLIPS)
        assert len(answers) == 1
        assert (answers[0].scene_id, answers[0].shot_id, answers[0].confidence) == (project.intro.id, None, 1.0)


class TestEndpoint:
    def test_before_a_key(self, client, auth_headers, project, ai_master_key, model):
        answer = client.post(url(project), json={"clips": CLIPS}, headers=auth_headers)
        assert answer.status_code == 409 and "Connect an AI" in answer.json()["detail"]
        assert model.calls == []

    def test_a_brief(self, client, db, auth_headers, project, connected, model):
        answer = client.post(url(project), json={"clips": CLIPS}, headers=auth_headers)
        assert answer.status_code == 200
        body = answer.json()
        assert body["clips"][0] == {"key": "/clips/C0001.MP4", "summary": "Fits the left leg servo and tests its range",
                                    "scene_id": project.legs.id, "shot_id": project.shots[1].id,
                                    "confidence": 0.85, "reason": "Talks about the leg servo and screws"}
        assert body["model_label"] and body["cost_microdollars"] > 0
        call = model.calls[0]
        assert "Shot 2.1: Fit the servo" in call.prompt and "left leg servo" in call.prompt
        assert call.schema == footage_brief.SCHEMA
        usage = db.query(AiUsage).one()
        assert usage.task == footage_brief.TASK and usage.storyboard_id == project.storyboard.id

    def test_the_panel_signs_in_with_an_api_token(self, client, db, test_user, project, connected, model):
        _, token = create_api_token(db, test_user, "Final Cut")
        answer = client.post(url(project), json={"clips": CLIPS[:1]}, headers={"Authorization": f"Bearer {token}"})
        assert answer.status_code == 200 and len(model.calls) == 1

    def test_what_is_sent_is_checked(self, client, auth_headers, project, connected, model):
        assert client.post(url(project), json={"clips": []}, headers=auth_headers).status_code == 422
        many = [{**CLIPS[0], "key": f"/c/{n}"} for n in range(footage_brief.MAX_CLIPS + 1)]
        assert client.post(url(project), json={"clips": many}, headers=auth_headers).status_code == 422
        twice = client.post(url(project), json={"clips": [CLIPS[0], CLIPS[0]]}, headers=auth_headers)
        assert twice.status_code == 400
        assert model.calls == []

    def test_an_empty_answer_is_a_failure(self, client, auth_headers, project, connected, model):
        model.answer = {"clips": []}
        assert client.post(url(project), json={"clips": CLIPS}, headers=auth_headers).status_code == 502

    def test_provider_errors_are_said_plainly(self, client, auth_headers, project, connected, model):
        model.error = ProviderError("anthropic", "failed")
        assert client.post(url(project), json={"clips": CLIPS}, headers=auth_headers).status_code == 502

    def test_viewers_and_strangers(self, client, db, premium_auth_headers, premium_user, pro_auth_headers, project,
                                   connected, model):
        db.add(StoryboardCollaborator(storyboard_id=project.storyboard.id, user_id=premium_user.id,
                                      role=CollaborationRole.VIEWER))
        db.commit()
        assert client.post(url(project), json={"clips": CLIPS}, headers=premium_auth_headers).status_code == 403
        assert client.post(url(project), json={"clips": CLIPS}, headers=pro_auth_headers).status_code in (403, 404)
        assert model.calls == []


def test_the_service_checks_the_count(db, test_user, project):
    with pytest.raises(ValueError):
        asyncio.run(footage_brief.brief(db, project.storyboard, test_user, []))
    with pytest.raises(ValueError):
        asyncio.run(footage_brief.brief(db, project.storyboard, test_user, CLIPS * 10))


# --- Stills from silent clips (issue #678) ------------------------------------

JPEG = base64.b64encode(b"\xff\xd8\xff\xe0" + b"\x00" * 60).decode()
SILENT = {"key": "/clips/C0002.MP4", "name": "C0002", "seconds": 40, "transcript": "",
          "frames": [{"seconds": 4, "jpeg": JPEG}, {"seconds": 36, "jpeg": JPEG}]}


def estimate_url(project) -> str:
    return f"/api/storyboards/{project.storyboard.id}/footage/brief/estimate"


class TestPictures:
    def test_stills_are_captioned_by_clip_and_time(self):
        pictures = footage_brief.pictures_of([CLIPS[0], SILENT])
        assert [picture.caption for picture in pictures] == ["Clip 2 at 0:04:", "Clip 2 at 0:36:"]
        assert all(picture.media_type == "image/jpeg" and picture.data == JPEG for picture in pictures)
        assert "2 still pictures from it follow" in footage_brief.clips_text([CLIPS[0], SILENT])
        assert "follow" not in footage_brief.clips_text(CLIPS)

    def test_only_small_jpegs(self):
        png = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 20).decode()
        huge = base64.b64encode(b"\xff\xd8\xff" + b"\x00" * footage_brief.MAX_FRAME_BYTES).decode()
        for bad in ("", "not base64 at all!", png, huge):
            assert not footage_brief.check_frame(bad)
            with pytest.raises(ValueError):
                footage_brief.pictures_of([{**SILENT, "frames": [{"seconds": 1, "jpeg": bad}]}])
        assert footage_brief.check_frame(JPEG)

    def test_how_many(self):
        five = [{"seconds": n, "jpeg": JPEG} for n in range(5)]
        with pytest.raises(ValueError):
            footage_brief.pictures_of([{**SILENT, "frames": five}])
        many = [{**SILENT, "key": f"/c/{n}", "frames": five[:4]} for n in range(9)]
        with pytest.raises(ValueError):
            footage_brief.pictures_of(many)

    def test_the_pictures_go_to_the_model(self, client, auth_headers, project, connected, model):
        answer = client.post(url(project), json={"clips": [CLIPS[0], SILENT]}, headers=auth_headers)
        assert answer.status_code == 200
        call = model.calls[0]
        assert [picture.caption for picture in call.pictures] == ["Clip 2 at 0:04:", "Clip 2 at 0:36:"]
        assert "camera directions" in call.system

    def test_bad_pictures_are_turned_away(self, client, auth_headers, project, connected, model):
        bad = {**SILENT, "frames": [{"seconds": 1, "jpeg": "aGVsbG8="}]}
        assert client.post(url(project), json={"clips": [bad]}, headers=auth_headers).status_code == 400
        five = {**SILENT, "frames": [{"seconds": n, "jpeg": JPEG} for n in range(5)]}
        assert client.post(url(project), json={"clips": [five]}, headers=auth_headers).status_code == 422
        assert model.calls == []


class TestEstimate:
    def test_before_a_key(self, client, auth_headers, project, ai_master_key, model):
        answer = client.post(estimate_url(project), json={"clips": [SILENT]}, headers=auth_headers)
        assert answer.status_code == 200 and answer.json() == {"connected": False}

    def test_pictures_cost_more_and_nothing_is_spent(self, client, db, auth_headers, project, connected, model):
        words = client.post(estimate_url(project), json={"clips": [CLIPS[1]]}, headers=auth_headers).json()
        seen = client.post(estimate_url(project), json={"clips": [SILENT]}, headers=auth_headers).json()
        assert words["connected"] and words["pictures"] == 0 and seen["pictures"] == 2
        assert seen["model_label"] == "Claude Haiku 5.5"
        assert seen["estimate_microdollars"] > words["estimate_microdollars"]
        assert model.calls == [] and db.query(AiUsage).count() == 0

    def test_bad_requests(self, client, auth_headers, project, connected, model):
        bad = {**SILENT, "frames": [{"seconds": 1, "jpeg": "aGVsbG8="}]}
        assert client.post(estimate_url(project), json={"clips": [bad]}, headers=auth_headers).status_code == 400
        twice = client.post(estimate_url(project), json={"clips": [SILENT, SILENT]}, headers=auth_headers)
        assert twice.status_code == 400
