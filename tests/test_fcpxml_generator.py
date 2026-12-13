"""The FCPXML generator: order, timing and structure (issue #141).

Apple's FCPXML 1.11 DTD ships inside Final Cut Pro and isn't redistributable,
so these tests check the document's structure against the DTD's rules that the
generator relies on (element order in a gap, resource references, no library
location) rather than validating against the DTD itself.
"""
import io
import xml.etree.ElementTree as ET
import zipfile
from types import SimpleNamespace

import pytest

from app.models import Card, CardType, Storyboard
from app.services.fcpxml_generator import (
    FCPXMLCard, FCPXMLGenerator, clip_seconds, generate_fcpxml_from_storyboard,
)

GAP_CHILD_ORDER = ["note", "caption", "title", "marker", "keyword"]


def parse(text: str) -> ET.Element:
    assert text.startswith('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n')
    return ET.fromstring(text.split("\n", 2)[2])


def frames(time: str) -> int:
    """An FCPXML time ("250/2500s" or "0s") in 25fps frames."""
    if time == "0s":
        return 0
    numerator, denominator = time.rstrip("s").split("/")
    assert denominator == "2500"
    return int(numerator) // 100


def card(id, title, card_type="shot", duration=2, **extra):
    return FCPXMLCard(id=id, title=title, card_type=card_type, duration=duration, **extra)


@pytest.fixture
def cards():
    return [
        card(1, "INT. KITCHEN - DAY", "scene", 3, notes=["Bring the kettle: Ask props"]),
        card(2, "Wide", markdown_content="@ANA\nMorning.\n\nShe pours.\nSteam rises."),
        card(3, "Close", duration=0, camera_direction="Close", shot_status="edited"),
        card(4, "Remember the light", "note", 4),
        card(5, "EXT. GARDEN - NIGHT", "scene", None),
        card(6, "Moon", duration=1),
    ]


@pytest.fixture
def root(cards):
    return parse(FCPXMLGenerator("Two scenes", media_folder="Media").generate(cards))


def gaps(root):
    return root.findall("library/event/project/sequence/spine/gap")


class TestOrder:
    def test_scenes_and_shots_keep_their_order_and_notes_are_skipped(self, root):
        assert [gap.get("name") for gap in gaps(root)] == [
            "1. INT. KITCHEN - DAY", "2. Wide", "3. Close", "4. EXT. GARDEN - NIGHT", "5. Moon"]

    def test_scene_note_cards_go_in_the_scene_clip_note(self, root):
        assert "Note card: Bring the kettle: Ask props" in gaps(root)[0].find("note").text
        assert "Note card" not in gaps(root)[1].find("note").text

    def test_scenes_get_numbered_chapter_markers(self, root):
        markers = [gap.find("marker").get("value") for gap in gaps(root)]
        assert markers[0] == "Scene 1: INT. KITCHEN - DAY"
        assert markers[3] == "Scene 2: EXT. GARDEN - NIGHT"
        assert markers[1] == "Wide"

    def test_a_drag_clip_skips_notes_too(self, cards):
        root = parse(FCPXMLGenerator("Clip").generate_clip(cards, name="Clip"))
        names = [gap.get("name") for gap in root.findall("resources/media/sequence/spine/gap")]
        assert len(names) == 5 and not any("Remember" in name for name in names)
        assert frames(root.find("ref-clip").get("duration")) == (3 + 2 + 5 + 5 + 1) * 25

    def test_generate_from_models_skips_notes(self):
        storyboard = SimpleNamespace(title="Board", description=None)
        models = [
            SimpleNamespace(id=1, title="Scene", card_type=CardType.SCENE, duration=2, markdown_content=None,
                            camera_direction=None, position=1, parent_card_id=None),
            SimpleNamespace(id=2, title="Note", card_type=CardType.NOTE, duration=2, markdown_content=None,
                            camera_direction=None, position=1, parent_card_id=1),
            SimpleNamespace(id=3, title="Shot", card_type=CardType.SHOT, duration=None, markdown_content=None,
                            camera_direction=None, position=2, parent_card_id=1),
        ]
        root = parse(generate_fcpxml_from_storyboard(storyboard, models))
        assert [gap.get("name") for gap in gaps(root)] == ["1. Scene", "2. Shot"]


