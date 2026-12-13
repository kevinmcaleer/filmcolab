"""
YouTube chapters from the final cut (issue #439): times from the cut's
chapters, names and left-out scenes kept off the script, and YouTube's rules.
"""
import pytest

from app.models import Card, CardType, CollaborationRole, CutSceneMarker, Storyboard, StoryboardCollaborator
from app.services.final_cut import set_final
from app.services.youtube_chapters import timestamp
from tests.conftest import make_ready_cut


@pytest.fixture
def board(db, test_user, pro_user):
    storyboard = Storyboard(user_id=test_user.id, title="Robot arm")
    db.add(storyboard)
    db.commit()
    db.add(StoryboardCollaborator(storyboard_id=storyboard.id, user_id=pro_user.id, role=CollaborationRole.VIEWER))
    db.commit()
    return storyboard


@pytest.fixture
def scenes(db, board):
    made = [Card(storyboard_id=board.id, card_type=CardType.SCENE, title=title, position=index, duration=10)
            for index, title in enumerate(["Hook", "Parts", "Build", "Test"])]
    db.add_all(made)
    db.commit()
    return made


@pytest.fixture
def final(db, board, scenes):
    cut = make_ready_cut(db, board.id, title="Final", frames=25 * 125)  # 2m 5s
    for scene, seconds in zip(scenes, (0, 15, 50, 118)):
        db.add(CutSceneMarker(cut_id=cut.id, card_id=scene.id, start_frame=25 * seconds))
    db.commit()
    set_final(db, cut, True)
    return cut


def chapters(client, headers, board):
    return client.get(f"/api/storyboards/{board.id}/final-cut", headers=headers).json()


def edit(client, headers, board, scene, **change):
    return client.put(f"/api/storyboards/{board.id}/youtube-chapters/{scene.id}", json=change, headers=headers)


def test_text_and_rules(client, auth_headers, board, final):
    body = chapters(client, auth_headers, board)
    assert body["chapters_text"] == "0:00 Hook\n0:15 Parts\n0:50 Build\n1:58 Test"
    assert body["can_edit"] is True
    # Test runs 7 seconds to the end of the cut
    assert body["chapter_problems"] == [
        "Each chapter must be at least 10 seconds long. Too short: Test. Leave one out or move its start."]


def test_rename_and_leave_out_without_touching_the_script(client, auth_headers, board, scenes, final, db):
    hook, parts, build, test = scenes
    edit(client, auth_headers, board, test, skip=True)
    body = edit(client, auth_headers, board, parts, title="  What you need ").json()
    assert body["chapters_text"] == "0:00 Hook\n0:15 What you need\n0:50 Build"
    assert body["chapter_problems"] == []
    db.refresh(parts)
    assert parts.title == "Parts"
    # Leaving out the opening scene: the next chapter starts at 0:00
    body = edit(client, auth_headers, board, hook, skip=True).json()
    assert body["chapters_text"].splitlines()[0] == "0:00 What you need"
    assert body["chapter_problems"][0] == "YouTube needs at least 3 chapters; this list has 2."
    # An empty name and skip false go back to the scene
    edit(client, auth_headers, board, hook, skip=False)
    body = edit(client, auth_headers, board, parts, title="").json()
    assert body["chapters_text"].startswith("0:00 Hook\n0:15 Parts")
    db.refresh(board)
    assert board.chapter_edits == {str(test.id): {"skip": True}}


def test_estimated_starts_are_flagged(client, auth_headers, board, scenes, final, db):
    db.query(CutSceneMarker).filter(CutSceneMarker.card_id.in_([scenes[0].id, scenes[2].id])).delete()
    db.commit()
    body = chapters(client, auth_headers, board)
    assert [c["placed"] for c in body["chapters"]] == [False, True, False, True]
    assert "These start at estimated times: Build. Mark them on the cut before you publish." in body["chapter_problems"]


def test_viewers_read_but_cannot_edit(client, pro_auth_headers, board, scenes, final):
    assert chapters(client, pro_auth_headers, board)["can_edit"] is False
    assert edit(client, pro_auth_headers, board, scenes[0], skip=True).status_code == 403


def test_only_this_projects_scenes(client, auth_headers, board, final, db, test_user):
    other = Storyboard(user_id=test_user.id, title="Other")
    db.add(other)
    db.commit()
    stranger = Card(storyboard_id=other.id, card_type=CardType.SCENE, title="Elsewhere", position=0)
    db.add(stranger)
    db.commit()
    assert edit(client, auth_headers, board, stranger, skip=True).status_code == 404


def test_timestamps():
    assert [timestamp(s) for s in (0, 9, 65, 725, 3723)] == ["0:00", "0:09", "1:05", "12:05", "1:02:03"]
