"""What the Final Cut panel's simple shot list reads from the hierarchy: kind label and speakers."""
from app.services.script_characters import speakers

SCRIPT = """### Intro

! TALKING HEAD

@KEV
Hello, today we build a robot arm.

@MARA (V.O.)
And it waves.

@Kev
Back to me.

! CLOSE ON THE SERVO

The servo turns.

! SCREEN RECORDING
"""


def test_speakers_are_the_cue_names_once_each_in_order():
    assert speakers("@KEV\nHi\n\n@MARA (V.O.)\nYo\n\n@kev\nAgain") == ["Kev", "Mara"]


def test_no_cues_no_speakers():
    assert speakers(None) == []
    assert speakers("The servo turns, says @kev in passing.") == []


def test_hierarchy_gives_each_shot_its_kind_label_and_speakers(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot arm"}).json()
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
    scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    shots = scenes[0]["shots"]
    assert [shot["shot_kind_label"] for shot in shots] == ["Talking head", "Close-up", "Screen recording"]
    assert [shot["speakers"] for shot in shots] == [["Kev", "Mara"], [], []]
    assert shots[0]["duration"] > 3
