"""
Footage coverage from the Final Cut panel (issue #615) and when a shot was
marked Filmed (issue #616).
"""
from datetime import datetime

import pytest

SCRIPT = """### INT. WORKSHOP - DAY

! WIDE SHOT
## Intro

Hello.

! CLOSE UP
## Servo

The servo turns.

### EXT. GARDEN - DAY

! WIDE SHOT
## Outside

It works outside too.
"""


@pytest.fixture
def project(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot arm"}).json()
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
    return project


@pytest.fixture
def shots(client, auth_headers, project):
    scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    return [shot for scene in scenes for shot in scene["shots"]]


def base(project):
    return f"/api/storyboards/{project['id']}/footage/summary"


def summary(shots, coverages):
    return {"clip_count": 12, "unsorted_count": 2, "filmed_seconds": 1800.4, "keeper_seconds": 95.26,
            "shots": [{"card_id": shot["id"], "coverage": coverage, "takes": index + 1, "keeper_seconds": 4.5}
                      for index, (shot, coverage) in enumerate(zip(shots, coverages))]}


def test_no_summary_until_the_panel_sends_one(client, auth_headers, project):
    empty = client.get(base(project), headers=auth_headers).json()
    assert empty["has_summary"] is False
    assert empty["scenes"] == [] and empty["updated_at"] is None


def test_summary_is_stored_and_read_scene_by_scene(client, auth_headers, project, shots):
    body = summary(shots, ["covered", "not_found", "partly"])
    body["shots"].append({"card_id": 999999, "coverage": "covered", "takes": 1, "keeper_seconds": 1})
    sent = client.put(base(project), headers=auth_headers, json=body)
    assert sent.status_code == 200
    read = client.get(base(project), headers=auth_headers).json()
    assert read == sent.json()
    assert read["has_summary"] is True
    assert (read["clip_count"], read["unsorted_count"]) == (12, 2)
    assert (read["filmed_seconds"], read["keeper_seconds"]) == (1800.4, 95.26)
    assert (read["covered"], read["partly"], read["not_found"]) == (1, 1, 1)
    assert read["updated_at"]
    workshop, garden = read["scenes"]
    assert (workshop["covered"], workshop["partly"], workshop["not_found"]) == (1, 0, 1)
    assert workshop["takes"] == 3 and workshop["keeper_seconds"] == 9.0
    assert [shot["coverage"] for shot in workshop["shots"]] == ["covered", "not_found"]
    assert [shot["card_id"] for shot in workshop["shots"]] == [shots[0]["id"], shots[1]["id"]]
    assert garden["partly"] == 1 and garden["shots"][0]["title"] == shots[2]["title"]

    # Sending again replaces it
    client.put(base(project), headers=auth_headers, json=summary(shots[:1], ["covered"]))
    again = client.get(base(project), headers=auth_headers).json()
    assert (again["covered"], again["partly"], again["not_found"]) == (1, 0, 0)
    assert len(again["scenes"]) == 1


def test_summary_rejects_what_is_not_a_number_of_the_right_kind(client, auth_headers, project, shots):
    bad = summary(shots[:1], ["sort of"])
    assert client.put(base(project), headers=auth_headers, json=bad).status_code == 422
    negative = summary(shots[:1], ["covered"])
    negative["clip_count"] = -1
    assert client.put(base(project), headers=auth_headers, json=negative).status_code == 422
    assert client.put(base(project), json=summary(shots[:1], ["covered"])).status_code in (401, 403)
    assert client.put("/api/storyboards/999999/footage/summary", headers=auth_headers,
                      json=summary(shots[:1], ["covered"])).status_code == 404


def test_shots_with_no_footage_join_the_edit_checklist(client, auth_headers, project, shots):
    checklist = f"/api/storyboards/{project['id']}/edit-checklist"
    assert client.get(checklist, headers=auth_headers).json()["count"] == 0
    client.put(base(project), headers=auth_headers, json=summary(shots, ["not_found", "not_found", "covered"]))
    items = client.get(checklist, headers=auth_headers).json()["items"]
    assert [(item["kind"], item["id"]) for item in items] == [("footage", shots[0]["id"]), ("footage", shots[1]["id"])]
    assert items[0]["label"] == shots[0]["title"]
    assert items[0]["detail"].startswith("No footage found · ")
    assert items[0]["url"] == f"/storyboards/{project['id']}/shoot"

    # A shot that needs a pickup is listed once, as a pickup; a shot cut from the edit needs no footage
    cards = f"/api/storyboards/{project['id']}/cards"
    client.put(f"{cards}/{shots[0]['id']}", headers=auth_headers, json={"shot_status": "pickup"})
    client.put(f"{cards}/{shots[1]['id']}", headers=auth_headers, json={"shot_status": "cut"})
    items = client.get(checklist, headers=auth_headers).json()["items"]
    assert [(item["kind"], item["id"]) for item in items] == [("pickup", shots[0]["id"])]
    read = client.get(base(project), headers=auth_headers).json()
    assert (read["covered"], read["not_found"]) == (1, 1)


def test_marking_a_shot_filmed_keeps_the_time(client, auth_headers, project, shots):
    cards = f"/api/storyboards/{project['id']}/cards"
    assert shots[0]["filmed_at"] is None
    before = datetime.utcnow()
    filmed = client.put(f"{cards}/{shots[0]['id']}", headers=auth_headers, json={"shot_status": "filmed"}).json()
    assert filmed["filmed_at"]
    when = datetime.fromisoformat(filmed["filmed_at"].replace("Z", "+00:00")).replace(tzinfo=None)
    assert abs((when - before).total_seconds()) < 60

    # Other changes, and marking it filmed again, leave the time alone; unticking keeps the last time
    renamed = client.put(f"{cards}/{shots[0]['id']}", headers=auth_headers, json={"title": "New name"}).json()
    assert renamed["filmed_at"] == filmed["filmed_at"]
    again = client.put(f"{cards}/{shots[0]['id']}", headers=auth_headers, json={"shot_status": "filmed"}).json()
    assert again["filmed_at"] == filmed["filmed_at"]
    planned = client.put(f"{cards}/{shots[0]['id']}", headers=auth_headers, json={"shot_status": "planned"}).json()
    assert planned["filmed_at"] == filmed["filmed_at"]

    scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    assert scenes[0]["shots"][0]["filmed_at"] == filmed["filmed_at"]
    assert scenes[0]["shots"][1]["filmed_at"] is None
