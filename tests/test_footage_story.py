"""A story drafted from the footage (issue #680): scenes, beats and selects from the caller's own AI model."""
import asyncio
import json
import re
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.models import AiUsage, Card, CardType, CollaborationRole, ScriptVersion, Storyboard, StoryboardCollaborator
from app.services import ai_keys, footage_story
from app.services.ai_gateway import providers
from app.services.ai_gateway.providers import ProviderError, Reply
from app.services.script_parser import parse_editor_scenes
from app.services.story_beats import section_beats

SECRET = "sk-test-0123456789abcdefWXYZ"
CLIPS = [
    {"key": "/clips/C0001.MP4", "name": "C0001", "seconds": 120, "summary": "Explains why the left leg wobbles",
     "transcript": "[0:00] so the left leg wobbles\n[0:20] the fix is a second bracket"},
    {"key": "/clips/C0002.MP4", "name": "C0002 walk", "seconds": 40, "summary": "The duck walking across the desk",
     "transcript": ""},
    {"key": "/clips/C0003.MP4", "name": "C0003", "seconds": 30, "summary": "Off-topic chat", "transcript": "[0:00] hm"},
]
ANSWER = {"shape": "before-after", "scenes": [
    {"title": "It walks", "beat": "After", "purpose": "Show the finished duck first",
     "selects": [{"clip": 2, "start": 10, "end": 22, "title": "Duck walking", "words": "", "why": "The payoff up front"}]},
    {"title": "The wobble", "beat": "Before", "purpose": "What was wrong",
     "selects": [
         {"clip": 1, "start": 0, "end": 18.5, "title": "Why it wobbles", "words": "so the left leg wobbles",
          "why": "Sets up the problem"},
         {"clip": 9, "start": 0, "end": 5, "title": "No such clip", "words": "", "why": ""},
         {"clip": 1, "start": 100, "end": 500, "title": "Runs past the end", "words": "", "why": ""},
         {"clip": 1, "start": 50, "end": 50.2, "title": "Too short", "words": "", "why": ""},
         "not an object",
     ]},
    {"title": "Nothing in it", "beat": "How", "purpose": "", "selects": [{"clip": 0, "start": 0, "end": 1,
                                                                          "title": "", "words": "", "why": ""}]},
]}


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(title="Open Duck Episode 5", user_id=test_user.id, description="Fixing the wobble")
    db.add(storyboard)
    db.commit()
    intro = Card(storyboard_id=storyboard.id, title="Notes", card_type=CardType.SCENE, position=0,
                 markdown_content="// ideas for the intro")
    db.add(intro)
    db.commit()
    return storyboard


@pytest.fixture
def model(monkeypatch):
    box = SimpleNamespace(calls=[], answer=ANSWER, error=None)

    async def call(provider, key, model, system, prompt, schema, pictures=()):
        box.calls.append(SimpleNamespace(model=model, system=system, prompt=prompt, schema=schema))
        if box.error:
            raise box.error
        return Reply(json.dumps(box.answer), 9000, 1500, model)

    monkeypatch.setattr(providers, "call", call)
    return box


@pytest.fixture
def connected(db, test_user, ai_master_key):
    return ai_keys.store_key(db, test_user, "anthropic", SECRET)


def url(project, tail="") -> str:
    return f"/api/storyboards/{project.id}/footage/story{tail}"


def test_the_shapes_match_the_story_panel():
    source = (Path(__file__).resolve().parent.parent / "app/static/js/story_beats.js").read_text()
    block = source[source.index("const STORY_SHAPES = ["):source.index("];", source.index("const STORY_SHAPES = ["))]
    found = re.findall(r"id: '([^']+)', name: '([^']+)'.*?beats: \[([^\]]*)\]", block, re.S)
    assert found, "the story panel's shapes were not found"
    panel = [{"id": id_, "name": name, "beats": re.findall(r"'([^']+)'", beats)} for id_, name, beats in found]
    assert panel == footage_story.SHAPES


class TestPrompt:
    def test_clips_in_order_with_summary_and_timed_words(self, project):
        prompt = footage_story.story_prompt(project, CLIPS, None)
        assert prompt.index("Clip 1: C0001") < prompt.index("Clip 2: C0002 walk") < prompt.index("Clip 3")
        assert "Summary: The duck walking across the desk" in prompt and "[0:20] the fix" in prompt
        assert "(no words heard)" in prompt and "About it: Fixing the wobble" in prompt
        assert "before-after (Before and after)" in prompt

    def test_a_chosen_shape(self, project):
        prompt = footage_story.story_prompt(project, CLIPS, footage_story.shape_of("question"))
        assert "Use this story shape: question" in prompt and "before-after" not in prompt


