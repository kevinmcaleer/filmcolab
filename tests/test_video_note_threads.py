"""
Replies, done / won't do and live updates on notes on a cut (issue #243).
"""
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import CollaborationRole, Storyboard, StoryboardCollaborator, VideoNote
from app.services import rate_limit
from app.services.notes_live import notes_rooms
from tests.conftest import make_ready_cut


@pytest.fixture(autouse=True)
def fresh_rate_limits():
    rate_limit.reset()
    yield


@pytest.fixture
def board(db, test_user):
    storyboard = Storyboard(user_id=test_user.id, title="Launch film")
    db.add(storyboard)
    db.commit()
    db.refresh(storyboard)
    return storyboard


@pytest.fixture
def cut(db, board):
    return make_ready_cut(db, board.id, frames=250)


@pytest.fixture
def guest_browser(client, auth_headers, cut):
    link = client.post(f"/api/cuts/{cut.id}/review-links", json={}, headers=auth_headers).json()
    token = link["url"].rsplit("/", 1)[1]
    browser = TestClient(app)
    browser.post(f"/api/review/{token}/join", json={"name": "Sam Client", "email": "sam@example.com"})
    browser.token = token
    return browser


@pytest.fixture
def note(client, auth_headers, guest_browser):
    """A client's note on frame 40."""
    return guest_browser.post(f"/api/review/{guest_browser.token}/notes",
                              json={"start_frame": 40, "note_type": "blur", "content": "Blur this face"}).json()


class TestReplies:
    def test_editor_and_client_reply_in_one_thread(self, client, auth_headers, cut, guest_browser, note):
        thread = client.post(f"/api/video-notes/{note['id']}/replies", json={"content": "Which face?"}, headers=auth_headers)
        assert thread.status_code == 201
        thread = guest_browser.post(f"/api/review/{guest_browser.token}/notes/{note['id']}/replies",
                                    json={"content": "The man on the left"}).json()
        assert [r["content"] for r in thread["replies"]] == ["Which face?", "The man on the left"]
        assert thread["replies"][0]["author_email"] is None  # guests don't see emails
        assert thread["replies"][1]["mine"] is True
        assert thread["replies"][0]["parent_id"] == note["id"]
        assert thread["replies"][0]["start_frame"] == 40

        # Replies aren't listed as notes of their own; members see emails
        listed = client.get(f"/api/cuts/{cut.id}/notes", headers=auth_headers).json()
        assert len(listed) == 1
        assert listed[0]["replies"][1]["author_email"] == "sam@example.com"

    def test_a_reply_to_a_reply_joins_the_thread(self, client, auth_headers, db, note):
        first = client.post(f"/api/video-notes/{note['id']}/replies", json={"content": "One"}, headers=auth_headers).json()
        reply_id = first["replies"][0]["id"]
        thread = client.post(f"/api/video-notes/{reply_id}/replies", json={"content": "Two"}, headers=auth_headers).json()
        assert thread["id"] == note["id"]
        assert len(thread["replies"]) == 2

    def test_empty_and_unknown(self, client, auth_headers, guest_browser, note):
        assert client.post(f"/api/video-notes/{note['id']}/replies", json={"content": ""}, headers=auth_headers).status_code == 422
        assert client.post("/api/video-notes/9999/replies", json={"content": "x"}, headers=auth_headers).status_code == 404
        assert guest_browser.post(f"/api/review/{guest_browser.token}/notes/9999/replies", json={"content": "x"}).status_code == 404

    def test_deleting_a_thread_takes_its_replies(self, client, auth_headers, db, note):
        client.post(f"/api/video-notes/{note['id']}/replies", json={"content": "Which face?"}, headers=auth_headers)
        assert client.delete(f"/api/video-notes/{note['id']}", headers=auth_headers).status_code == 204
        assert db.query(VideoNote).count() == 0

    def test_client_deletes_their_own_reply(self, client, auth_headers, db, guest_browser, note):
        thread = guest_browser.post(f"/api/review/{guest_browser.token}/notes/{note['id']}/replies", json={"content": "Oops"}).json()
        reply_id = thread["replies"][0]["id"]
        assert guest_browser.delete(f"/api/review/{guest_browser.token}/notes/{reply_id}").status_code == 204
        assert db.query(VideoNote).count() == 1


