"""What each scene needs, and everything to bring (issue #363)."""
import csv
import io
from pathlib import Path

import pytest

from app.models import Storyboard
from app.services.breakdown_sheet import all_needs, by_scene_csv, bring_csv, scene_needs

FILM = (Path(__file__).parent / "fixtures" / "breakdown" / "film.md").read_text()

SCRIPT = """// Title: Robot arm

### Parts
! TOP DOWN
// Part: Raspberry Pi Pico - https://example.com/pico
// Part: SG90 servo
// Props: screwdriver, cutting mat
@KEV
Here is what you need.

### Build
! CLOSE UP
// Part: sg90 servo
// Prop: Screwdriver x2
@KEV
Fit the servo.

! TOP DOWN
// Prop: soldering iron
@SAM
Now solder it.

### Outro
! TALKING HEAD
@KEV
Thanks for watching.
"""


def names(items):
    return [item.name for item in items]


def test_each_scene_lists_its_own_people_parts_and_props():
    parts, build, outro = scene_needs(SCRIPT)
    assert (parts.number, parts.title, parts.shots) == (1, "Parts", 1)
    assert names(parts.people) == ["KEV"]
    assert names(parts.parts) == ["Raspberry Pi Pico", "SG90 servo"]
    assert names(parts.props) == ["screwdriver", "cutting mat"]
    assert (build.shots, names(build.people)) == (2, ["KEV", "SAM"])
    assert names(build.parts) == ["sg90 servo"]
    assert [(p.name, p.quantity, p.shots) for p in build.props] == [("Screwdriver", 2, ["2.1"]), ("soldering iron", 1, ["2.2"])]
    assert outro.is_empty() is False and names(outro.people) == ["KEV"] and not outro.parts


def test_scenes_follow_the_script_not_card_positions():
    assert [scene.title for scene in scene_needs(SCRIPT)] == ["Parts", "Build", "Outro"]
    assert [scene.title for scene in scene_needs(FILM)][:2] == ["INT. KITCHEN - NIGHT", "EXT. DOCKS - DAWN"]


def test_the_sample_film_script_shows_each_scene_its_own_items():
    script = FILM.replace("! WIDE\n", "! WIDE\n// Props: torch, suitcase\n", 1).replace("! AERIAL\n", "! AERIAL\n// Prop: crowbar\n", 1)
    kitchen, docks = scene_needs(script)[:2]
    assert names(kitchen.props) == ["torch", "suitcase"]
    assert names(docks.props) == ["crowbar"]
    assert "MARA" in names(kitchen.people) and "JONAH" in names(kitchen.people)


def test_everything_to_bring_joins_a_thing_across_scenes():
    needs = all_needs(SCRIPT)
    assert names(needs["parts"]) == ["Raspberry Pi Pico", "SG90 servo"]
    servo = needs["parts"][1]
    assert (servo.shots, servo.scenes) == (["1.1", "2.1"], ["Parts", "Build"])
    screwdriver = needs["props"][0]
    assert (screwdriver.name, screwdriver.quantity, screwdriver.shots) == ("screwdriver", 2, ["1.1", "2.1"])


def test_words_before_the_first_heading_are_a_scene_of_their_own():
    scenes = scene_needs("! WIDE\n// Prop: map\n### Docks\n! CLOSE\n// Prop: torch\n")
    assert [(scene.number, scene.title, names(scene.props)) for scene in scenes] == [(1, "", ["map"]), (2, "Docks", ["torch"])]


def test_csv_opens_as_plain_rows():
    rows = list(csv.reader(io.StringIO(by_scene_csv(scene_needs(SCRIPT), "youtube"))))
    assert rows[0] == ["Number", "Section", "Shots", "Presenters", "Parts", "Tools", "Software and files", "Props",
                       "Wardrobe", "Vehicles", "Animals", "Set"]
    assert rows[2][:5] == ["2", "Build", "2", "KEV, SAM", "sg90 servo"]
    assert rows[2][7] == "Screwdriver (2), soldering iron"
    rows = list(csv.reader(io.StringIO(bring_csv(all_needs(SCRIPT), "film"))))
    assert rows[0] == ["Got it", "Kind", "Name", "How many", "Shots", "Scenes"]
    assert rows[1] == ["", "Part", "Raspberry Pi Pico", "1", "1.1", "Parts"]
    assert ["", "Prop", "screwdriver", "2", "1.1, 2.1", "Parts; Build"] in rows


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(user_id=test_user.id, title="Robot arm", script_markdown=SCRIPT, writing_style="youtube")
    db.add(storyboard)
    db.commit()
    return storyboard


def test_by_scene_list_in_each_format(client, auth_headers, project):
    base = f"/api/lists/storyboards/{project.id}/byscene"
    html = client.get(f"{base}?format=html", headers=auth_headers).text
    assert "What each section needs" in html and "Presenters" in html and "Screwdriver (2), soldering iron" in html
    data = client.get(f"{base}?format=json", headers=auth_headers).json()
    assert [scene["title"] for scene in data["scenes"]] == ["Parts", "Build", "Outro"]
    response = client.get(f"{base}?format=csv", headers=auth_headers)
    assert response.headers["content-disposition"] == 'attachment; filename="Robot_arm_by_scene.csv"'


def test_everything_to_bring_in_each_format(client, auth_headers, project):
    base = f"/api/lists/storyboards/{project.id}/bring"
    html = client.get(f"{base}?format=html", headers=auth_headers).text
    assert "Everything to bring" in html and "Shots 1.1, 2.1" in html and "creator-list-tick" in html
    data = client.get(f"{base}?format=json", headers=auth_headers).json()
    assert [item["name"] for item in data["items"]["props"]] == ["screwdriver", "cutting mat", "soldering iron"]
    assert "people" not in data["items"]
    assert client.get(f"{base}?format=csv", headers=auth_headers).text.startswith("Got it,Kind,Name")


def test_an_empty_script_says_how_to_add_things(client, auth_headers, db, test_user):
    storyboard = Storyboard(user_id=test_user.id, title="Empty", script_markdown="### One\n! WIDE\nWords.\n")
    db.add(storyboard)
    db.commit()
    for key in ("byscene", "bring"):
        html = client.get(f"/api/lists/storyboards/{storyboard.id}/{key}?format=html", headers=auth_headers).text
        assert "Nothing to list yet" in html


def test_the_older_creator_lists_still_answer(client, auth_headers, project):
    response = client.get(f"/api/lists/storyboards/{project.id}/links?format=text", headers=auth_headers)
    assert "Raspberry Pi Pico" in response.text
    assert client.get(f"/api/lists/storyboards/{project.id}/nonsense", headers=auth_headers).status_code == 422


def test_every_kind_of_line_is_its_own_category():
    script = ("### Docks\n! WIDE\n// Wardrobe: red raincoat, gloves x2\n// Vehicles: white van\n// Animal: dog\n"
              "// Set: shipping containers\n// Tool: crowbar\n// Software: Thonny\n// Set dressing later\n")
    scene = scene_needs(script)[0]
    assert [(p.name, p.quantity) for p in scene.wardrobe] == [("red raincoat", 1), ("gloves", 2)]
    assert (names(scene.vehicles), names(scene.animals), names(scene.set)) == (["white van"], ["dog"], ["shipping containers"])
    assert (names(scene.tools), names(scene.software)) == (["crowbar"], ["Thonny"])
    rows = list(csv.reader(io.StringIO(bring_csv(all_needs(script), "film"))))
    assert ["", "Wardrobe", "gloves", "2", "1.1", "Docks"] in rows
    assert ["", "Vehicle", "white van", "1", "1.1", "Docks"] in rows