class TestScenes:
    def test_selects_are_checked_against_the_clips(self):
        scenes = footage_story.scenes_from(ANSWER, CLIPS)
        assert [scene.title for scene in scenes] == ["It walks", "The wobble"]
        walk = scenes[0].selects[0]
        assert (walk.key, walk.name, walk.start, walk.end) == ("/clips/C0002.MP4", "C0002 walk", 10, 22)
        wobble = scenes[1].selects
        assert [(s.start, s.end) for s in wobble] == [(0, 18.5), (100, 120)]
        assert wobble[0].words == "so the left leg wobbles"

    def test_clip_times_keep_tenths(self):
        assert footage_story.exact_clock(18.5) == "0:18.5"
        assert footage_story.exact_clock(125) == "2:05"
        assert footage_story.exact_clock(59.96) == "1:00"
        assert footage_story.clip_line({"name": " A  B ", "start": 0, "end": 1.25}) == "// Clip: A_B 0:00-0:01.2"

    def test_nonsense(self):
        assert footage_story.scenes_from({"scenes": ["x", {"title": "t", "selects": None}]}, CLIPS) == []
        odd = {"scenes": [{"title": "## Odd", "beat": "!Hook", "purpose": "p", "selects": [
            {"clip": "two", "start": 0, "end": 1}, {"clip": 1, "start": "a", "end": "b", "title": None}]}]}
        scenes = footage_story.scenes_from(odd, CLIPS)
        assert scenes[0].title == "Odd" and scenes[0].beat == "Hook"
        assert (scenes[0].selects[0].start, scenes[0].selects[0].end) == (0, 120)


class TestScript:
    def test_scenes_become_sections_with_shots_beats_and_clip_lines(self):
        scenes = [scene.as_dict() for scene in footage_story.scenes_from(ANSWER, CLIPS)]
        markdown = footage_story.script_for(scenes)
        assert "### It walks\n// Beat: After\n// Show the finished duck first" in markdown
        assert "! B-ROLL\n## Duck walking\n// Clip: C0002_walk 0:10-0:22" in markdown
        assert "! TALKING HEAD\n## Why it wobbles\n// Clip: C0001 0:00-0:18.5\n// Sets up the problem\nso the left leg wobbles" in markdown
        parsed = parse_editor_scenes(markdown)
        assert [scene.title for scene in parsed] == ["It walks", "The wobble"]
        assert [shot.title for shot in parsed[1].shots] == ["Why it wobbles", "Runs past the end"]
        assert [section["beats"] for section in section_beats(markdown)] == [["After"], ["Before"]]


class TestEndpoints:
    def test_shapes(self, client, auth_headers):
        shapes = client.get("/api/footage/story-shapes", headers=auth_headers).json()["shapes"]
        assert len(shapes) == 12 and shapes[0]["beats"][0] == "Hook"

    def test_estimate_before_a_key(self, client, auth_headers, project, ai_master_key, model):
        body = {"clips": CLIPS}
        assert client.post(url(project, "/estimate"), json=body, headers=auth_headers).json() == {"connected": False}

    def test_estimate(self, client, db, auth_headers, project, connected, model):
        answer = client.post(url(project, "/estimate"), json={"clips": CLIPS, "shape": "question"},
                             headers=auth_headers).json()
        assert answer["connected"] and answer["estimate_microdollars"] > 0
        assert answer["model_label"] == "Claude Sonnet 5.5"
        assert model.calls == [] and db.query(AiUsage).count() == 0
        bad = client.post(url(project, "/estimate"), json={"clips": CLIPS, "shape": "nope"}, headers=auth_headers)
        assert bad.status_code == 400

    def test_a_draft(self, client, db, auth_headers, project, connected, model):
        answer = client.post(url(project), json={"clips": CLIPS}, headers=auth_headers)
        assert answer.status_code == 200
        body = answer.json()
        assert body["shape"] == "before-after" and len(body["scenes"]) == 2
        assert body["scenes"][0]["selects"][0] == {"key": "/clips/C0002.MP4", "name": "C0002 walk", "start": 10,
                                                   "end": 22, "title": "Duck walking", "words": "",
                                                   "why": "The payoff up front"}
        assert body["unused"] == ["/clips/C0003.MP4"]
        assert body["model_label"] and body["cost_microdollars"] > 0
        assert model.calls[0].model == "claude-sonnet-5-5"
        assert db.query(AiUsage).one().task == footage_story.TASK
        # Nothing is written until the editor keeps it
        assert db.query(Storyboard).get(project.id).script_markdown is None

    def test_a_chosen_shape_wins_and_a_made_up_one_is_dropped(self, client, auth_headers, project, connected, model):
        body = client.post(url(project), json={"clips": CLIPS, "shape": "question"}, headers=auth_headers).json()
        assert body["shape"] == "question"
        model.answer = {**ANSWER, "shape": "made-up"}
        assert client.post(url(project), json={"clips": CLIPS}, headers=auth_headers).json()["shape"] is None

    def test_failures(self, client, auth_headers, project, connected, model):
        assert client.post(url(project), json={"clips": []}, headers=auth_headers).status_code == 422
        twice = client.post(url(project), json={"clips": [CLIPS[0], CLIPS[0]]}, headers=auth_headers)
        assert twice.status_code == 400
        model.answer = {"shape": "", "scenes": []}
        assert client.post(url(project), json={"clips": CLIPS}, headers=auth_headers).status_code == 502
        model.error = ProviderError("anthropic", "busy")
        assert client.post(url(project), json={"clips": CLIPS}, headers=auth_headers).status_code == 502

    def test_before_a_key(self, client, auth_headers, project, ai_master_key, model):
        assert client.post(url(project), json={"clips": CLIPS}, headers=auth_headers).status_code == 409

    def test_viewers_and_strangers(self, client, db, premium_auth_headers, premium_user, pro_auth_headers, project,
                                   connected, model):
        db.add(StoryboardCollaborator(storyboard_id=project.id, user_id=premium_user.id,
                                      role=CollaborationRole.VIEWER))
        db.commit()
        for tail in ("", "/estimate"):
            assert client.post(url(project, tail), json={"clips": CLIPS},
                               headers=premium_auth_headers).status_code == 403
            assert client.post(url(project, tail), json={"clips": CLIPS},
                               headers=pro_auth_headers).status_code in (403, 404)
        apply = {"scenes": [{"title": "t", "selects": [{"name": "C1", "start": 0, "end": 2}]}]}
        assert client.post(url(project, "/apply"), json=apply, headers=premium_auth_headers).status_code == 403
        assert model.calls == []


