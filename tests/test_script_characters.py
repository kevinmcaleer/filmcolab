"""Characters found in the script (issues #328 and #355)."""
import json
from pathlib import Path

import pytest

from app.models import CardCast, Character
from app.services.script_characters import character_key, display_name, find_characters

CASES = json.loads((Path(__file__).parent / "fixtures" / "script_characters.json").read_text())


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_rules_match_the_shared_cases(case):
    found = find_characters(case["script"], case["action_capitals"], case["known"])
    assert [{"name": f.name, "speaks": f.speaks, "shots": sorted(f.shots), "words": f.words} for f in found] == case["expected"]


def test_the_film_sample_lists_each_character_once():
    film = next(case for case in CASES if case["name"].startswith("film sample"))
    assert [c["name"] for c in film["expected"]] == ["Mara", "Jonah", "Biscuit", "Security Guard"]


def test_keys_and_names():
    assert character_key("KEV (V.O.)") == character_key("Kev") == character_key(" kev ") == "KEV"
    assert display_name("SECURITY GUARD") == "Security Guard"
    assert display_name("O'BRIEN") == "O'Brien"


def save(client, headers, project_id, markdown):
    response = client.put(f"/api/script/storyboards/{project_id}/markdown", headers=headers, json={"markdown": markdown})
    assert response.status_code == 200
    return response.json()


def names(client, headers, project_id):
    data = client.get(f"/api/storyboards/{project_id}/characters", headers=headers).json()["characters"]
    return sorted(c["name"] for c in data)


@pytest.fixture
def project(client, auth_headers):
    return client.post("/api/storyboards", headers=auth_headers, json={"title": "Heist"}).json()["id"]


FILM = "### INT. KITCHEN - NIGHT\n\n! WIDE\nMARA grabs a mug. Her dog, BISCUIT, sniffs.\n\n@MARA\nOne more job.\n\n@JONAH (V.O.)\nSure.\n"


def test_saving_the_script_adds_its_characters(client, auth_headers, project):
    saved = save(client, auth_headers, project, FILM)
    assert saved["characters_added"] == ["Mara", "Biscuit", "Jonah"]
    assert names(client, auth_headers, project) == ["Biscuit", "Jonah", "Mara"]
    # Saving again adds nobody twice
    assert save(client, auth_headers, project, FILM)["characters_added"] == []


def test_youtube_style_finds_only_cues(client, auth_headers, project):
    save(client, auth_headers, project, "### Hook\n\n! TALKING HEAD\n@KEV\nThis PICO W is great.\n")
    assert names(client, auth_headers, project) == ["Kev"]


def test_removing_the_last_mention_removes_it_unless_edited(client, auth_headers, project):
    save(client, auth_headers, project, FILM)
    chars = client.get(f"/api/storyboards/{project}/characters", headers=auth_headers).json()["characters"]
    jonah = next(c for c in chars if c["name"] == "Jonah")
    assert jonah["from_script"] is True
    client.put(f"/api/storyboards/{project}/characters/{jonah['id']}", headers=auth_headers,
               json={"description": "The driver"})
    saved = save(client, auth_headers, project, "### INT. KITCHEN - NIGHT\n\n! WIDE\nThe kitchen is empty.\n")
    assert sorted(saved["characters_removed"]) == ["Biscuit", "Mara"]
    assert names(client, auth_headers, project) == ["Jonah"]


def test_renaming_keeps_the_old_name_as_an_alias(client, auth_headers, project):
    save(client, auth_headers, project, FILM)
    chars = client.get(f"/api/storyboards/{project}/characters", headers=auth_headers).json()["characters"]
    mara = next(c for c in chars if c["name"] == "Mara")
    renamed = client.put(f"/api/storyboards/{project}/characters/{mara['id']}", headers=auth_headers,
                         json={"name": "Mara Quinn"}).json()
    assert renamed["aliases"] == ["Mara"]
    save(client, auth_headers, project, FILM)
    assert names(client, auth_headers, project) == ["Biscuit", "Jonah", "Mara Quinn"]


def test_a_deleted_capitals_name_is_not_found_again_but_a_cue_brings_it_back(client, auth_headers, project):
    save(client, auth_headers, project, FILM)
    chars = client.get(f"/api/storyboards/{project}/characters", headers=auth_headers).json()["characters"]
    biscuit = next(c for c in chars if c["name"] == "Biscuit")
    client.delete(f"/api/storyboards/{project}/characters/{biscuit['id']}", headers=auth_headers)
    save(client, auth_headers, project, FILM)
    assert "Biscuit" not in names(client, auth_headers, project)
    save(client, auth_headers, project, FILM + "\n@BISCUIT\nWoof.\n")
    assert "Biscuit" in names(client, auth_headers, project)


def test_merging_keeps_both_names_and_every_shot(client, auth_headers, project, db):
    save(client, auth_headers, project, "### INT. CAR - DAY\n\n! WIDE\n@BOB\nHi.\n\n! CLOSE ON\n@ROBERT\nHello.\n")
    chars = {c["name"]: c for c in client.get(f"/api/storyboards/{project}/characters", headers=auth_headers).json()["characters"]}
    cards = client.get(f"/api/storyboards/{project}/cards/hierarchy", headers=auth_headers).json()["scenes"][0]["shots"]
    db.add_all([CardCast(card_id=cards[0]["id"], character_id=chars["Bob"]["id"]),
                        CardCast(card_id=cards[1]["id"], character_id=chars["Robert"]["id"]),
                        CardCast(card_id=cards[1]["id"], character_id=chars["Bob"]["id"])])
    db.commit()

    merged = client.post(f"/api/storyboards/{project}/characters/{chars['Bob']['id']}/merge", headers=auth_headers,
                         json={"into_id": chars["Robert"]["id"]})
    assert merged.status_code == 200
    assert merged.json()["aliases"] == ["Bob"]
    db.expire_all()
    cast = sorted(row.card_id for row in db.query(CardCast).filter(CardCast.character_id == chars["Robert"]["id"]))
    assert cast == sorted([cards[0]["id"], cards[1]["id"]])
    assert db.get(Character, chars["Bob"]["id"]) is None
    # The script still says @BOB: it counts for Robert, nobody new is added
    save(client, auth_headers, project, "### INT. CAR - DAY\n\n! WIDE\n@BOB\nHi.\n\n! CLOSE ON\n@ROBERT\nHello.\n")
    assert names(client, auth_headers, project) == ["Robert"]
    assert client.post(f"/api/storyboards/{project}/characters/{chars['Robert']['id']}/merge", headers=auth_headers,
                       json={"into_id": chars["Robert"]["id"]}).status_code == 400
