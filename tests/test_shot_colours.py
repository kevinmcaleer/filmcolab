"""
Shot colours (issue #22): a pastel stored on the card, checked against the
eight the app offers, kept when the script is saved again and sent live.
"""
import json
from pathlib import Path

import pytest

from app.api.card_schemas import SHOT_COLOURS

ROOT = Path(__file__).resolve().parent.parent

SCRIPT = """### INT. WORKSHOP - DAY

! WIDE SHOT
## Intro

Hello.

! CLOSE UP
## Servo

The servo turns.
"""


@pytest.fixture
def project(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot"}).json()
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
    return project


def shots(client, headers, project_id):
    scenes = client.get(f"/api/storyboards/{project_id}/cards/hierarchy", headers=headers).json()["scenes"]
    return [shot for scene in scenes for shot in scene["shots"]]


def set_card(client, headers, project_id, card_id, **body):
    return client.put(f"/api/storyboards/{project_id}/cards/{card_id}", headers=headers, json=body)


class TestShotColour:
    def test_new_shots_have_no_colour(self, client, auth_headers, project):
        assert [s["colour"] for s in shots(client, auth_headers, project["id"])] == [None, None]

    def test_set_and_clear_a_colour(self, client, auth_headers, project):
        intro = shots(client, auth_headers, project["id"])[0]
        updated = set_card(client, auth_headers, project["id"], intro["id"], colour="mint")
        assert updated.status_code == 200 and updated.json()["colour"] == "mint"
        assert [s["colour"] for s in shots(client, auth_headers, project["id"])] == ["mint", None]
        cleared = set_card(client, auth_headers, project["id"], intro["id"], colour=None).json()
        assert cleared["colour"] is None

    def test_other_edits_keep_the_colour(self, client, auth_headers, project):
        intro = shots(client, auth_headers, project["id"])[0]
        set_card(client, auth_headers, project["id"], intro["id"], colour="sky")
        set_card(client, auth_headers, project["id"], intro["id"], shot_status="filmed")
        assert shots(client, auth_headers, project["id"])[0]["colour"] == "sky"

    def test_saving_the_script_keeps_the_colour(self, client, auth_headers, project):
        intro = shots(client, auth_headers, project["id"])[0]
        set_card(client, auth_headers, project["id"], intro["id"], colour="rose")
        changed = SCRIPT.replace("The servo turns.", "The servo turns slowly.")
        client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": changed})
        assert [s["colour"] for s in shots(client, auth_headers, project["id"])] == ["rose", None]

    def test_a_colour_the_app_does_not_offer_is_refused(self, client, auth_headers, project):
        intro = shots(client, auth_headers, project["id"])[0]
        assert set_card(client, auth_headers, project["id"], intro["id"], colour="#ff0000").status_code == 422

    def test_a_new_card_can_have_a_colour(self, client, auth_headers, project):
        scene_id = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy",
                              headers=auth_headers).json()["scenes"][0]["id"]
        made = client.post(f"/api/storyboards/{project['id']}/cards", headers=auth_headers,
                           json={"title": "Bench", "card_type": "shot", "parent_card_id": scene_id, "colour": "lemon"})
        assert made.status_code == 201 and made.json()["colour"] == "lemon"


def test_every_shot_colour_has_a_token_in_each_theme():
    tokens = json.loads((ROOT / "app/static/design/tokens.json").read_text())["color"]["tokens"]
    names = {token["name"]: token["value"] for token in tokens}
    for colour in SHOT_COLOURS:
        assert set(names[f"shot-{colour}"]) == {"light", "dark"}


def test_every_shot_colour_has_a_class_and_a_swatch_in_the_page():
    css = (ROOT / "app/static/css/storyboard.css").read_text()
    script = (ROOT / "app/static/js/storyboard_detail.js").read_text()
    for colour in SHOT_COLOURS:
        assert f".shot-colour-{colour} {{ --shot-colour: var(--fc-color-shot-{colour}); }}" in css
        assert f"['{colour}', '{colour.capitalize()}']" in script