KEPT = {"scenes": [
    {"title": "It walks", "beat": "After", "purpose": "Show it first",
     "selects": [{"name": "C0002 walk", "start": 10, "end": 22, "title": "Duck walking", "words": "", "why": ""}]},
    {"title": "The wobble", "beat": "Before", "purpose": "",
     "selects": [{"name": "C0001", "start": 0, "end": 18.5, "title": "Why it wobbles",
                  "words": "so the left leg wobbles", "why": "Sets up the problem"}]},
]}


class TestApply:
    def test_append_keeps_the_script_and_a_version(self, client, db, auth_headers, project):
        answer = client.post(url(project, "/apply"), json=KEPT, headers=auth_headers)
        assert answer.status_code == 200 and answer.json() == {"scenes": 3, "shots": 2}
        db.expire_all()
        stored = db.query(Storyboard).get(project.id)
        assert stored.script_markdown.lower().index("### notes") < stored.script_markdown.index("### It walks")
        assert "// Clip: C0002_walk 0:10-0:22" in stored.script_markdown
        assert db.query(ScriptVersion).filter(ScriptVersion.storyboard_id == project.id).count() == 1
        titles = [card.title for card in db.query(Card).filter(Card.storyboard_id == project.id,
                                                              Card.card_type == CardType.SCENE)]
        assert {title.lower() for title in titles} == {"notes", "it walks", "the wobble"}

    def test_replace_keeps_the_title_line_and_the_old_script_as_a_version(self, client, db, auth_headers, project):
        project.script_markdown = "// Title: Duck 5\n\n### Old\n! TALKING HEAD\nOld words.\n"
        db.commit()
        answer = client.post(url(project, "/apply"), json={**KEPT, "mode": "replace"}, headers=auth_headers)
        assert answer.json() == {"scenes": 2, "shots": 2}
        db.expire_all()
        stored = db.query(Storyboard).get(project.id)
        assert stored.script_markdown.startswith("// Title: Duck 5\n\n### It walks")
        assert "Old words" not in stored.script_markdown
        version = db.query(ScriptVersion).filter(ScriptVersion.storyboard_id == project.id).one()
        assert "Old words" in version.markdown

    def test_checked(self, client, auth_headers, project):
        assert client.post(url(project, "/apply"), json={"scenes": []}, headers=auth_headers).status_code == 422
        empty = {"scenes": [{"title": "t", "selects": []}]}
        assert client.post(url(project, "/apply"), json=empty, headers=auth_headers).status_code == 422
        odd = {**KEPT, "mode": "sideways"}
        assert client.post(url(project, "/apply"), json=odd, headers=auth_headers).status_code == 422


def test_the_service_checks(db, test_user, project):
    with pytest.raises(ValueError):
        asyncio.run(footage_story.draft(db, project, test_user, []))
    with pytest.raises(ValueError):
        asyncio.run(footage_story.draft(db, project, test_user, CLIPS * 30))
    with pytest.raises(ValueError):
        asyncio.run(footage_story.apply(db, project, test_user, [], "append"))
