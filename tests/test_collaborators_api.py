"""
Tests for the collaborator API behind the share dialog (Issue #134).
"""
import asyncio
import pytest
from fastapi import status
from starlette.websockets import WebSocketDisconnect

from app.models import Storyboard, StoryboardCollaborator, CollaborationRole
from app.services.websocket_manager import ConnectionManager, TeleprompterManager, close_user_sockets
from tests.conftest import login_token


@pytest.fixture
def board(db, test_user):
    """A storyboard owned by test_user (auth_headers)."""
    sb = Storyboard(user_id=test_user.id, title="Shared film")
    db.add(sb)
    db.commit()
    db.refresh(sb)
    return sb


@pytest.fixture
def shared(db, board, premium_user, pro_user):
    """board shared with premium_user as editor and pro_user as viewer."""
    db.add_all([
        StoryboardCollaborator(storyboard_id=board.id, user_id=premium_user.id, role=CollaborationRole.EDITOR),
        StoryboardCollaborator(storyboard_id=board.id, user_id=pro_user.id, role=CollaborationRole.VIEWER),
    ])
    db.commit()
    return board


def url(sb, user_id=None):
    base = f"/api/storyboards/{sb.id}/collaborators"
    return base if user_id is None else f"{base}/{user_id}"


class TestSharedFlag:
    """The project page offers the Comments tab once a project is shared (Issue #374)."""

    def test_a_project_of_one_is_not_shared(self, client, auth_headers, board):
        response = client.get(f"/api/storyboards/{board.id}", headers=auth_headers)
        assert response.json()["shared"] is False

    def test_a_project_with_a_collaborator_is_shared(self, client, auth_headers, pro_auth_headers, shared):
        assert client.get(f"/api/storyboards/{shared.id}", headers=auth_headers).json()["shared"] is True
        assert client.get(f"/api/storyboards/{shared.id}", headers=pro_auth_headers).json()["shared"] is True


class TestAdd:

    def test_add_by_username(self, client, auth_headers, board, premium_user):
        response = client.post(url(board), headers=auth_headers, json={"username": "premiumuser", "role": "editor"})
        assert response.status_code == status.HTTP_201_CREATED
        data = response.json()
        assert (data["user_id"], data["username"], data["role"]) == (premium_user.id, "premiumuser", "editor")
        assert data["accepted_at"] is not None
        assert "email" not in data

    def test_add_by_email_ignores_case(self, client, auth_headers, board, premium_user):
        response = client.post(url(board), headers=auth_headers, json={"email": premium_user.email.upper()})
        assert response.status_code == status.HTTP_201_CREATED
        assert response.json()["role"] == "viewer"

    @pytest.mark.parametrize("body", [
        {"role": "viewer"},
        {"username": "premiumuser", "email": "premium@example.com"},
        {"username": "", "email": ""},
    ])
    def test_needs_exactly_one_identifier(self, client, auth_headers, board, body):
        assert client.post(url(board), headers=auth_headers, json=body).status_code == 422

    def test_unknown_email_is_404(self, client, auth_headers, board):
        response = client.post(url(board), headers=auth_headers, json={"email": "nobody@example.com"})
        assert response.status_code == status.HTTP_404_NOT_FOUND
        assert response.json()["detail"] == "User not found"


class TestList:

    def test_owner_first_then_collaborators(self, client, auth_headers, shared, test_user, premium_user, pro_user):
        data = client.get(url(shared), headers=auth_headers).json()
        assert [(c["user_id"], c["role"]) for c in data] == [
            (test_user.id, "owner"), (premium_user.id, "editor"), (pro_user.id, "viewer"),
        ]
        assert data[0]["username"] == test_user.username
        assert all("email" not in c for c in data)

    def test_any_collaborator_can_read(self, client, pro_auth_headers, shared):
        assert client.get(url(shared), headers=pro_auth_headers).status_code == 200

    def test_strangers_cannot_read(self, client, pro_auth_headers, board):
        assert client.get(url(board), headers=pro_auth_headers).status_code == 403


