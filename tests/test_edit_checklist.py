"""
The Edit checklist (issue #436): open notes on cuts and shots that need a
pickup, in one list, with the count beside Edit on the stage bar.
"""
import pytest

from app.models import Card, CardType, CollaborationRole, Storyboard, StoryboardCollaborator, VideoNote, VideoNoteResolution
from app.services.edit_checklist import position_text, short
from tests.conftest import make_ready_cut


@pytest.fixture
def board(db, test_user, pro_user):
    storyboard = Storyboard(user_id=test_user.id, title="Launch film")
    db.add(storyboard)
    db.commit()
    db.add(StoryboardCollaborator(storyboard_id=storyboard.id, user_id=pro_user.id, role=CollaborationRole.EDITOR))
    db.commit()
    return storyboard


def checklist(client, headers, board):
    response = client.get(f"/api/storyboards/{board.id}/edit-checklist", headers=headers)
    assert response.status_code == 200
    return response.json()


def test_empty_until_there_is_something_to_do(client, auth_headers, board):
    assert checklist(client, auth_headers, board) == {"items": [], "count": 0}


def test_open_notes_and_pickups(client, auth_headers, board, db, test_user):
    cut = make_ready_cut(db, board.id, frames=250)
    db.add_all([
        VideoNote(cut_id=cut.id, start_frame=100, content="Louder here", author_name="Sam"),
        VideoNote(cut_id=cut.id, start_frame=5, content="Done already", author_name="Sam",
                  resolution=VideoNoteResolution.DONE),
        Card(storyboard_id=board.id, card_type=CardType.SHOT, title="Close up", position=1, shot_status="pickup",
             shoot_note="Out of focus"),
        Card(storyboard_id=board.id, card_type=CardType.SHOT, title="Wide", position=0, shot_status="filmed"),
    ])
    db.commit()
    listed = checklist(client, auth_headers, board)
    assert listed["count"] == 2
    note, pickup = listed["items"]
    assert note["kind"] == "note" and note["label"] == "Louder here" and note["url"] == f"/cuts/{cut.id}"
    assert note["detail"].endswith("· Sam") and " at 0:0" in note["detail"]
    assert pickup == {"kind": "pickup", "id": pickup["id"], "label": "Close up", "detail": "Out of focus",
                      "url": f"/storyboards/{board.id}/shoot"}
    steps = client.get(f"/api/storyboards/{board.id}/steps", headers=auth_headers).json()
    assert steps["edit_left"] == 2


def test_someone_elses_note_to_self_is_not_on_your_list(client, auth_headers, pro_auth_headers, board, db, test_user):
    cut = make_ready_cut(db, board.id, frames=250)
    db.add(VideoNote(cut_id=cut.id, start_frame=1, content="Fix my hair", author_name="Test", user_id=test_user.id,
                     only_me=True))
    db.commit()
    assert checklist(client, auth_headers, board)["count"] == 1
    assert checklist(client, pro_auth_headers, board)["count"] == 0


def test_outsiders_cannot_read_it(client, premium_auth_headers, board):
    assert client.get(f"/api/storyboards/{board.id}/edit-checklist", headers=premium_auth_headers).status_code in (403, 404)


def test_helpers():
    class FakeCut:
        fps_num, fps_den = 25, 1
    assert position_text(25 * 67, FakeCut) == "1:07"
    FakeCut.fps_num = None
    assert position_text(100, FakeCut) == "0:00"
    assert short("a  b\nc") == "a b c"
    assert len(short("x" * 300)) == 120 and short("x" * 300).endswith("…")
