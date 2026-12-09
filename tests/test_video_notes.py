"""
Notes on a cut at a frame or over a range, from members and guests (issue #239).
"""
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import CollaborationRole, GuestReviewer, Storyboard, StoryboardCollaborator, VideoNote
from app.services import rate_limit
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
    """A client who has joined a review link for the cut."""
    link = client.post(f"/api/cuts/{cut.id}/review-links", json={}, headers=auth_headers).json()
    token = link["url"].rsplit("/", 1)[1]
    browser = TestClient(app)
    browser.post(f"/api/review/{token}/join", json={"name": "Sam Client", "email": "sam@example.com"})
    browser.token = token
    return browser


def post_note(client, url, headers=None, **body):
    response = client.post(url, json={"content": "Blur this person", **body}, headers=headers or {})
    return response


class TestMembers:
    def test_frame_and_range_notes_sorted_by_time(self, client, auth_headers, cut):
        url = f"/api/cuts/{cut.id}/notes"
        later = post_note(client, url, auth_headers, start_frame=120, end_frame=180, note_type="cut", content="Remove this section")
        assert later.status_code == 201
        assert later.json()["end_frame"] == 180
        frame = post_note(client, url, auth_headers, start_frame=48, note_type="blur").json()
        assert frame["end_frame"] is None
        assert frame["author_name"] == "Test User"
        assert frame["author_email"] == "test@example.com"
        assert frame["author_kind"] == "member"
        assert frame["mine"] is True

        listed = client.get(url, headers=auth_headers).json()
        assert [n["start_frame"] for n in listed] == [48, 120]
        assert [n["note_type"] for n in listed] == ["blur", "cut"]

    def test_same_start_and_end_is_a_frame_note(self, client, auth_headers, cut):
        note = post_note(client, f"/api/cuts/{cut.id}/notes", auth_headers, start_frame=10, end_frame=10).json()
        assert note["end_frame"] is None

    @pytest.mark.parametrize("body", [
        {"start_frame": -1},
        {"start_frame": 20, "end_frame": 10},
        {"start_frame": 0, "content": ""},
        {"start_frame": 0, "note_type": "sparkle"},
        {"start_frame": 0, "pos_x": 0.5},
        {"start_frame": 0, "pos_x": 1.2, "pos_y": 0.5},
        {"start_frame": 0, "pos_x": 0.5, "pos_y": -0.1},
    ])
    def test_invalid_notes(self, client, auth_headers, cut, body):
        response = client.post(f"/api/cuts/{cut.id}/notes", json={"content": "x", **body}, headers=auth_headers)
        assert response.status_code == 422

    def test_a_note_can_point_at_a_spot_on_the_picture(self, client, auth_headers, cut, guest_browser):
        url = f"/api/cuts/{cut.id}/notes"
        note = post_note(client, url, auth_headers, start_frame=12, pos_x=0.25, pos_y=0.75).json()
        assert (note["pos_x"], note["pos_y"], note["end_frame"]) == (0.25, 0.75, None)
        plain = post_note(client, url, auth_headers, start_frame=13).json()
        assert (plain["pos_x"], plain["pos_y"]) == (None, None)
        # Clients add and see them too
        guest = post_note(guest_browser, f"/api/review/{guest_browser.token}/notes", start_frame=14, pos_x=0, pos_y=1).json()
        assert (guest["pos_x"], guest["pos_y"]) == (0, 1)
        listed = guest_browser.get(f"/api/review/{guest_browser.token}/notes").json()
        assert [(n["pos_x"], n["pos_y"]) for n in listed] == [(0.25, 0.75), (None, None), (0, 1)]

    def test_past_the_end(self, client, auth_headers, cut):
        url = f"/api/cuts/{cut.id}/notes"
        assert post_note(client, url, auth_headers, start_frame=249).status_code == 201
        assert post_note(client, url, auth_headers, start_frame=250).status_code == 400
        assert post_note(client, url, auth_headers, start_frame=10, end_frame=400).status_code == 400

    def test_outsiders_cannot_read_or_write(self, client, pro_auth_headers, cut):
        assert client.get(f"/api/cuts/{cut.id}/notes", headers=pro_auth_headers).status_code == 403
        assert post_note(client, f"/api/cuts/{cut.id}/notes", pro_auth_headers, start_frame=1).status_code == 403

    def test_viewer_adds_and_deletes_own_but_not_others(self, client, db, premium_user, test_user, auth_headers, premium_auth_headers):
        storyboard = Storyboard(user_id=premium_user.id, title="Theirs")
        db.add(storyboard)
        db.commit()
        db.add(StoryboardCollaborator(storyboard_id=storyboard.id, user_id=test_user.id, role=CollaborationRole.VIEWER))
        db.commit()
        cut = make_ready_cut(db, storyboard.id)
        url = f"/api/cuts/{cut.id}/notes"
        own = post_note(client, url, auth_headers, start_frame=1).json()
        owners = post_note(client, url, premium_auth_headers, start_frame=2).json()
        assert client.delete(f"/api/video-notes/{owners['id']}", headers=auth_headers).status_code == 403
        assert client.delete(f"/api/video-notes/{own['id']}", headers=auth_headers).status_code == 204
        # The owner can delete anyone's
        other = post_note(client, url, auth_headers, start_frame=3).json()
        assert client.delete(f"/api/video-notes/{other['id']}", headers=premium_auth_headers).status_code == 204

    def test_delete_unknown(self, client, auth_headers):
        assert client.delete("/api/video-notes/999", headers=auth_headers).status_code == 404

    def test_notes_go_with_the_cut(self, client, auth_headers, db, cut, cut_storage):
        post_note(client, f"/api/cuts/{cut.id}/notes", auth_headers, start_frame=1)
        client.delete(f"/api/cuts/{cut.id}", headers=auth_headers)
        assert db.query(VideoNote).count() == 0


