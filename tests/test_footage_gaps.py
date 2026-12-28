"""Gaps in the footage turned into pickup shots (issue #705)."""
import asyncio
import json
from types import SimpleNamespace

import pytest

from app.models import AiUsage, Card, CardType, CollaborationRole, Storyboard, StoryboardCollaborator
from app.services import ai_keys, footage_gaps
from app.services.ai_gateway import providers
from app.services.ai_gateway.providers import ProviderError, Reply

SECRET = "sk-test-0123456789abcdefWXYZ"
CLIPS = [
    {"key": "/clips/C0001.MP4", "name": "C0001", "seconds": 120, "summary": "Explains soldering the board",
     "transcript": "[0:00] then I solder the board\n[0:20] and it works"},
]
ANSWER = {"gaps": [
    {"kind": "not_shown", "scene": 2, "after_shot": 1, "title": "Soldering close-up", "direction": "close up",
     "why": "He says he solders the board, but it is never shown"},
    {"kind": "story", "scene": 1, "after_shot": 0, "title": "## Finished duck walking", "direction": "B-ROLL",
     "why": "No hook in the first seconds"},
    {"kind": "cutaway", "scene": 2, "after_shot": 9, "title": "No such shot", "direction": "", "why": ""},
    {"kind": "made_up", "scene": 1, "after_shot": 0, "title": "Bad kind", "direction": "", "why": ""},
    {"kind": "missing", "scene": 5, "after_shot": 0, "title": "No such scene", "direction": "", "why": ""},
    {"kind": "missing", "scene": 1, "after_shot": 0, "title": "", "direction": "", "why": "No title"},
    "not an object",
]}


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(title="Open Duck Episode 5", user_id=test_user.id,
                            script_markdown="### Intro\n// Beat: Hook\n! TALKING HEAD\nHello.\n\n"
                                            "### Build\n// Beat: Setback\n! TALKING HEAD\nThen I solder the board.\n\n"
                                            "! B-ROLL\n## Testing\n")
    db.add(storyboard)
    db.commit()
    intro = Card(storyboard_id=storyboard.id, title="Intro", card_type=CardType.SCENE, position=1)
    build = Card(storyboard_id=storyboard.id, title="Build", card_type=CardType.SCENE, position=2)
    db.add_all([intro, build])
    db.commit()
    hello = Card(storyboard_id=storyboard.id, parent_card_id=intro.id, title="TALKING HEAD", card_type=CardType.SHOT,
                 position=1, camera_direction="TALKING HEAD", markdown_content="Hello.")
    solder = Card(storyboard_id=storyboard.id, parent_card_id=build.id, title="TALKING HEAD", card_type=CardType.SHOT,
                  position=1, camera_direction="TALKING HEAD", markdown_content="Then I solder the board.")
    testing = Card(storyboard_id=storyboard.id, parent_card_id=build.id, title="Testing", card_type=CardType.SHOT,
                   position=2, camera_direction="B-ROLL")
    db.add_all([hello, solder, testing])
    db.commit()
    return SimpleNamespace(storyboard=storyboard, intro=intro, build=build, hello=hello, solder=solder,
                           testing=testing)


@pytest.fixture
def model(monkeypatch):
    box = SimpleNamespace(calls=[], answer=ANSWER, error=None)

    async def call(provider, key, model, system, prompt, schema, pictures=()):
        box.calls.append(SimpleNamespace(model=model, system=system, prompt=prompt, schema=schema))
        if box.error:
            raise box.error
        return Reply(json.dumps(box.answer), 6000, 800, model)

    monkeypatch.setattr(providers, "call", call)
    return box


@pytest.fixture
def connected(db, test_user, ai_master_key):
    return ai_keys.store_key(db, test_user, "anthropic", SECRET)


def url(project, tail="") -> str:
    return f"/api/storyboards/{project.storyboard.id}/footage/gaps{tail}"


def body(project):
    return {"clips": CLIPS, "shots": [{"card_id": project.solder.id, "clips": ["C0001"]}]}


class TestPlan:
    def test_shots_carry_their_footage_and_scenes_their_beats(self, db, project):
        scenes = footage_gaps.plan_of(db, project.storyboard)
        text = footage_gaps.plan_text(scenes, {project.solder.id: ["C0001"]})
        assert "Scene 2: Build\n  Beats: Setback" in text
        assert "Shot 2.1: TALKING HEAD | TALKING HEAD | Then I solder the board. | Footage: C0001" in text
        assert "Shot 2.2: Testing | B-ROLL | Footage: none" in text
        assert footage_gaps.plan_text([], {}) == "The project has no scenes yet."

    def test_answers_become_ids_and_nonsense_is_dropped(self, db, project):
        gaps = footage_gaps.gaps_from(ANSWER, footage_gaps.plan_of(db, project.storyboard))
        assert [gap.as_dict() for gap in gaps] == [
            {"kind": "not_shown", "scene_id": project.build.id, "after_shot_id": project.solder.id,
             "title": "Soldering close-up", "direction": "CLOSE UP",
             "why": "He says he solders the board, but it is never shown"},
            {"kind": "story", "scene_id": project.intro.id, "after_shot_id": None, "title": "Finished duck walking",
             "direction": "B-ROLL", "why": "No hook in the first seconds"},
        ]
        assert footage_gaps.gaps_from({"gaps": [{"kind": "story", "scene": "x"}]}, []) == []


