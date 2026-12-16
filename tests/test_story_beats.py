"""
Story beats read from the script for the cards hierarchy (epic #618).
"""
from app.services.story_beats import add_scene_beats, section_beats

SCRIPT = """// Title: Robot arm
// Beat: Lost above the first heading

### Hook
// Beat: Hook
//beats:  open   loop
// Beat: hook

! WIDE SHOT
Hello and welcome.

#### Not a section
### Wiring
The servo has three wires.

### Outro
// Beat: Payoff
"""


def test_beats_are_listed_per_section():
    assert section_beats(SCRIPT) == [
        {"title": "Hook", "beats": ["Hook", "open loop"]},
        {"title": "Wiring", "beats": []},
        {"title": "Outro", "beats": ["Payoff"]},
    ]
    assert section_beats("") == []
    assert section_beats(None) == []


def test_scenes_take_beats_in_order_or_by_title():
    scenes = [{"title": "One"}, {"title": "Two"}, {"title": "Three"}]
    add_scene_beats(SCRIPT, scenes)
    assert [scene["beats"] for scene in scenes] == [["Hook", "open loop"], [], ["Payoff"]]

    fewer = [{"title": "outro"}, {"title": "Elsewhere"}]
    add_scene_beats(SCRIPT, fewer)
    assert [scene["beats"] for scene in fewer] == [["Payoff"], []]


def test_hierarchy_carries_each_scenes_beats(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot arm"}).json()
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
    scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    # The cards may split the script into more scenes than it has `###` sections
    # (the `####` line here); a scene then takes its beats by title
    beats = {scene["title"].lower(): scene["beats"] for scene in scenes}
    assert beats["hook"] == ["Hook", "open loop"]
    assert beats["wiring"] == []
    assert beats["outro"] == ["Payoff"]
    assert all(found == [] for title, found in beats.items() if title not in ("hook", "wiring", "outro"))