class TestGuests:
    def test_guest_adds_notes_with_their_name_and_email(self, client, auth_headers, cut, guest_browser):
        url = f"/api/review/{guest_browser.token}/notes"
        response = post_note(guest_browser, url, start_frame=30, end_frame=90, note_type="audio", content="Music too loud")
        assert response.status_code == 201
        note = response.json()
        assert note["author_name"] == "Sam Client"
        assert note["author_kind"] == "guest"
        assert note["author_email"] is None
        assert note["mine"] is True

        # The editor sees the reviewer's email on the same note
        members_view = client.get(f"/api/cuts/{cut.id}/notes", headers=auth_headers).json()
        assert members_view[0]["author_email"] == "sam@example.com"
        assert members_view[0]["mine"] is False

    def test_guest_sees_all_notes_without_emails(self, client, auth_headers, cut, guest_browser):
        post_note(client, f"/api/cuts/{cut.id}/notes", auth_headers, start_frame=5, content="Editor note")
        notes = guest_browser.get(f"/api/review/{guest_browser.token}/notes").json()
        assert [(n["author_name"], n["author_email"], n["mine"]) for n in notes] == [("Test User", None, False)]

    def test_guest_deletes_only_their_own(self, client, auth_headers, cut, guest_browser):
        base = f"/api/review/{guest_browser.token}/notes"
        own = post_note(guest_browser, base, start_frame=1).json()
        editors = post_note(client, f"/api/cuts/{cut.id}/notes", auth_headers, start_frame=2).json()
        assert guest_browser.delete(f"{base}/{editors['id']}").status_code == 403
        assert guest_browser.delete(f"{base}/{own['id']}").status_code == 204
        assert guest_browser.delete(f"{base}/999").status_code == 404

    def test_guest_cannot_touch_another_cuts_notes(self, client, auth_headers, db, board, guest_browser):
        other = make_ready_cut(db, board.id, title="Other")
        note = post_note(client, f"/api/cuts/{other.id}/notes", auth_headers, start_frame=1).json()
        assert guest_browser.delete(f"/api/review/{guest_browser.token}/notes/{note['id']}").status_code == 404

    def test_needs_to_join_first(self, client, guest_browser):
        stranger = TestClient(app)
        assert stranger.get(f"/api/review/{guest_browser.token}/notes").status_code == 401
        assert post_note(stranger, f"/api/review/{guest_browser.token}/notes", start_frame=1).status_code == 401

    def test_turned_off_link_stops_notes_but_keeps_them(self, client, auth_headers, db, cut, guest_browser):
        post_note(guest_browser, f"/api/review/{guest_browser.token}/notes", start_frame=1)
        link_id = client.get(f"/api/cuts/{cut.id}/review-links", headers=auth_headers).json()["links"][0]["id"]
        client.post(f"/api/review-links/{link_id}/revoke", headers=auth_headers)
        assert guest_browser.get(f"/api/review/{guest_browser.token}/notes").status_code == 410
        assert len(client.get(f"/api/cuts/{cut.id}/notes", headers=auth_headers).json()) == 1

    def test_note_keeps_its_author_when_the_reviewer_goes(self, client, auth_headers, db, cut, guest_browser):
        post_note(guest_browser, f"/api/review/{guest_browser.token}/notes", start_frame=1)
        db.query(GuestReviewer).delete()
        db.commit()
        note = client.get(f"/api/cuts/{cut.id}/notes", headers=auth_headers).json()[0]
        assert (note["author_name"], note["author_email"]) == ("Sam Client", "sam@example.com")
