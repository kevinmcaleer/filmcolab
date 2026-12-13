"""
Chapter and to-do markers made from the script (issue #388), timed like the
export or like a real cut's "Starts here" pins (#390).
"""
import xml.etree.ElementTree as ET

import pytest

SCRIPT = """### INT. WORKSHOP - DAY

! WIDE SHOT
## Intro

Hello.

! CLOSE UP
## Pins

The pins.
// B-roll: pins close-up
// On screen: VCC GND DATA

### INT. DESK - DAY

! TOP SHOT
## Wires

Now the wires.
"""


@pytest.fixture
def project(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot arm"}).json()
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
    return project


def markers(client, headers, project, **params):
    response = client.get(f"/api/export/storyboards/{project['id']}/fcpxml/script-markers", headers=headers,
                          params=params)
    assert response.status_code == 200, response.text
    gap = ET.fromstring(response.text).find("resources/media/sequence/spine/gap")
    return [(m.tag, m.get("start"), m.get("value")) for m in gap]


def frames(seconds):
    return f"{round(seconds * 25) * 100}/2500s"


def test_export_timing(client, auth_headers, project):
    timeline = client.get(f"/api/export/storyboards/{project['id']}/fcpxml/timeline", headers=auth_headers).json()
    start = {card["title"]: card["start"] for card in timeline["cards"]}
    found = markers(client, auth_headers, project)
    assert ("chapter-marker", frames(start["INT. WORKSHOP - DAY"]), "INT. WORKSHOP - DAY") in found
    assert ("chapter-marker", frames(start["INT. DESK - DAY"]), "INT. DESK - DAY") in found
    assert ("marker", frames(start["Pins"]), "B-roll: pins close-up") in found
    assert ("marker", frames(start["Pins"]), "On screen: VCC GND DATA") in found
    assert len(found) == 4


def test_real_cut_timing_follows_the_pins(client, auth_headers, project):
    scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    pins, wires = scenes[0]["shots"][1], scenes[1]["shots"][0]
    client.put(f"/api/storyboards/{project['id']}/sequence-starts/{pins['id']}", headers=auth_headers,
               json={"sequence_name": "Cut 1", "start_seconds": 12})
    found = markers(client, auth_headers, project, sequence="Cut 1")
    assert ("chapter-marker", frames(0), "INT. WORKSHOP - DAY") in found
    assert ("marker", frames(12), "B-roll: pins close-up") in found
    pins_length = pins.get("duration") or 3
    assert ("chapter-marker", frames(12 + pins_length), "INT. DESK - DAY") in found
    assert wires["id"]


def test_nothing_to_mark(client, auth_headers):
    empty = client.post("/api/storyboards", headers=auth_headers, json={"title": "Empty"}).json()
    response = client.get(f"/api/export/storyboards/{empty['id']}/fcpxml/script-markers", headers=auth_headers)
    assert response.status_code == 404


def test_needs_access(client, pro_auth_headers, project):
    response = client.get(f"/api/export/storyboards/{project['id']}/fcpxml/script-markers", headers=pro_auth_headers)
    assert response.status_code in (403, 404)
