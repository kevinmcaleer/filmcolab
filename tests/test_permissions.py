"""
Tests for collaborator role enforcement (VIEWER is read-only, EDITOR can write).
"""
import pytest
from fastapi import status

from app.models import (
    Storyboard, Card, CardType, StoryboardCollaborator, CollaborationRole
)
from app.models.character import Character
from app.models.production import Location, Prop


def _shared_storyboard(db, owner, collaborator, role):
    """Create a storyboard owned by `owner` with one scene and one shot, shared with `collaborator`."""
    sb = Storyboard(user_id=owner.id, title="Shared")
    db.add(sb)
    db.commit()
    db.refresh(sb)

    db.add(StoryboardCollaborator(storyboard_id=sb.id, user_id=collaborator.id, role=role))
    scene = Card(storyboard_id=sb.id, title="Scene", card_type=CardType.SCENE, position=1)
    db.add(scene)
    db.commit()
    db.refresh(scene)

    shot = Card(storyboard_id=sb.id, title="Shot", card_type=CardType.SHOT,
                parent_card_id=scene.id, position=1)
    character = Character(user_id=owner.id, storyboard_id=sb.id, name="Alice")
    db.add_all([shot, character])
    db.commit()
    db.refresh(shot)
    db.refresh(character)
    return sb, scene, shot, character


@pytest.fixture
def viewer_board(db, premium_user, test_user):
    """Storyboard owned by premium_user where test_user (auth_headers) is a VIEWER."""
    return _shared_storyboard(db, premium_user, test_user, CollaborationRole.VIEWER)


@pytest.fixture
def editor_board(db, premium_user, test_user):
    """Storyboard owned by premium_user where test_user (auth_headers) is an EDITOR."""
    return _shared_storyboard(db, premium_user, test_user, CollaborationRole.EDITOR)


def _write_requests(sb, scene, shot, character, location_id, prop_id):
    """Every storyboard write endpoint a viewer must be refused."""
    base = f"/api/storyboards/{sb.id}"
    return [
        ("post", f"{base}/cards", {"title": "New", "card_type": "scene"}),
        ("post", f"{base}/cards/insert", {"title": "New", "insert_after_card_id": scene.id}),
        ("put", f"{base}/cards/{shot.id}", {"title": "Changed"}),
        ("put", f"{base}/cards/{scene.id}/reorder", {"new_position": 1}),
        ("delete", f"{base}/cards/{shot.id}", None),
        ("post", f"{base}/cards/{shot.id}/images", {"image_url": "https://example.com/x.png"}),
        ("post", f"{base}/cards/{shot.id}/move", {"new_parent_card_id": scene.id, "new_position": 1}),
        ("put", f"{base}/scenes/reorder", {"scene_order": [scene.id]}),
        ("post", f"{base}/characters", {"name": "Bob"}),
        ("put", f"{base}/characters/{character.id}", {"name": "Alicia"}),
        ("delete", f"{base}/characters/{character.id}", None),
        ("post", f"{base}/cards/{shot.id}/cast", {"character_id": character.id}),
        ("delete", f"{base}/cards/{shot.id}/cast/{character.id}", None),
        ("post", f"{base}/cards/{shot.id}/locations", {"location_id": location_id}),
        ("delete", f"{base}/cards/{shot.id}/locations/{location_id}", None),
        ("post", f"{base}/cards/{shot.id}/props", {"prop_id": prop_id}),
        ("delete", f"{base}/cards/{shot.id}/props/{prop_id}", None),
    ]


class TestViewerIsReadOnly:
    """Viewers can read a shared storyboard but not change it."""

    def test_viewer_write_endpoints_forbidden(self, client, auth_headers, db, test_user, viewer_board):
        sb, scene, shot, character = viewer_board
        location = Location(user_id=test_user.id, name="Beach")
        prop = Prop(user_id=test_user.id, name="Umbrella")
        db.add_all([location, prop])
        db.commit()

        for method, url, body in _write_requests(sb, scene, shot, character, location.id, prop.id):
            kwargs = {"headers": auth_headers}
            if body is not None:
                kwargs["json"] = body
            response = getattr(client, method)(url, **kwargs)
            assert response.status_code == status.HTTP_403_FORBIDDEN, (method, url, response.text)

        # Nothing changed
        db.expire_all()
        assert db.query(Card).filter(Card.storyboard_id == sb.id).count() == 2
        assert db.get(Card, shot.id).title == "Shot"
        assert db.get(Character, character.id).name == "Alice"

    def test_viewer_can_read(self, client, auth_headers, viewer_board):
        sb, scene, shot, character = viewer_board
        base = f"/api/storyboards/{sb.id}"

        for url in [
            base,
            f"{base}/cards",
            f"{base}/cards/hierarchy",
            f"{base}/cards/{shot.id}",
            f"{base}/characters",
            f"{base}/cards/{shot.id}/cast",
        ]:
            response = client.get(url, headers=auth_headers)
            assert response.status_code == status.HTTP_200_OK, (url, response.text)


