"""
Tests for comments pinned to the script: anchors, replies, resolving and
moving pins.
"""
import pytest

from app.models import Comment, User, Account, AccountType
from app.services.auth import get_password_hash
from tests.conftest import login_token


@pytest.fixture
def storyboard_id(client, auth_headers):
    response = client.post("/api/storyboards", headers=auth_headers, json={"title": "Pins"})
    return response.json()["id"]


@pytest.fixture
def base(storyboard_id):
    return f"/api/storyboards/{storyboard_id}/comments"


@pytest.fixture
def other_headers(client, db):
    """A second user, who can't see the test user's storyboard."""
    user = User(
        email="other@example.com", username="other", full_name="Other",
        hashed_password=get_password_hash("otherpass123"), is_active=True, is_verified=True
    )
    db.add(user)
    db.commit()
    db.add(Account(user_id=user.id, account_type=AccountType.FREE))
    db.commit()
    return {"Authorization": f"Bearer {login_token(client, 'other', 'otherpass123')}"}


def start_thread(client, base, headers, **fields):
    body = {"content": "Tighten this", "anchor_from": 4, "anchor_to": 11, "quote": "KITCHEN", **fields}
    response = client.post(base, headers=headers, json=body)
    assert response.status_code == 201, response.text
    return response.json()


class TestPinnedThreads:
    def test_thread_keeps_its_pin(self, client, auth_headers, base):
        thread = start_thread(client, base, auth_headers)
        assert (thread["anchor_from"], thread["anchor_to"], thread["quote"]) == (4, 11, "KITCHEN")
        assert thread["parent_id"] is None
        assert thread["resolved"] is False
        assert thread["replies"] == []
        assert thread["username"] == "testuser"

    def test_unpinned_comment_is_on_the_whole_storyboard(self, client, auth_headers, base):
        response = client.post(base, headers=auth_headers, json={"content": "Love it"})
        assert response.status_code == 201
        assert (response.json()["anchor_from"], response.json()["anchor_to"], response.json()["quote"]) == (0, 0, "")

    def test_rejects_a_backwards_range(self, client, auth_headers, base):
        response = client.post(base, headers=auth_headers, json={"content": "x", "anchor_from": 9, "anchor_to": 3, "quote": "a"})
        assert response.status_code == 422

    def test_rejects_a_negative_offset(self, client, auth_headers, base):
        response = client.post(base, headers=auth_headers, json={"content": "x", "anchor_from": -1, "anchor_to": 3})
        assert response.status_code == 422

    def test_lists_threads_with_replies_nested(self, client, auth_headers, base):
        thread = start_thread(client, base, auth_headers)
        reply = client.post(base, headers=auth_headers, json={"content": "Done", "parent_id": thread["id"], "quote": "ignored"})
        assert reply.status_code == 201
        assert reply.json()["parent_id"] == thread["id"]
        assert reply.json()["quote"] == ""

        listed = client.get(base, headers=auth_headers).json()
        assert listed["total"] == 1
        assert [r["content"] for r in listed["comments"][0]["replies"]] == ["Done"]

    def test_cannot_reply_to_a_reply(self, client, auth_headers, base):
        thread = start_thread(client, base, auth_headers)
        reply = client.post(base, headers=auth_headers, json={"content": "a", "parent_id": thread["id"]}).json()
        response = client.post(base, headers=auth_headers, json={"content": "b", "parent_id": reply["id"]})
        assert response.status_code == 404

    def test_cannot_reply_to_a_missing_thread(self, client, auth_headers, base):
        response = client.post(base, headers=auth_headers, json={"content": "b", "parent_id": 999})
        assert response.status_code == 404

    def test_deleting_a_thread_deletes_its_replies(self, client, auth_headers, base, db):
        thread = start_thread(client, base, auth_headers)
        client.post(base, headers=auth_headers, json={"content": "a", "parent_id": thread["id"]})
        assert client.delete(f"{base}/{thread['id']}", headers=auth_headers).status_code == 204
        db.expire_all()
        assert db.query(Comment).count() == 0

    def test_deleting_a_reply_keeps_the_thread(self, client, auth_headers, base):
        thread = start_thread(client, base, auth_headers)
        reply = client.post(base, headers=auth_headers, json={"content": "a", "parent_id": thread["id"]}).json()
        assert client.delete(f"{base}/{reply['id']}", headers=auth_headers).status_code == 204
        listed = client.get(base, headers=auth_headers).json()
        assert listed["total"] == 1
        assert listed["comments"][0]["replies"] == []

    def test_edit_keeps_the_pin(self, client, auth_headers, base):
        thread = start_thread(client, base, auth_headers)
        response = client.put(f"{base}/{thread['id']}", headers=auth_headers, json={"content": "Cut it"})
        assert response.status_code == 200
        assert response.json()["content"] == "Cut it"
        assert response.json()["quote"] == "KITCHEN"

    def test_get_one_comment(self, client, auth_headers, base):
        thread = start_thread(client, base, auth_headers)
        response = client.get(f"{base}/{thread['id']}", headers=auth_headers)
        assert response.status_code == 200
        assert response.json()["id"] == thread["id"]
        assert client.get(f"{base}/999", headers=auth_headers).status_code == 404


