"""FCPXML for dragging one scene or shot onto a Final Cut timeline (issues #147, #150)."""
import xml.etree.ElementTree as ET

import pytest

from app.models import Card, CardType, Storyboard
from app.services.api_tokens import create_api_token


def parse(text: str) -> ET.Element:
    return ET.fromstring(text.split("\n", 2)[2])


@pytest.fixture
def board(db, test_user):
    storyboard = Storyboard(user_id=test_user.id, title="Factory tour")
    db.add(storyboard)
    db.commit()
    scene = Card(storyboard_id=storyboard.id, title="Arrival", card_type=CardType.SCENE, position=0)
    empty = Card(storyboard_id=storyboard.id, title="Later", card_type=CardType.SCENE, position=1)
    note = Card(storyboard_id=storyboard.id, title="Note", card_type=CardType.NOTE, position=2)
    db.add_all([scene, empty, note])
    db.commit()
    db.add_all([
        Card(storyboard_id=storyboard.id, parent_card_id=scene.id, title="Close up", card_type=CardType.SHOT,
             position=1, camera_direction="Close", markdown_content="We made it."),
        Card(storyboard_id=storyboard.id, parent_card_id=scene.id, title="Wide", card_type=CardType.SHOT,
             position=0, duration=4, shot_status="filmed"),
    ])
    db.commit()
    return storyboard, scene, empty, note


def url(board_id, card_id):
    return f"/api/export/storyboards/{board_id}/fcpxml/cards/{card_id}"


class TestCardDrag:
    def test_a_scene_is_one_compound_clip_of_its_shots(self, client, auth_headers, board):
        storyboard, scene, _, _ = board
        response = client.get(url(storyboard.id, scene.id), headers=auth_headers)
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("application/xml")
        root = parse(response.text)
        assert root.find("library") is None
        clip = root.find("ref-clip")
        media = root.find("resources/media")
        assert clip.get("ref") == media.get("id")
        assert clip.get("name") == "Arrival"
        # 4s plus the 3s default, in shot order
        assert clip.get("duration") == "17500/2500s"
        gaps = media.findall("sequence/spine/gap")
        assert [g.get("name") for g in gaps] == ["1. Wide", "2. Close up"]
        assert gaps[0].find("marker").get("completed") == "0"

    def test_a_shot_on_its_own(self, client, auth_headers, db, board):
        storyboard, scene, _, _ = board
        shot = db.query(Card).filter(Card.title == "Close up").one()
        root = parse(client.get(url(storyboard.id, shot.id), headers=auth_headers).text)
        assert root.find("ref-clip").get("name") == "Close up"
        assert len(root.findall("resources/media/sequence/spine/gap")) == 1

    def test_works_with_an_api_token(self, client, db, test_user, board):
        storyboard, scene, _, _ = board
        _, token = create_api_token(db, test_user, "Final Cut")
        response = client.get(url(storyboard.id, scene.id), headers={"Authorization": f"Bearer {token}"})
        assert response.status_code == 200

    def test_errors(self, client, auth_headers, pro_auth_headers, board):
        storyboard, scene, empty, note = board
        assert client.get(url(storyboard.id, empty.id), headers=auth_headers).status_code == 400
        assert client.get(url(storyboard.id, note.id), headers=auth_headers).status_code == 404
        assert client.get(url(storyboard.id, 99999), headers=auth_headers).status_code == 404
        assert client.get(url(storyboard.id, scene.id), headers=pro_auth_headers).status_code == 403


class TestTimeline:
    def test_offsets_match_the_full_export(self, client, auth_headers, board):
        storyboard, scene, _, _ = board
        body = client.get(f"/api/export/storyboards/{storyboard.id}/fcpxml/timeline", headers=auth_headers).json()
        assert body["project_name"] == "Factory tour"
        # Full export order is by position; cards without a length run 5s there
        starts = [(c["title"], c["start"], c["duration"]) for c in body["cards"]]
        assert starts[0] == ("Arrival", 0, 5)
        assert body["duration"] == sum(c["duration"] for c in body["cards"])
        assert [c["start"] for c in body["cards"]] == sorted(c["start"] for c in body["cards"])

    def test_outsiders_cannot_read_it(self, client, pro_auth_headers, board):
        storyboard, _, _, _ = board
        response = client.get(f"/api/export/storyboards/{storyboard.id}/fcpxml/timeline", headers=pro_auth_headers)
        assert response.status_code == 403


class TestProjectDrag:
    def test_whole_project_as_one_document(self, client, auth_headers, board):
        storyboard, _, _, _ = board
        response = client.get(f"/api/export/storyboards/{storyboard.id}/fcpxml/project", headers=auth_headers)
        assert response.status_code == 200
        root = parse(response.text)
        assert root.find("library/event/project").get("name") == "Factory tour"

    def test_empty_project(self, client, auth_headers, db, test_user):
        empty = Storyboard(user_id=test_user.id, title="Empty")
        db.add(empty)
        db.commit()
        response = client.get(f"/api/export/storyboards/{empty.id}/fcpxml/project", headers=auth_headers)
        assert response.status_code == 400