class TestChangeRole:

    def test_owner_changes_a_role(self, client, auth_headers, shared, premium_user):
        response = client.patch(url(shared, premium_user.id), headers=auth_headers, json={"role": "viewer"})
        assert response.status_code == 200
        assert response.json()["role"] == "viewer"
        response = client.patch(url(shared, premium_user.id), headers=auth_headers, json={"role": "editor"})
        assert response.json()["role"] == "editor"

    def test_owner_role_is_refused(self, client, auth_headers, shared, premium_user):
        response = client.patch(url(shared, premium_user.id), headers=auth_headers, json={"role": "owner"})
        assert response.status_code == 422

    def test_collaborators_cannot_change_roles(self, client, premium_auth_headers, shared, pro_user):
        response = client.patch(url(shared, pro_user.id), headers=premium_auth_headers, json={"role": "editor"})
        assert response.status_code == 403

    def test_unknown_collaborator_is_404(self, client, auth_headers, shared):
        assert client.patch(url(shared, 99999), headers=auth_headers, json={"role": "viewer"}).status_code == 404


class TestRemove:

    def test_owner_removes_a_collaborator(self, client, auth_headers, pro_auth_headers, shared, pro_user):
        assert client.delete(url(shared, pro_user.id), headers=auth_headers).status_code == 204
        assert client.get(f"/api/storyboards/{shared.id}", headers=pro_auth_headers).status_code == 403

    def test_collaborator_can_leave(self, client, premium_auth_headers, shared, premium_user):
        assert client.delete(url(shared, premium_user.id), headers=premium_auth_headers).status_code == 204
        assert client.get(f"/api/storyboards/{shared.id}", headers=premium_auth_headers).status_code == 403

    def test_collaborator_cannot_remove_others(self, client, premium_auth_headers, shared, pro_user):
        assert client.delete(url(shared, pro_user.id), headers=premium_auth_headers).status_code == 403

    def test_owner_cannot_be_removed(self, client, auth_headers, shared, test_user):
        assert client.delete(url(shared, test_user.id), headers=auth_headers).status_code == 404


@pytest.mark.usefixtures("socket_db")
class TestRemovedUserLosesLiveUpdates:

    @pytest.mark.parametrize("path", ["/ws/storyboard/{id}", "/ws/teleprompter/{id}"])
    def test_sockets_close_with_4003(self, client, auth_headers, shared, pro_user, path):
        token = login_token(client, "prouser", "pro123")
        with client.websocket_connect(f"{path.format(id=shared.id)}?token={token}") as ws:
            if "teleprompter" in path:
                ws.receive_json()  # teleprompter_state
                ws.receive_json()  # connection_count
            assert client.delete(url(shared, pro_user.id), headers=auth_headers).status_code == 204
            with pytest.raises(WebSocketDisconnect) as closed:
                while True:
                    ws.receive_json()
            assert closed.value.code == 4003


class ClosingSocket:
    def __init__(self, fail=False):
        self.closed_with = None
        self.fail = fail

    async def close(self, code, reason):
        if self.fail:
            raise RuntimeError("already gone")
        self.closed_with = code


class TestCloseUserSockets:

    @pytest.mark.parametrize("make", [ConnectionManager, TeleprompterManager])
    def test_closes_only_that_users_sockets(self, make):
        room = make()
        mine, other, broken = ClosingSocket(), ClosingSocket(), ClosingSocket(fail=True)
        room.active_connections[1] = {mine, other, broken}
        room.socket_users.update({mine: 7, other: 8, broken: 7})

        assert asyncio.run(close_user_sockets(room, 1, 7)) == 2
        assert mine.closed_with == 4003 and other.closed_with is None
        assert room.active_connections[1] == {other}
        assert room.socket_users == {other: 8}

    def test_nothing_to_close(self):
        assert asyncio.run(close_user_sockets(ConnectionManager(), 1, 7)) == 0
