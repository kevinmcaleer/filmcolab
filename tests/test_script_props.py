"""Props named in `// Prop:` lines of a shot's script (issue #360)."""
import json
from pathlib import Path

import pytest

from app.models import Card, CardType, Storyboard
from app.models.production import CardProp, Prop
from app.services.list_generators import PropsListGenerator, ShotListGenerator
from app.services.script_props import parse_prop, props_in

CASES = json.loads((Path(__file__).parent / "fixtures" / "script_props.json").read_text())


@pytest.mark.parametrize("text,expected", CASES["parse"].items())
def test_parse_prop_matches_the_shared_cases(text, expected):
    prop = parse_prop(text)
    assert [prop.name, prop.quantity] == expected


@pytest.mark.parametrize("case", CASES["shots"])
def test_props_in_matches_the_shared_cases(case):
    assert [[p.name, p.quantity] for p in props_in(case["text"])] == case["props"]


def test_props_in_takes_empty_text():
    assert props_in(None) == []
    assert props_in("") == []


@pytest.fixture
def test_storyboard(db, test_user):
    storyboard = Storyboard(user_id=test_user.id, title="Heist")
    db.add(storyboard)
    db.commit()
    db.refresh(storyboard)
    return storyboard


def _shot(db, storyboard, position, title, content, scene=None):
    card = Card(storyboard_id=storyboard.id, card_type=CardType.SHOT, position=position,
                title=title, markdown_content=content, parent_card_id=scene.id if scene else None)
    db.add(card)
    db.commit()
    db.refresh(card)
    return card


def test_props_list_reads_the_script(db, test_storyboard):
    # Shots in a scene, so the lazy migration leaves their positions alone (#58)
    scene = Card(storyboard_id=test_storyboard.id, card_type=CardType.SCENE, position=0, title="Vault")
    db.add(scene)
    db.commit()
    _shot(db, test_storyboard, 0, "Break in", "Mara lifts it.\n// Prop: crowbar\n// Prop: torch x2", scene)
    _shot(db, test_storyboard, 1, "Run", "// Props: Crowbar, map", scene)

    items = PropsListGenerator(db, test_storyboard.id).generate()

    assert [(i.prop_name, i.total_quantity, len(i.scenes)) for i in items] == [
        ("crowbar", 2, 2), ("map", 1, 1), ("torch", 2, 1)]
    html = PropsListGenerator(db, test_storyboard.id).to_html("Heist")
    assert "crowbar" in html and "#1, #2" in html


def test_props_list_joins_script_props_to_assigned_ones(db, test_storyboard, test_user):
    card = _shot(db, test_storyboard, 0, "Break in", "// Prop: Crowbar")
    other = _shot(db, test_storyboard, 1, "Run", "// Prop: crowbar")
    prop = Prop(user_id=test_user.id, name="Crowbar")
    db.add(prop)
    db.commit()
    db.add(CardProp(card_id=card.id, prop_id=prop.id, quantity=1))
    db.commit()

    items = PropsListGenerator(db, test_storyboard.id).generate()

    assert len(items) == 1
    assert items[0].prop_id == prop.id
    assert [s["card_id"] for s in items[0].scenes] == [card.id, other.id]
    assert items[0].total_quantity == 2


def test_empty_props_list_says_how_to_add_one(db, test_storyboard):
    html = PropsListGenerator(db, test_storyboard.id).to_html("Heist")
    assert "// Prop: name" in html


def test_shot_list_shows_script_props(db, test_storyboard):
    _shot(db, test_storyboard, 0, "Bench", "// Prop: servo x4")
    shots = ShotListGenerator(db, test_storyboard.id).generate()
    bench = next(shot for shot in shots if shot.title == "Bench")
    assert bench.props == [{"name": "servo", "quantity": 4}]


def test_prop_lines_stay_in_the_shot_when_the_script_is_saved():
    from app.services.script_parser import parse_editor_cards
    cards = parse_editor_cards("### Docks\n! WIDE\nMara waits.\n// Prop: crowbar\n// just a comment\n")
    shot = [c for c in cards if c.type == "shot"][0]
    assert shot.content == "Mara waits.\n// Prop: crowbar"
    assert [p.name for p in props_in(shot.content)] == ["crowbar"]
