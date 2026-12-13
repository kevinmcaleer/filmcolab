"""Story order for exports, lists and GET cards (issue #58)."""
import json
import xml.etree.ElementTree as ET

import pytest

from app.models import Card, CardType, Storyboard
from app.models.production import CardLocation, Location
from app.services.card_order import ordered_cards, story_index
from app.services.list_generators import (
    CallSheetGenerator, LocationsListGenerator, PropsListGenerator, ShotListGenerator,
)

STORY_ORDER = ["INT. KITCHEN - DAY", "Shot A", "Shot B", "EXT. GARDEN - NIGHT", "Shot C", "Shot D"]


@pytest.fixture
def board(db, test_user):
    """Two scenes of two shots, added so that ids and positions both interleave."""
    storyboard = Storyboard(user_id=test_user.id, title="Two scenes")
    db.add(storyboard)
    db.commit()
    one = Card(storyboard_id=storyboard.id, title="INT. KITCHEN - DAY", card_type=CardType.SCENE, position=1)
    two = Card(storyboard_id=storyboard.id, title="EXT. GARDEN - NIGHT", card_type=CardType.SCENE, position=2)
    db.add_all([one, two])
    db.commit()
    for title, scene, position in [("Shot C", two, 1), ("Shot A", one, 1), ("Shot D", two, 2), ("Shot B", one, 2)]:
        db.add(Card(storyboard_id=storyboard.id, parent_card_id=scene.id, title=title,
                    card_type=CardType.SHOT, position=position, duration=2,
                    markdown_content="@Ana holds the cup.\n// Prop: Cup"))
    db.commit()
    return storyboard


def titles(cards):
    return [card.title for card in cards]


class TestOrderedCards:
    def test_each_scene_is_followed_by_its_shots(self, db, board):
        assert titles(ordered_cards(db, board.id)) == STORY_ORDER

    def test_story_index_counts_in_story_order(self, db, board):
        index = story_index(db, board.id)
        by_title = {card.title: index[card.id] for card in db.query(Card).filter_by(storyboard_id=board.id)}
        assert sorted(by_title, key=by_title.get) == STORY_ORDER

    def test_notes_sit_with_their_scene_and_strays_go_last(self, db, board):
        one = db.query(Card).filter_by(title="INT. KITCHEN - DAY").one()
        db.add_all([
            Card(storyboard_id=board.id, parent_card_id=one.id, title="Note", card_type=CardType.NOTE, position=3),
            Card(storyboard_id=board.id, title="Loose note", card_type=CardType.NOTE, position=1),
        ])
        db.commit()
        assert titles(ordered_cards(db, board.id)) == (
            STORY_ORDER[:3] + ["Note"] + STORY_ORDER[3:] + ["Loose note"]
        )

    def test_an_unmigrated_board_is_migrated_first(self, db, test_user):
        storyboard = Storyboard(user_id=test_user.id, title="Flat")
        db.add(storyboard)
        db.commit()
        db.add_all([
            Card(storyboard_id=storyboard.id, title="Opening", card_type=CardType.SHOT, position=0),
            Card(storyboard_id=storyboard.id, title="### Kitchen", card_type=CardType.SHOT, position=1),
            Card(storyboard_id=storyboard.id, title="Kettle", card_type=CardType.SHOT, position=2),
        ])
        db.commit()
        cards = ordered_cards(db, storyboard.id)
        assert titles(cards) == ["Untitled Scene", "Opening", "Kitchen", "Kettle"]
        assert all(card.parent_card_id for card in cards if card.card_type == CardType.SHOT)

    def test_an_empty_board(self, db, test_user):
        storyboard = Storyboard(user_id=test_user.id, title="Empty")
        db.add(storyboard)
        db.commit()
        assert ordered_cards(db, storyboard.id) == []


class TestEndpoints:
    def test_get_cards(self, client, auth_headers, board):
        response = client.get(f"/api/storyboards/{board.id}/cards", headers=auth_headers)
        assert response.status_code == 200
        assert [card["title"] for card in response.json()["cards"]] == STORY_ORDER

    def test_json_export(self, client, auth_headers, board):
        response = client.get(f"/api/export/storyboards/{board.id}/json", headers=auth_headers)
        assert response.status_code == 200
        assert [card["title"] for card in json.loads(response.text)["cards"]] == STORY_ORDER

    def test_fcpxml_timeline(self, client, auth_headers, board):
        body = client.get(f"/api/export/storyboards/{board.id}/fcpxml/timeline", headers=auth_headers).json()
        assert [card["title"] for card in body["cards"]] == STORY_ORDER

    def test_fcpxml_project(self, client, auth_headers, board):
        response = client.get(f"/api/export/storyboards/{board.id}/fcpxml/project", headers=auth_headers)
        root = ET.fromstring(response.text.split("\n", 2)[2])
        names = [gap.get("name") for gap in root.iter("gap")]
        assert [name.split(". ", 1)[1] for name in names] == STORY_ORDER


class TestListGenerators:
    def test_shot_list(self, db, board):
        assert [item.title for item in ShotListGenerator(db, board.id).generate()] == STORY_ORDER

    def test_call_sheet_scenes(self, db, board):
        from app.models.character import Character
        db.add(Character(user_id=board.user_id, storyboard_id=board.id, name="Ana"))
        db.commit()
        entry = CallSheetGenerator(db, board.id).generate()[0]
        assert [scene["title"] for scene in entry.scenes] == ["Shot A", "Shot B", "Shot C", "Shot D"]

    def test_props_list_scenes(self, db, board):
        item = PropsListGenerator(db, board.id).generate()[0]
        assert [scene["title"] for scene in item.scenes] == ["Shot A", "Shot B", "Shot C", "Shot D"]

    def test_locations_list_scenes(self, db, board):
        location = Location(user_id=board.user_id, name="Studio")
        db.add(location)
        db.commit()
        for card in db.query(Card).filter(Card.storyboard_id == board.id, Card.card_type == CardType.SHOT):
            db.add(CardLocation(card_id=card.id, location_id=location.id))
        db.commit()
        studio = next(item for item in LocationsListGenerator(db, board.id).generate() if item["name"] == "Studio")
        assert [scene["title"] for scene in studio["scenes"]] == ["Shot A", "Shot B", "Shot C", "Shot D"]
