"""
The final cut (issue #438): one cut per project marked as the finished
video, its real length against the target and each section's plan, the
measured speaking speed, and the real length on the performance dashboard.
"""
from datetime import datetime, timezone

import pytest

from app.models import (
    Card, CardType, CollaborationRole, Cut, CutSceneMarker, CutStatus, PublishedVideo, Storyboard,
    StoryboardCollaborator,
)
from app.services import final_cut
from tests.conftest import make_ready_cut


@pytest.fixture
def board(db, test_user, pro_user):
    storyboard = Storyboard(user_id=test_user.id, title="Launch film", target_seconds=20)
    db.add(storyboard)
    db.commit()
    db.add(StoryboardCollaborator(storyboard_id=storyboard.id, user_id=pro_user.id, role=CollaborationRole.VIEWER))
    db.commit()
    return storyboard


def add_scenes(db, board):
    """Two scenes planned at 6s and 4s, with 20 spoken words in their shots."""
    intro = Card(storyboard_id=board.id, card_type=CardType.SCENE, title="Intro", position=0, duration=6)
    build = Card(storyboard_id=board.id, card_type=CardType.SCENE, title="Build", position=1, duration=4)
    db.add_all([intro, build])
    db.flush()
    db.add_all([
        Card(storyboard_id=board.id, card_type=CardType.SHOT, parent_card_id=intro.id, title="Hello", position=0, duration=6,
             markdown_content="one two three four five six seven eight nine ten\n// not said at all"),
        Card(storyboard_id=board.id, card_type=CardType.SHOT, parent_card_id=build.id, title="Solder", position=1, duration=4,
             markdown_content="one two three four five six seven eight nine ten"),
    ])
    db.commit()
    return intro, build


def mark(client, headers, cut, final=True):
    return client.put(f"/api/cuts/{cut.id}/final", json={"final": final}, headers=headers)


def report(client, headers, board):
    response = client.get(f"/api/storyboards/{board.id}/final-cut", headers=headers)
    assert response.status_code == 200
    return response.json()


def test_no_report_until_a_cut_is_final(client, auth_headers, board, db):
    make_ready_cut(db, board.id)
    assert report(client, auth_headers, board) is None


def test_one_final_per_project(client, auth_headers, board, db):
    first = make_ready_cut(db, board.id, title="v1")
    second = make_ready_cut(db, board.id, title="v2")
    assert mark(client, auth_headers, first).json()["is_final"] is True
    assert mark(client, auth_headers, second).json()["is_final"] is True
    db.expire_all()
    assert (db.get(Cut, first.id).is_final, db.get(Cut, second.id).is_final) == (False, True)
    listed = client.get(f"/api/storyboards/{board.id}/cuts", headers=auth_headers).json()
    assert [cut["is_final"] for cut in listed] == [True, False]
    assert mark(client, auth_headers, second, final=False).json()["is_final"] is False
    assert report(client, auth_headers, board) is None


def test_a_cut_still_processing_cannot_be_final(client, auth_headers, board, db):
    cut = make_ready_cut(db, board.id)
    cut.status = CutStatus.PROCESSING
    db.commit()
    response = mark(client, auth_headers, cut)
    assert response.status_code == 400
    assert "finished processing" in response.json()["detail"]


def test_viewers_cannot_mark_but_can_read(client, auth_headers, pro_auth_headers, board, db):
    cut = make_ready_cut(db, board.id)
    assert mark(client, pro_auth_headers, cut).status_code == 403
    mark(client, auth_headers, cut)
    assert report(client, pro_auth_headers, board)["cut_id"] == cut.id


def test_outsiders_cannot_read_the_report(client, premium_auth_headers, board):
    response = client.get(f"/api/storyboards/{board.id}/final-cut", headers=premium_auth_headers)
    assert response.status_code in (403, 404)


def test_report_compares_plan_and_real_time(client, auth_headers, board, db, test_user):
    intro, build = add_scenes(db, board)
    cut = make_ready_cut(db, board.id, title="Final", frames=25 * 30)  # 30 seconds
    db.add(CutSceneMarker(cut_id=cut.id, card_id=build.id, start_frame=25 * 18))
    db.commit()
    mark(client, auth_headers, cut)

    body = report(client, auth_headers, board)
    assert body["title"] == "Final" and body["real_seconds"] == 30.0
    assert (body["target_seconds"], body["planned_seconds"]) == (20, 10)
    assert [(s["title"], s["planned_seconds"], s["real_seconds"], s["placed"]) for s in body["sections"]] == [
        ("Intro", 6, 18.0, False), ("Build", 4, 12.0, True),
    ]
    assert body["all_placed"] is False
    # 20 words in 30 seconds is 40 a minute, slower than the account takes, so nothing is offered
    assert (body["words"], body["measured_words_per_minute"]) == (20, 40)
    assert body["words_per_minute"] == 150 and body["suggest_words_per_minute"] is None


def test_measured_speed_is_offered_and_follows_the_final(client, auth_headers, board, db, test_user):
    add_scenes(db, board)
    long_cut = make_ready_cut(db, board.id, title="Long", frames=25 * 10)  # 20 words in 10s = 120
    short_cut = make_ready_cut(db, board.id, title="Short", frames=25 * 6)  # 20 words in 6s = 200
    mark(client, auth_headers, long_cut)
    assert report(client, auth_headers, board)["suggest_words_per_minute"] == 120
    mark(client, auth_headers, short_cut)
    assert report(client, auth_headers, board)["suggest_words_per_minute"] == 200
    test_user.words_per_minute = 198
    db.commit()
    body = report(client, auth_headers, board)
    assert body["words_per_minute"] == 198 and body["suggest_words_per_minute"] is None


def test_final_length_reaches_the_performance_dashboard(client, auth_headers, board, db):
    video = PublishedVideo(storyboard_id=board.id, video_id="abcdefghijk", kind="main", is_main=True,
                           title="Launch", published_at=datetime(2026, 10, 1, tzinfo=timezone.utc))
    db.add(video)
    db.commit()

    def length():
        videos = client.get("/api/performance", headers=auth_headers).json()["videos"]
        return videos[0]["length_seconds"]

    assert length() == 20  # the target, until there is something better
    cut = make_ready_cut(db, board.id, frames=25 * 31)
    mark(client, auth_headers, cut)
    assert length() == 31
    video.duration_seconds = 33
    db.commit()
    assert length() == 33  # YouTube's own length wins


def test_helpers():
    assert final_cut.count_spoken_words("a b\n// c d\n  e") == 3
    assert final_cut.count_spoken_words(None) == 0
    assert final_cut.suggested_speed(None, 150) is None
    assert final_cut.suggested_speed(400, 150) is None
    assert final_cut.suggested_speed(152, 150) is None
    assert final_cut.suggested_speed(170, 150) == 170

    class NoRate:
        fps_num = fps_den = None
        duration_seconds, frame_count = 10.0, 250
    assert final_cut.frames_to_seconds(NoRate, 25) == 1.0
    assert final_cut.cut_seconds(NoRate) == 10.0
    NoRate.duration_seconds = None
    assert final_cut.frames_to_seconds(NoRate, 25) == 0.0
    assert final_cut.cut_seconds(NoRate) == 0.0


def test_final_cut_seconds(db, board):
    assert final_cut.final_cut_seconds(db, board.id) is None
    cut = make_ready_cut(db, board.id, frames=25 * 12)
    final_cut.set_final(db, cut, True)
    assert final_cut.final_cut_seconds(db, board.id) == 12