class TestTiming:
    def test_clips_follow_each_other_with_a_5s_default(self, root):
        offsets = [frames(gap.get("offset")) for gap in gaps(root)]
        durations = [frames(gap.get("duration")) for gap in gaps(root)]
        assert durations == [75, 50, 125, 125, 25]
        assert offsets == [0, 75, 125, 250, 375]

    def test_the_sequence_runs_as_long_as_its_clips(self, root):
        sequence = root.find("library/event/project/sequence")
        assert frames(sequence.get("duration")) == sum(frames(g.get("duration")) for g in gaps(root))

    def test_captions_fill_their_clip(self, root):
        for gap in gaps(root):
            captions = gap.findall("caption")
            assert captions
            assert sum(frames(c.get("duration")) for c in captions) == frames(gap.get("duration"))
            assert frames(captions[0].get("offset")) == 0

    def test_long_script_is_split_into_two_line_captions(self, root):
        captions = gaps(root)[1].findall("caption")
        assert len(captions) == 2
        assert all(len(c.find("text/text-style").text.split("\n")) <= 2 for c in captions)

    def test_clip_seconds(self):
        assert clip_seconds(card(1, "A", duration=None)) == 5
        assert clip_seconds(card(1, "A", duration=7)) == 7


class TestStructure:
    def test_root_and_library_have_no_machine_path(self, root):
        assert root.tag == "fcpxml" and root.get("version") == "1.11"
        library = root.find("library")
        assert library is not None and library.get("location") is None
        assert root.find("library/event").get("name") == "Two scenes"

    def test_ids_are_unique_and_references_resolve(self, root):
        ids = [element.get("id") for element in root.find("resources")]
        assert len(ids) == len(set(ids))
        formats = {e.get("id") for e in root.findall("resources/format")}
        effects = {e.get("id") for e in root.findall("resources/effect")}
        assert root.find("library/event/project/sequence").get("format") in formats
        assert all(t.get("ref") in effects for t in root.iter("title"))
        style_ids = [d.get("id") for d in root.iter("text-style-def")]
        assert len(style_ids) == len(set(style_ids))
        refs = {s.get("ref") for s in root.iter("text-style") if s.get("ref")}
        assert refs <= set(style_ids)

    def test_gap_children_come_in_dtd_order(self, root):
        for gap in gaps(root):
            order = [GAP_CHILD_ORDER.index(child.tag) for child in gap]
            assert order == sorted(order), [child.tag for child in gap]

    def test_text_with_control_characters_stays_well_formed(self):
        text = FCPXMLGenerator("A & B <c>").generate([card(1, "Bell \x07 & <ring>", markdown_content="Ding\x00")])
        root = parse(text)
        assert gaps(root)[0].get("name") == "1. Bell  & <ring>"

    def test_an_empty_export_still_parses(self):
        root = parse(FCPXMLGenerator("Empty").generate([]))
        assert gaps(root) == []


@pytest.fixture
def board(db, test_user):
    storyboard = Storyboard(user_id=test_user.id, title="Notes board")
    db.add(storyboard)
    db.commit()
    scene = Card(storyboard_id=storyboard.id, title="Arrival", card_type=CardType.SCENE, position=1, duration=2)
    db.add(scene)
    db.commit()
    db.add_all([
        Card(storyboard_id=storyboard.id, parent_card_id=scene.id, title="Wide", card_type=CardType.SHOT,
             position=1, duration=4),
        Card(storyboard_id=storyboard.id, parent_card_id=scene.id, title="Check the gate", card_type=CardType.NOTE,
             position=2, duration=9, markdown_content="Is it  open?"),
        Card(storyboard_id=storyboard.id, parent_card_id=scene.id, title="Close", card_type=CardType.SHOT,
             position=3, duration=1),
    ])
    db.commit()
    return storyboard


class TestExportEndpoints:
    def test_zip_export_leaves_notes_off_the_timeline(self, client, auth_headers, board):
        response = client.get(f"/api/export/storyboards/{board.id}/fcpxml", headers=auth_headers)
        assert response.status_code == 200
        archive = zipfile.ZipFile(io.BytesIO(response.content))
        document = next(name for name in archive.namelist() if name.endswith(".fcpxml"))
        root = parse(archive.read(document).decode())
        assert [gap.get("name") for gap in gaps(root)] == ["1. Arrival", "2. Wide", "3. Close"]
        assert "Note card: Check the gate: Is it open?" in gaps(root)[0].find("note").text
        assert len([n for n in archive.namelist() if n.startswith("Media/")]) == 3
        assert "Users/Shared" not in archive.read(document).decode()

    def test_timeline_and_project_agree_without_notes(self, client, auth_headers, board):
        timeline = client.get(f"/api/export/storyboards/{board.id}/fcpxml/timeline", headers=auth_headers).json()
        assert [(c["title"], c["start"]) for c in timeline["cards"]] == [("Arrival", 0), ("Wide", 2), ("Close", 6)]
        assert timeline["duration"] == 7
        root = parse(client.get(f"/api/export/storyboards/{board.id}/fcpxml/project", headers=auth_headers).text)
        assert [frames(g.get("offset")) // 25 for g in gaps(root)] == [0, 2, 6]