class TestEndpoints:
    def test_estimate(self, client, db, auth_headers, project, connected, model):
        answer = client.post(url(project, "/estimate"), json=body(project), headers=auth_headers).json()
        assert answer["connected"] and answer["estimate_microdollars"] > 0 and model.calls == []
        assert db.query(AiUsage).count() == 0

    def test_estimate_before_a_key(self, client, auth_headers, project, ai_master_key):
        assert client.post(url(project, "/estimate"), json=body(project),
                           headers=auth_headers).json() == {"connected": False}

    def test_gaps(self, client, db, auth_headers, project, connected, model):
        answer = client.post(url(project), json=body(project), headers=auth_headers)
        assert answer.status_code == 200
        found = answer.json()
        assert len(found["gaps"]) == 2 and found["model_label"] and found["cost_microdollars"] > 0
        assert "Footage: C0001" in model.calls[0].prompt and model.calls[0].model == "claude-sonnet-5-5"
        assert db.query(AiUsage).one().task == footage_gaps.TASK
        # Nothing is written until the editor keeps some
        assert db.query(Card).filter(Card.storyboard_id == project.storyboard.id).count() == 5

    def test_failures(self, client, auth_headers, project, connected, model):
        twice = {"clips": CLIPS * 2, "shots": []}
        assert client.post(url(project), json=twice, headers=auth_headers).status_code == 400
        assert client.post(url(project), json={"clips": []}, headers=auth_headers).status_code == 422
        model.error = ProviderError("anthropic", "failed")
        assert client.post(url(project), json=body(project), headers=auth_headers).status_code == 502

    def test_viewers_and_strangers(self, client, db, premium_auth_headers, premium_user, pro_auth_headers, project,
                                   connected, model):
        db.add(StoryboardCollaborator(storyboard_id=project.storyboard.id, user_id=premium_user.id,
                                      role=CollaborationRole.VIEWER))
        db.commit()
        assert client.post(url(project), json=body(project), headers=premium_auth_headers).status_code == 403
        assert client.post(url(project), json=body(project), headers=pro_auth_headers).status_code in (403, 404)
        kept = {"gaps": [{"scene_id": project.intro.id, "title": "Hook"}]}
        assert client.post(url(project, "/pickups"), json=kept, headers=premium_auth_headers).status_code == 403
        assert model.calls == []


class TestPickups:
    def test_kept_gaps_become_pickup_shots_in_place(self, client, db, auth_headers, project):
        kept = {"gaps": [
            {"scene_id": project.build.id, "after_shot_id": project.solder.id, "title": "Soldering close-up",
             "direction": "close up", "why": "Never shown"},
            {"scene_id": project.build.id, "after_shot_id": project.solder.id, "title": "Board done",
             "direction": "TOP DOWN", "why": ""},
            {"scene_id": project.intro.id, "title": "Finished duck walking", "direction": "B-ROLL",
             "why": "No hook"},
        ]}
        answer = client.post(url(project, "/pickups"), json=kept, headers=auth_headers)
        assert answer.status_code == 200 and len(answer.json()["added"]) == 3
        db.expire_all()
        build = db.query(Card).filter(Card.parent_card_id == project.build.id).order_by(Card.position).all()
        assert [card.title for card in build] == ["TALKING HEAD", "Soldering close-up", "Board done", "Testing"]
        pickup = build[1]
        assert (pickup.shot_status, pickup.camera_direction, pickup.shoot_note) == ("pickup", "CLOSE UP", "Never shown")
        assert pickup.markdown_content == "// Pickup: Never shown"
        intro = db.query(Card).filter(Card.parent_card_id == project.intro.id).order_by(Card.position).all()
        assert [card.title for card in intro] == ["Finished duck walking", "TALKING HEAD"]
        script = db.query(Storyboard).get(project.storyboard.id).script_markdown
        assert "Soldering close-up" in script and "// Pickup: Never shown" in script

    def test_only_this_projects_scenes_and_shots(self, client, auth_headers, project):
        wrong_scene = {"gaps": [{"scene_id": project.solder.id, "title": "x"}]}
        assert client.post(url(project, "/pickups"), json=wrong_scene, headers=auth_headers).status_code == 400
        wrong_shot = {"gaps": [{"scene_id": project.intro.id, "after_shot_id": project.solder.id, "title": "x"}]}
        assert client.post(url(project, "/pickups"), json=wrong_shot, headers=auth_headers).status_code == 400
        assert client.post(url(project, "/pickups"), json={"gaps": []}, headers=auth_headers).status_code == 422


def test_the_service_checks(db, test_user, project):
    with pytest.raises(ValueError):
        asyncio.run(footage_gaps.find_gaps(db, project.storyboard, test_user, [], []))
    with pytest.raises(ValueError):
        asyncio.run(footage_gaps.find_gaps(db, project.storyboard, test_user, CLIPS * 61, []))
    with pytest.raises(ValueError):
        footage_gaps.add_pickups(db, project.storyboard, test_user, [])
    empty = Storyboard(title="Empty", user_id=test_user.id)
    db.add(empty)
    db.commit()
    with pytest.raises(ValueError):
        asyncio.run(footage_gaps.find_gaps(db, empty, test_user, CLIPS, []))
