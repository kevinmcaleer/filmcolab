"""
Frames from a cut (issue #443): which shot a frame falls in, a frame on a
shot as its own picture (never replacing one without asking), filling shots
that have no picture, and a full-size frame to download. Frames come from
the source with real ffmpeg.
"""
import pytest

from app.models import Card, CardType, CollaborationRole, Cut, CutSceneMarker, Storyboard, StoryboardCollaborator
from app.services import cut_frames
from tests.conftest import make_ready_cut, upload_cut


@pytest.fixture
def board(db, test_user, pro_user):
    storyboard = Storyboard(user_id=test_user.id, title="Robot arm")
    db.add(storyboard)
    db.commit()
    db.add(StoryboardCollaborator(storyboard_id=storyboard.id, user_id=pro_user.id, role=CollaborationRole.VIEWER))
    db.commit()
    return storyboard


@pytest.fixture
def shots(db, board):
    """Two scenes: Hook (one 4s shot) and Build (a 2s and a 6s shot)."""
    hook = Card(storyboard_id=board.id, card_type=CardType.SCENE, title="Hook", position=0)
    build = Card(storyboard_id=board.id, card_type=CardType.SCENE, title="Build", position=3)
    db.add_all([hook, build])
    db.flush()
    made = [
        Card(storyboard_id=board.id, card_type=CardType.SHOT, parent_card_id=hook.id, title="Wave", position=1,
             duration=4),
        Card(storyboard_id=board.id, card_type=CardType.SHOT, parent_card_id=build.id, title="Parts", position=4,
             duration=2),
        Card(storyboard_id=board.id, card_type=CardType.SHOT, parent_card_id=build.id, title="Solder", position=5,
             duration=6),
    ]
    db.add_all(made)
    db.commit()
    return hook, build, made


@pytest.fixture
def cut(client, auth_headers, board, shots, cut_storage, sample_video, db):
    """The 2 second, 50 frame sample, with Build placed at frame 10."""
    uploaded = upload_cut(client, auth_headers, board.id, sample_video)
    db.add(CutSceneMarker(cut_id=uploaded["id"], card_id=shots[1].id, start_frame=10))
    db.commit()
    return db.get(Cut, uploaded["id"])


def test_shot_spans_share_a_scene_by_planned_length(db, cut, shots):
    spans = cut_frames.shot_spans(db, cut)
    assert [(s.title, s.start_frame, s.end_frame, s.placed) for s in spans] == [
        ("Wave", 0, 9, False), ("Parts", 10, 19, True), ("Solder", 20, 49, True),
    ]
    assert cut_frames.shot_at(db, cut, 25).title == "Solder"


def test_shot_at_api(client, pro_auth_headers, cut):
    body = client.get(f"/api/cuts/{cut.id}/shot-at?frame=12", headers=pro_auth_headers).json()
    assert (body["title"], body["scene_title"], body["has_picture"]) == ("Parts", "Build", False)


def test_frame_on_a_shot_and_never_replaced_without_asking(client, auth_headers, cut, shots, db):
    response = client.post(f"/api/cuts/{cut.id}/frames/30/shot", json={}, headers=auth_headers)
    assert response.status_code == 200, response.text
    assert response.json()["id"] == shots[2][2].id
    solder = db.get(Card, shots[2][2].id)
    db.refresh(solder)
    first_key = solder.picture_key
    assert first_key and (solder.picture_width, solder.picture_height) == (320, 240)

    again = client.post(f"/api/cuts/{cut.id}/frames/40/shot", json={}, headers=auth_headers)
    assert again.status_code == 409 and "already has its own picture" in again.json()["detail"]
    replaced = client.post(f"/api/cuts/{cut.id}/frames/40/shot", json={"replace": True}, headers=auth_headers)
    assert replaced.status_code == 200
    db.refresh(solder)
    assert solder.picture_key != first_key


def test_viewers_cannot_put_frames_on_shots(client, pro_auth_headers, cut):
    assert client.post(f"/api/cuts/{cut.id}/frames/30/shot", json={}, headers=pro_auth_headers).status_code == 403
    assert client.get(f"/api/cuts/{cut.id}/fill-pictures", headers=pro_auth_headers).status_code == 403


def test_fill_previews_then_fills_placed_shots_without_pictures(client, auth_headers, cut, shots, db):
    client.post(f"/api/cuts/{cut.id}/frames/15/shot", json={}, headers=auth_headers)  # Parts has one now
    preview = client.get(f"/api/cuts/{cut.id}/fill-pictures", headers=auth_headers).json()
    # Wave's scene is an estimate and Parts has a picture, so only Solder
    assert [s["title"] for s in preview] == ["Solder"]
    body = client.post(f"/api/cuts/{cut.id}/fill-pictures", json={}, headers=auth_headers).json()
    assert body == {"filled": [shots[2][2].id], "failed": []}
    assert client.get(f"/api/cuts/{cut.id}/fill-pictures", headers=auth_headers).json() == []


def test_fill_only_the_ticked_shots(client, auth_headers, cut, shots, db):
    body = client.post(f"/api/cuts/{cut.id}/fill-pictures", json={"card_ids": []}, headers=auth_headers).json()
    assert body == {"filled": [], "failed": []}


def test_download_a_full_size_frame(client, pro_auth_headers, cut):
    response = client.get(f"/api/cuts/{cut.id}/frames/5.jpg", headers=pro_auth_headers)
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/jpeg"
    assert response.content[:2] == b"\xff\xd8"
    assert 'filename="sample cut frame 5.jpg"' in response.headers["content-disposition"]


def test_frames_outside_the_cut_or_without_a_source(client, auth_headers, board, cut, db):
    assert client.get(f"/api/cuts/{cut.id}/frames/500.jpg", headers=auth_headers).status_code == 422
    assert client.post(f"/api/cuts/{cut.id}/frames/500/shot", json={}, headers=auth_headers).status_code == 404
    bare = make_ready_cut(db, board.id)
    bare.source_key = None
    db.commit()
    response = client.get(f"/api/cuts/{bare.id}/frames/1.jpg", headers=auth_headers)
    assert response.status_code == 422 and "original file" in response.json()["detail"]


def test_missing_source_file(client, auth_headers, board, cut_storage, db):
    gone = make_ready_cut(db, board.id)
    gone.source_key = "projects/x/source.mov"
    db.commit()
    assert "missing" in client.get(f"/api/cuts/{gone.id}/frames/1.jpg", headers=auth_headers).json()["detail"]


def test_frame_seconds_without_a_rate():
    class NoRate:
        fps_num = fps_den = None
        duration_seconds, frame_count = 10.0, 250
    assert cut_frames.frame_seconds(NoRate, 25) == 1.0
    NoRate.duration_seconds = None
    assert cut_frames.frame_seconds(NoRate, 25) == 0.0