class TestResolve:
    def test_resolve_and_reopen(self, client, auth_headers, base):
        thread = start_thread(client, base, auth_headers)
        resolved = client.post(f"{base}/{thread['id']}/resolve", headers=auth_headers).json()
        assert resolved["resolved"] is True
        assert resolved["resolved_by"] == "testuser"
        assert resolved["resolved_at"] is not None
        assert resolved["updated_at"] == thread["updated_at"], "resolving is not an edit"

        reopened = client.post(f"{base}/{thread['id']}/reopen", headers=auth_headers).json()
        assert reopened["resolved"] is False
        assert reopened["resolved_by"] is None

    def test_replies_cannot_be_resolved(self, client, auth_headers, base):
        thread = start_thread(client, base, auth_headers)
        reply = client.post(base, headers=auth_headers, json={"content": "a", "parent_id": thread["id"]}).json()
        assert client.post(f"{base}/{reply['id']}/resolve", headers=auth_headers).status_code == 404

    def test_other_users_cannot_resolve(self, client, auth_headers, other_headers, base):
        thread = start_thread(client, base, auth_headers)
        response = client.post(f"{base}/{thread['id']}/resolve", headers=other_headers)
        assert response.status_code in (403, 404)


class TestMoveAnchors:
    def test_saves_moved_pins(self, client, auth_headers, base):
        thread = start_thread(client, base, auth_headers)
        response = client.put(f"{base}/anchors", headers=auth_headers,
                              json={"anchors": [{"id": thread["id"], "anchor_from": 20, "anchor_to": 27}]})
        assert response.status_code == 200
        moved = response.json()["comments"][0]
        assert (moved["anchor_from"], moved["anchor_to"], moved["quote"]) == (20, 27, "KITCHEN")
        assert moved["updated_at"] == thread["updated_at"], "moving a pin is not an edit"

    def test_empty_range_marks_the_passage_deleted(self, client, auth_headers, base):
        thread = start_thread(client, base, auth_headers)
        response = client.put(f"{base}/anchors", headers=auth_headers,
                              json={"anchors": [{"id": thread["id"], "anchor_from": 6, "anchor_to": 6}]})
        moved = response.json()["comments"][0]
        assert (moved["anchor_from"], moved["anchor_to"]) == (6, 6)

    def test_rejects_unknown_threads(self, client, auth_headers, base):
        response = client.put(f"{base}/anchors", headers=auth_headers,
                              json={"anchors": [{"id": 999, "anchor_from": 0, "anchor_to": 1}]})
        assert response.status_code == 404

    def test_rejects_a_backwards_range(self, client, auth_headers, base):
        thread = start_thread(client, base, auth_headers)
        response = client.put(f"{base}/anchors", headers=auth_headers,
                              json={"anchors": [{"id": thread["id"], "anchor_from": 9, "anchor_to": 2}]})
        assert response.status_code == 422

    def test_other_users_cannot_move_pins(self, client, auth_headers, other_headers, base):
        thread = start_thread(client, base, auth_headers)
        response = client.put(f"{base}/anchors", headers=other_headers,
                              json={"anchors": [{"id": thread["id"], "anchor_from": 0, "anchor_to": 1}]})
        assert response.status_code in (403, 404)
