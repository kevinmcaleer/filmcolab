"""
Production notes on shots (issue #209): `// Note:` lines stay with their
shot through the script round trip, don't count towards its length, and reach
the FCPXML clip note with the shoot note, cast, props and locations.
"""
import io
import zipfile

from app.services.fcpxml_generator import FCPXMLCard, FCPXMLGenerator
from app.services.script_parser import calculate_duration, parse_editor_cards, shot_notes, without_comments

SCRIPT = """### INT. WORKSHOP - DAY

! WIDE SHOT
## Intro
// Note: Use the 24mm lens
// Duration: 6s

@KEV
Hello there.
"""


def test_note_lines_stay_with_their_shot():
    shot = [card for card in parse_editor_cards(SCRIPT) if card.type == "shot"][0]
    assert "// Note: Use the 24mm lens" in shot.content
    assert "Duration" not in shot.content
    assert shot.duration == 6


def test_a_note_after_a_scene_heading_is_dropped():
    cards = parse_editor_cards("### A\n// Note: not on a shot\n\n! WIDE\nHi")
    assert all("not on a shot" not in card.content for card in cards)


def test_notes_and_comments_take_no_time():
    assert calculate_duration("// Note: a very long note about the lens and the light") == 3
    assert calculate_duration("Hello there.\n// Note: lens") == calculate_duration("Hello there.")


def test_shot_notes_and_without_comments():
    text = "// Note:  Lens  \n//note: light\n// Note:\nHello\n// B-roll: desk"
    assert shot_notes(text) == ["Lens", "light"]
    assert without_comments(text).strip() == "Hello"
    assert shot_notes(None) == []


def test_round_trip_through_the_api(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Notes"}).json()
    base = f"/api/script/storyboards/{project['id']}/markdown"
    client.put(base, headers=auth_headers, json={"markdown": SCRIPT})
    assert "// Note: Use the 24mm lens" in client.get(base, headers=auth_headers).json()["markdown"]
    export = client.get(f"/api/export/storyboards/{project['id']}/fcpxml", headers=auth_headers)
    with zipfile.ZipFile(io.BytesIO(export.content)) as archive:
        fcpxml = next(archive.read(n).decode() for n in archive.namelist() if n.endswith(".fcpxml"))
    assert "Note: Use the 24mm lens" in fcpxml


def test_fcpxml_clip_note_has_the_production_notes():
    card = FCPXMLCard(id=1, title="Intro", card_type="shot", duration=5, camera_direction="WIDE",
                      markdown_content="// Note: Lens\nHello there.", shoot_note="Take 3",
                      cast=["Kev"], props=["Pico (2)"], locations=["Workshop"])
    xml = FCPXMLGenerator(storyboard_title="T").generate([card])
    assert "Script: Hello there." in xml and "Note: Lens" in xml and "From the shoot: Take 3" in xml
    assert "Cast: Kev" in xml and "Props: Pico (2)" in xml and "Locations: Workshop" in xml
    assert "// Note" not in xml.split("Script:")[1].split("...")[0]