class TestEditorCanWrite:
    """Editors keep full write access."""

    def test_editor_can_create_update_delete_cards(self, client, auth_headers, editor_board):
        sb, scene, shot, character = editor_board
        base = f"/api/storyboards/{sb.id}/cards"

        response = client.post(base, headers=auth_headers, json={"title": "New", "card_type": "scene"})
        assert response.status_code == status.HTTP_201_CREATED

        response = client.put(f"{base}/{shot.id}", headers=auth_headers, json={"title": "Changed"})
        assert response.status_code == status.HTTP_200_OK
        assert response.json()["title"] == "Changed"

        response = client.delete(f"{base}/{shot.id}", headers=auth_headers)
        assert response.status_code == status.HTTP_204_NO_CONTENT

    def test_editor_can_manage_characters(self, client, auth_headers, editor_board):
        sb, scene, shot, character = editor_board
        base = f"/api/storyboards/{sb.id}/characters"

        response = client.put(f"{base}/{character.id}", headers=auth_headers, json={"name": "Alicia"})
        assert response.status_code == status.HTTP_200_OK

        response = client.post(f"/api/storyboards/{sb.id}/cards/{shot.id}/cast",
                               headers=auth_headers, json={"character_id": character.id})
        assert response.status_code == status.HTTP_201_CREATED


from tests.conftest import login_token as _token


SOCKET_PATHS = ["/ws/storyboard/{id}", "/ws/teleprompter/{id}"]


def _assert_joined(ws, path):
    """Prove the socket was admitted to the room."""
    if path.startswith("/ws/teleprompter"):
        assert ws.receive_json()["type"] == "teleprompter_state"
        assert ws.receive_json()["type"] == "connection_count"
    ws.send_json({"type": "ping"})
    assert ws.receive_json()["type"] == "pong"


def _close_code(client, url):
    """Connect and return the close code the server refuses with."""
    from starlette.websockets import WebSocketDisconnect
    with pytest.raises(WebSocketDisconnect) as refused:
        with client.websocket_connect(url) as ws:
            ws.receive_json()
    return refused.value.code


@pytest.mark.usefixtures("socket_db")
class TestWebSocketAccess:
    """Owners and collaborators of every role may join the live sockets; nobody else may."""

    @pytest.mark.parametrize("path", SOCKET_PATHS)
    @pytest.mark.parametrize("role", [CollaborationRole.EDITOR, CollaborationRole.VIEWER])
    def test_collaborator_can_connect(self, client, db, premium_user, test_user, path, role):
        sb, *_ = _shared_storyboard(db, premium_user, test_user, role)
        token = _token(client, "testuser", "testpassword123")
        with client.websocket_connect(f"{path.format(id=sb.id)}?token={token}") as ws:
            _assert_joined(ws, path)

    @pytest.mark.parametrize("path", SOCKET_PATHS)
    def test_owner_can_connect(self, client, viewer_board, path):
        sb, *_ = viewer_board
        token = _token(client, "premiumuser", "premium123")
        with client.websocket_connect(f"{path.format(id=sb.id)}?token={token}") as ws:
            _assert_joined(ws, path)

    @pytest.mark.parametrize("path", SOCKET_PATHS)
    def test_non_collaborator_is_refused(self, client, viewer_board, pro_user, path):
        sb, *_ = viewer_board
        token = _token(client, "prouser", "pro123")
        assert _close_code(client, f"{path.format(id=sb.id)}?token={token}") == 4003

    @pytest.mark.parametrize("path", SOCKET_PATHS)
    def test_unknown_storyboard_is_refused(self, client, test_user, path):
        token = _token(client, "testuser", "testpassword123")
        assert _close_code(client, f"{path.format(id=99999)}?token={token}") == 4004

    @pytest.mark.parametrize("path", SOCKET_PATHS)
    def test_bad_token_is_refused(self, client, viewer_board, path):
        sb, *_ = viewer_board
        assert _close_code(client, f"{path.format(id=sb.id)}?token=not-a-jwt") == 4001

    def test_teleprompter_controls_relay_between_owner_and_viewer(self, client, viewer_board):
        sb, *_ = viewer_board
        owner_token = _token(client, "premiumuser", "premium123")
        viewer_token = _token(client, "testuser", "testpassword123")
        url = f"/ws/teleprompter/{sb.id}?token="
        with client.websocket_connect(url + owner_token) as owner:
            assert owner.receive_json()["type"] == "teleprompter_state"
            assert owner.receive_json() == {"type": "connection_count", "count": 1}
            with client.websocket_connect(url + viewer_token) as phone:
                assert phone.receive_json()["type"] == "teleprompter_state"
                assert phone.receive_json() == {"type": "connection_count", "count": 2}
                assert owner.receive_json() == {"type": "connection_count", "count": 2}

                phone.send_json({"type": "control", "control": "play", "value": True})
                relayed = owner.receive_json()
                assert (relayed["type"], relayed["control"], relayed["value"]) == ("teleprompter_control", "play", True)

                owner.send_json({"type": "control", "control": "speed", "value": 80})
                relayed = phone.receive_json()
                assert (relayed["control"], relayed["value"]) == ("speed", 80)


