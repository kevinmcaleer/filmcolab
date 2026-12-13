"""`// Slide:` cues say which slide is up from that line (issue #449)."""
from app.services.creator_lists import creator_lists
from app.services.fcpxml_generator import FCPXMLCard, FCPXMLGenerator
from app.services.script_parser import cue_kind, parse_editor_cards, shot_cues
from app.services.slides_from_script import script_sections

SCRIPT = "### Hook\n\n! TALKING HEAD\n\nHi there.\n// Slide: What you need\n// On screen: Parts list\n"


def test_slide_cues_are_shot_cues_kept_in_the_shot_text():
    shot = parse_editor_cards(SCRIPT)[1]
    assert "// Slide: What you need" in shot.content
    assert shot_cues(shot.content) == [("slide", "What you need"), ("on_screen", "Parts list")]
    assert [cue_kind(w) for w in ("Slide", "B-roll", "broll", "On screen", "on-screen text")] == [
        "slide", "broll", "broll", "on_screen", "on_screen"]


def test_slide_cues_are_not_said_and_do_not_change_the_timing():
    with_cue = parse_editor_cards("! TALKING HEAD\n\nHello there.\n// Slide: A slide with a long title here")[0]
    without = parse_editor_cards("! TALKING HEAD\n\nHello there.")[0]
    assert with_cue.duration == without.duration


def test_final_cut_notes_name_the_slide():
    card = FCPXMLCard(id=1, title="Hook", card_type="shot", duration=5, camera_direction="TALKING HEAD",
                      markdown_content="Hi.\n// Slide: What you need")
    assert "Slide: What you need" in FCPXMLGenerator(storyboard_title="Arm").generate([card])


def test_the_graphics_list_names_slides():
    graphics = creator_lists(SCRIPT)["graphics"]
    assert [item.name for item in graphics] == ["Slide: What you need", "Parts list"]
    assert graphics[0].detail == "Hi there."


def test_slide_cues_do_not_become_bullets_on_the_slides():
    sections = script_sections(SCRIPT, "Arm")
    assert sections[1].bullets == ["Parts list"]