class TestStatus:
    def test_done_wont_do_and_reopen(self, client, auth_headers, guest_browser, note):
        done = client.post(f"/api/video-notes/{note['id']}/resolve", json={"resolution": "done"}, headers=auth_headers).json()
        assert (done["status"], done["resolved_by"]) == ("done", "Test User")
        assert done["resolved_at"]
        # The client sees the status
        seen = guest_browser.get(f"/api/review/{guest_browser.token}/notes").json()[0]
        assert seen["status"] == "done"
        wont = client.post(f"/api/video-notes/{note['id']}/resolve", json={"resolution": "wont_do"}, headers=auth_headers).json()
        assert wont["status"] == "wont_do"
        reopened = client.post(f"/api/video-notes/{note['id']}/reopen", headers=auth_headers).json()
        assert (reopened["status"], reopened["resolved_at"], reopened["resolved_by"]) == ("open", None, None)

    def test_resolving_a_reply_resolves_its_thread(self, client, auth_headers, note):
        thread = client.post(f"/api/video-notes/{note['id']}/replies", json={"content": "Done now"}, headers=auth_headers).json()
        resolved = client.post(f"/api/video-notes/{thread['replies'][0]['id']}/resolve", json={"resolution": "done"}, headers=auth_headers).json()
        assert (resolved["id"], resolved["status"]) == (note["id"], "done")

    def test_bad_resolution(self, client, auth_headers, note):
        assert client.post(f"/api/video-notes/{note['id']}/resolve", json={"resolution": "maybe"}, headers=auth_headers).status_code == 422

    def test_viewers_and_clients_cannot_set_status(self, client, db, premium_user, test_user, auth_headers, premium_auth_headers):
        storyboard = Storyboard(user_id=premium_user.id, title="Theirs")
        db.add(storyboard)
        db.commit()
        collaborator = StoryboardCollaborator(storyboard_id=storyboard.id, user_id=test_user.id, role=CollaborationRole.VIEWER)
        db.add(collaborator)
        db.commit()
        cut = make_ready_cut(db, storyboard.id)
        note = client.post(f"/api/cuts/{cut.id}/notes", json={"start_frame": 1, "content": "x"}, headers=premium_auth_headers).json()
        url = f"/api/video-notes/{note['id']}"
        assert client.post(f"{url}/resolve", json={"resolution": "done"}, headers=auth_headers).status_code == 403
        assert client.post(f"{url}/reopen", headers=auth_headers).status_code == 403
        # A viewer can still reply
        assert client.post(f"{url}/replies", json={"content": "Seen"}, headers=auth_headers).status_code == 201
        collaborator.role = CollaborationRole.EDITOR
        db.commit()
        assert client.post(f"{url}/resolve", json={"resolution": "done"}, headers=auth_headers).status_code == 200

    def test_outsiders_cannot_touch_notes(self, client, pro_auth_headers, note):
        assert client.post(f"/api/video-notes/{note['id']}/replies", json={"content": "x"}, headers=pro_auth_headers).status_code == 403
        assert client.post(f"/api/video-notes/{note['id']}/resolve", json={"resolution": "done"}, headers=pro_auth_headers).status_code == 403


class TestLive:
    def test_members_and_clients_hear_about_changes(self, client, auth_headers, cut, guest_browser, socket_db):
        token = auth_headers["Authorization"].split()[1]
        with client.websocket_connect(f"/ws/cuts/{cut.id}/notes?token={token}") as editor, \
                guest_browser.websocket_connect(f"/ws/review/{guest_browser.token}/notes") as guest:
            editor.send_json({"type": "ping"})
            assert editor.receive_json() == {"type": "pong"}
            assert notes_rooms.count(cut.id) == 2
            note = guest_browser.post(f"/api/review/{guest_browser.token}/notes", json={"start_frame": 3, "content": "Hi"}).json()
            assert editor.receive_json() == {"type": "notes_changed", "cut_id": cut.id}
            assert guest.receive_json()["type"] == "notes_changed"
            client.post(f"/api/video-notes/{note['id']}/resolve", json={"resolution": "done"}, headers=auth_headers)
            assert guest.receive_json()["type"] == "notes_changed"
            assert editor.receive_json()["type"] == "notes_changed"
        assert notes_rooms.count(cut.id) == 0

    def test_sockets_are_refused_without_access(self, client, pro_auth_headers, cut, guest_browser, socket_db):
        from starlette.websockets import WebSocketDisconnect
        token = pro_auth_headers["Authorization"].split()[1]
        for url, browser in [
            (f"/ws/cuts/{cut.id}/notes?token={token}", client),
            (f"/ws/cuts/9999/notes?token={token}", client),
            (f"/ws/review/{guest_browser.token}/notes", TestClient(app)),
            ("/ws/review/nope/notes", client),
        ]:
            with pytest.raises(WebSocketDisconnect):
                with browser.websocket_connect(url) as socket:
                    socket.receive_json()

    @pytest.mark.asyncio
    async def test_a_dead_socket_is_dropped(self):
        class Dead:
            async def send_text(self, _):
                raise RuntimeError("closed")
        dead = Dead()
        notes_rooms.join(77, dead)
        await notes_rooms.notes_changed(77)
        assert notes_rooms.count(77) == 0
        notes_rooms.leave(77, dead)