class TestOwnershipIsNeverGranted:
    """Only storyboards.user_id makes someone the owner (Issue #133)."""

    @pytest.fixture
    def legacy_owner_board(self, db, premium_user, test_user):
        """A collaborator row with role OWNER, as the old API allowed."""
        return _shared_storyboard(db, premium_user, test_user, CollaborationRole.OWNER)[0]

    def test_owner_role_cannot_be_granted(self, client, auth_headers, db, test_user, premium_user):
        sb = Storyboard(user_id=test_user.id, title="Mine")
        db.add(sb)
        db.commit()
        response = client.post(f"/api/storyboards/{sb.id}/collaborators", headers=auth_headers,
                               json={"username": premium_user.username, "role": "owner"})
        assert response.status_code == 422

    def test_legacy_owner_row_is_only_an_editor(self, client, auth_headers, legacy_owner_board):
        sb = legacy_owner_board
        base = f"/api/storyboards/{sb.id}"
        assert client.get(base, headers=auth_headers).json()["role"] == "editor"
        assert client.put(base, headers=auth_headers, json={"title": "X"}).status_code == 403
        assert client.post(f"{base}/archive", headers=auth_headers).status_code == 403
        assert client.post(f"{base}/collaborators", headers=auth_headers,
                           json={"username": "prouser"}).status_code == 403
        assert client.delete(base, headers=auth_headers).status_code == 403
        response = client.post(f"{base}/cards", headers=auth_headers, json={"title": "New", "card_type": "scene"})
        assert response.status_code == status.HTTP_201_CREATED

    def test_legacy_owner_row_lists_as_editor(self, client, auth_headers, legacy_owner_board):
        storyboards = client.get("/api/storyboards", headers=auth_headers).json()["storyboards"]
        assert [s["role"] for s in storyboards if s["id"] == legacy_owner_board.id] == ["editor"]

    def test_owner_cannot_add_themselves(self, client, auth_headers, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="Mine")
        db.add(sb)
        db.commit()
        response = client.post(f"/api/storyboards/{sb.id}/collaborators", headers=auth_headers,
                               json={"username": test_user.username})
        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_database_refuses_a_duplicate_collaborator(self, db, viewer_board, test_user):
        from sqlalchemy.exc import IntegrityError
        sb = viewer_board[0]
        db.add(StoryboardCollaborator(storyboard_id=sb.id, user_id=test_user.id, role=CollaborationRole.EDITOR))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

    def test_duplicate_insert_race_returns_400(self, client, auth_headers, db, test_user, premium_user, monkeypatch):
        """If the existence check misses a concurrent insert, the constraint still turns it into a 400."""
        sb = Storyboard(user_id=test_user.id, title="Mine")
        db.add(sb)
        db.commit()
        db.add(StoryboardCollaborator(storyboard_id=sb.id, user_id=premium_user.id, role=CollaborationRole.VIEWER))
        db.commit()
        from app.api import collaborators
        monkeypatch.setattr(collaborators, "existing_collaborator", lambda *args: None)
        response = client.post(f"/api/storyboards/{sb.id}/collaborators", headers=auth_headers,
                               json={"username": premium_user.username})
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert "already a collaborator" in response.json()["detail"]


class TestNotes:
    """Editors may save notes; everything else on the storyboard stays owner-only (Issue #138)."""

    def test_editor_saves_notes(self, client, auth_headers, editor_board):
        sb = editor_board[0]
        response = client.put(f"/api/storyboards/{sb.id}", headers=auth_headers, json={"notes": "Bring a tripod"})
        assert response.status_code == status.HTTP_200_OK
        assert (response.json()["notes"], response.json()["role"]) == ("Bring a tripod", "editor")

    @pytest.mark.parametrize("body", [
        {"title": "X"},
        {"description": "X"},
        {"notes": "X", "title": "X"},
        {"folder_id": None},
    ])
    def test_editor_cannot_change_the_rest(self, client, auth_headers, editor_board, body):
        sb = editor_board[0]
        assert client.put(f"/api/storyboards/{sb.id}", headers=auth_headers, json=body).status_code == 403

    def test_viewer_cannot_save_notes(self, client, auth_headers, viewer_board):
        sb = viewer_board[0]
        assert client.put(f"/api/storyboards/{sb.id}", headers=auth_headers, json={"notes": "X"}).status_code == 403
