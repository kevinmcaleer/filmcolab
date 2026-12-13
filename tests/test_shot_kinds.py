"""Shot kinds read from the `!` line, and the writing style (issue #325)."""
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.services.fcpxml_generator import FCPXMLCard, FCPXMLGenerator
from app.services.placeholder_generator import generate_placeholder, get_available_shot_types
from app.services.placeholder_layers import config_from_camera_direction
from app.services.script_parser import parse_editor_cards, shot_cues
from app.services.shot_kinds import SHOT_KIND_LABELS, shot_kind, shot_kind_label
from app.services.writing_style import resolve_writing_style, style_from_script

CASES = json.loads((Path(__file__).parent / "fixtures" / "shot_kinds.json").read_text())


@pytest.mark.parametrize("direction,kind", CASES.items())
def test_shot_kind_matches_the_shared_cases(direction, kind):
    assert shot_kind(direction) == kind


def test_every_kind_has_a_label_and_a_picture():
    assert set(get_available_shot_types()) == set(SHOT_KIND_LABELS)
    assert shot_kind_label("! TALKING HEAD".lstrip("! ")) == "Talking head"
    assert shot_kind_label("PAN LEFT") is None


@pytest.mark.parametrize("direction", ["TALKING HEAD", "SCREEN RECORDING", "B-ROLL", "TOP DOWN"])
def test_creator_kinds_get_their_own_picture(direction):
    assert generate_placeholder(direction) != generate_placeholder("MEDIUM SHOT")
    assert generate_placeholder(direction).startswith(b"\x89PNG")


def test_creator_kinds_set_the_thumbnail_editor_defaults():
    assert config_from_camera_direction("SCREEN RECORDING").people == 0
    assert config_from_camera_direction("TOP DOWN").angle == "aerial"
    assert config_from_camera_direction("TALKING HEAD").framing == "medium_close_up"


def test_cues_stay_in_the_shot_text():
    script = "### Hook\n\n! TALKING HEAD\n\nHi.\n// B-roll: servo close-up\n// On screen: Parts list\n// just a comment\n"
    shot = parse_editor_cards(script)[1]
    assert "// B-roll: servo close-up" in shot.content
    assert "// On screen: Parts list" in shot.content
    assert "just a comment" not in shot.content
    assert shot_cues(shot.content) == [("broll", "servo close-up"), ("on_screen", "Parts list")]


def test_cues_do_not_change_the_timing():
    with_cue = parse_editor_cards("! TALKING HEAD\n\nHello there.\n// B-roll: a long cue that is not said out loud at all")[0]
    without = parse_editor_cards("! TALKING HEAD\n\nHello there.")[0]
    assert with_cue.duration == without.duration


def test_final_cut_export_has_the_kind_as_a_keyword():
    card = FCPXMLCard(id=1, title="Hook", card_type="shot", duration=5, camera_direction="TALKING HEAD",
                      markdown_content="Hi.\n// B-roll: servo close-up")
    xml = FCPXMLGenerator(storyboard_title="Arm").generate([card])
    assert '<keyword start="0s"' in xml and 'value="Talking head"' in xml
    assert "Kind: Talking head" in xml
    assert "B-roll: servo close-up" in xml


def test_film_scripts_get_no_kind_keyword_when_none_is_named():
    card = FCPXMLCard(id=1, title="Look", card_type="shot", duration=5, camera_direction="PAN LEFT")
    assert "<keyword" not in FCPXMLGenerator(storyboard_title="Film").generate([card])


@pytest.mark.parametrize("script,style", [
    ("### INT. KITCHEN - DAY\n\n! WIDE SHOT\n", "film"),
    ("### EXT. YARD\n", "film"),
    ("### Hook\n\n! TALKING HEAD\n", "youtube"),
    ("### Intro\n", "youtube"),
    ("", "youtube"),
])
def test_style_is_told_from_the_script(script, style):
    assert style_from_script(script) == style


def project(setting=None, owner_default=None, script=None, scenes=()):
    owner = SimpleNamespace(writing_style=owner_default)
    cards = [SimpleNamespace(card_type="scene", title=title) for title in scenes]
    return SimpleNamespace(writing_style=setting, owner=owner, script_markdown=script, cards=cards)


def test_resolved_style_prefers_the_project_then_the_owner_then_the_script():
    film_script = "### INT. KITCHEN - DAY\n"
    assert resolve_writing_style(project("youtube", "film", film_script)) == "youtube"
    assert resolve_writing_style(project(None, "youtube", film_script)) == "youtube"
    assert resolve_writing_style(project(None, None, film_script)) == "film"
    assert resolve_writing_style(project(None, None, None, ["INT. SHED - NIGHT"])) == "film"
    assert resolve_writing_style(project(None, None, None, ["Hook"])) == "youtube"


def test_writing_style_through_the_api(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Arm"}).json()
    assert project["writing_style"] is None
    assert project["effective_writing_style"] == "youtube"

    url = f"/api/storyboards/{project['id']}"
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers,
               json={"markdown": "### INT. SHED - NIGHT\n\n! WIDE SHOT\n\nIt is dark.\n"})
    assert client.get(url, headers=auth_headers).json()["effective_writing_style"] == "film"

    # The owner's default wins over the script, and the project's own wins over both
    me = client.put("/api/auth/me", headers=auth_headers, json={"writing_style": "youtube"}).json()
    assert me["writing_style"] == "youtube"
    assert client.get(url, headers=auth_headers).json()["effective_writing_style"] == "youtube"
    updated = client.put(url, headers=auth_headers, json={"writing_style": "film"}).json()
    assert (updated["writing_style"], updated["effective_writing_style"]) == ("film", "film")

    # null clears the project's own; "auto" clears the account's
    client.put(url, headers=auth_headers, json={"writing_style": None})
    client.put("/api/auth/me", headers=auth_headers, json={"writing_style": "auto"})
    assert client.get("/api/auth/me", headers=auth_headers).json()["writing_style"] is None
    assert client.get(url, headers=auth_headers).json()["effective_writing_style"] == "film"

    assert client.put(url, headers=auth_headers, json={"writing_style": "vlog"}).status_code == 422


def test_cards_carry_their_shot_kind(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Arm"}).json()
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers,
               json={"markdown": "### Hook\n\n! TALKING HEAD\n\nHi.\n\n! B-ROLL\n\nServos.\n"})
    scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    assert [shot["shot_kind"] for shot in scenes[0]["shots"]] == ["talking_head", "broll"]
