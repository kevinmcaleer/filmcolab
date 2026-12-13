"""
Notes to self on a cut (issue #433): only the author sees an "Only me" note,
never another member or a guest reviewer, in any response.
"""
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import CollaborationRole, Storyboard, StoryboardCollaborator
from app.services import rate_limit
from tests.conftest import make_ready_cut


@pytest.fixture(autouse=True)
def fresh_rate_limits():
    rate_limit.reset()
    yield


@pytest.fixture
def cut(db, test_user, pro_user):
    board = Storyboard(user_id=test_user.id, title="Launch film")
    db.add(board)
    db.commit()
    db.add(StoryboardCollaborator(storyboard_id=board.id, user_id=pro_user.id, role=CollaborationRole.EDITOR))
    db.commit()
    return make_ready_cut(db, board.id, frames=250)


@pytest.fixture
def guest(client, auth_headers, cut):
    link = client.post(f"/api/cuts/{cut.id}/review-links", json={}, headers=auth_headers).json()
    browser = TestClient(app)
    browser.token = link["url"].rsplit("/", 1)[1]
    browser.post(f"/api/review/{browser.token}/join", json={"name": "Sam Client", "email": "sam@example.com"})
    return browser


@pytest.fixture
def notes(client, auth_headers, cut):
    url = f"/api/cuts/{cut.id}/notes"
    secret = client.post(url, json={"start_frame": 10, "content": "Fix my hair", "only_me": True}, headers=auth_headers).json()
    shared = client.post(url, json={"start_frame": 20, "content": "Louder"}, headers=auth_headers).json()
    return secret, shared


def test_the_author_sees_their_note_to_self(client, auth_headers, cut, notes):
    secret, shared = notes
    assert secret["only_me"] is True and shared["only_me"] is False
    listed = client.get(f"/api/cuts/{cut.id}/notes", headers=auth_headers).json()
    assert [n["id"] for n in listed] == [secret["id"], shared["id"]]
    thread = client.post(f"/api/video-notes/{secret['id']}/replies", json={"content": "Done it"}, headers=auth_headers)
    assert thread.status_code == 201 and thread.json()["replies"][0]["only_me"] is True


def test_another_member_never_gets_it(client, pro_auth_headers, cut, notes):
    secret, shared = notes
    listed = client.get(f"/api/cuts/{cut.id}/notes", headers=pro_auth_headers).json()
    assert [n["id"] for n in listed] == [shared["id"]]
    for call in (
        lambda: client.post(f"/api/video-notes/{secret['id']}/replies", json={"content": "x"}, headers=pro_auth_headers),
        lambda: client.post(f"/api/video-notes/{secret['id']}/resolve", json={"resolution": "done"}, headers=pro_auth_headers),
        lambda: client.post(f"/api/video-notes/{secret['id']}/reopen", headers=pro_auth_headers),
        lambda: client.delete(f"/api/video-notes/{secret['id']}", headers=pro_auth_headers),
    ):
        assert call().status_code == 404
    markers = client.get(f"/api/cuts/{cut.id}/notes/fcpxml", headers=pro_auth_headers).text
    assert "Fix my hair" not in markers and "Louder" in markers
    cuts = client.get(f"/api/storyboards/{cut.storyboard_id}/cuts", headers=pro_auth_headers).json()
    assert cuts[0]["open_notes"] == 1


def test_a_guest_never_gets_it(guest, cut, notes):
    secret, shared = notes
    listed = guest.get(f"/api/review/{guest.token}/notes")
    assert listed.status_code == 200
    assert [n["id"] for n in listed.json()] == [shared["id"]]
    assert "Fix my hair" not in listed.text
    base = f"/api/review/{guest.token}/notes/{secret['id']}"
    assert guest.post(f"{base}/replies", json={"content": "x"}).status_code == 404
    assert guest.delete(base).status_code == 404


def test_a_guest_cannot_write_a_note_to_self(guest, client, auth_headers, cut):
    note = guest.post(f"/api/review/{guest.token}/notes", json={"start_frame": 5, "content": "Hm", "only_me": True}).json()
    assert note["only_me"] is False
    listed = client.get(f"/api/cuts/{cut.id}/notes", headers=auth_headers).json()
    assert any(n["id"] == note["id"] for n in listed)


def test_the_author_counts_it_as_open(client, auth_headers, cut, notes):
    cuts = client.get(f"/api/storyboards/{cut.storyboard_id}/cuts", headers=auth_headers).json()
    assert cuts[0]["open_notes"] == 2
