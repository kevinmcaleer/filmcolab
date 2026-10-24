"""
Tests for pairing a phone to the teleprompter with a one-time code instead of a login.
"""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy.exc import OperationalError
from starlette.websockets import WebSocketDisconnect

from app.api import teleprompter

from app.models import (
    Storyboard, Card, CardType, StoryboardCollaborator, CollaborationRole, TeleprompterPairing
)
from tests.conftest import login_token


@pytest.fixture
def board(db, test_user):
    sb = Storyboard(user_id=test_user.id, title="Pairing")
    db.add(sb)
    db.commit()
    db.refresh(sb)
    scene = Card(storyboard_id=sb.id, title="Scene", card_type=CardType.SCENE, position=1)
    db.add(scene)
    db.commit()
    return sb


@pytest.fixture
def other_board(db, test_user):
    sb = Storyboard(user_id=test_user.id, title="Other")
    db.add(sb)
    db.commit()
    db.refresh(sb)
    return sb


def issue_code(client, headers, storyboard_id):
    return client.post(f"/api/storyboards/{storyboard_id}/teleprompter/pairing", headers=headers)


def pair(client, code):
    return client.post("/api/teleprompter/pair", json={"code": code})


@pytest.fixture
def display_token(client, auth_headers, board):
    code = issue_code(client, auth_headers, board.id).json()["code"]
    return pair(client, code).json()["access_token"]


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


class TestIssuePairingCode:

    def test_owner_gets_a_code_and_display_url(self, client, auth_headers, board):
        response = issue_code(client, auth_headers, board.id)
        assert response.status_code == 200
        data = response.json()
        assert len(data["code"]) >= 43
        assert data["url"] == f"/storyboards/{board.id}/teleprompter?mode=display&mirror=1&pair={data['code']}"
        expires_at = datetime.fromisoformat(data["expires_at"])
        assert timedelta(minutes=9) < expires_at - datetime.now(timezone.utc) <= timedelta(minutes=10)

    @pytest.mark.parametrize("role", [CollaborationRole.EDITOR, CollaborationRole.VIEWER])
    def test_collaborators_can_pair_a_phone(self, client, db, auth_headers, premium_user, test_user, role):
        sb = Storyboard(user_id=premium_user.id, title="Shared")
        db.add(sb)
        db.commit()
        db.add(StoryboardCollaborator(storyboard_id=sb.id, user_id=test_user.id, role=role))
        db.commit()
        assert issue_code(client, auth_headers, sb.id).status_code == 200

    def test_strangers_cannot(self, client, premium_auth_headers, board):
        assert issue_code(client, premium_auth_headers, board.id).status_code == 403

    def test_requires_login(self, client, board):
        assert client.post(f"/api/storyboards/{board.id}/teleprompter/pairing").status_code in (401, 403)

    def test_a_new_code_invalidates_earlier_unused_codes(self, client, auth_headers, board):
        first = issue_code(client, auth_headers, board.id).json()["code"]
        second = issue_code(client, auth_headers, board.id).json()["code"]
        assert pair(client, first).status_code == 400
        assert pair(client, second).status_code == 200


class TestPairingQrCode:

    def test_response_has_an_absolute_url_and_its_qr_code(self, client, auth_headers, board, monkeypatch):
        monkeypatch.setattr(teleprompter.settings, "APP_BASE_URL", "https://markdownfilm.com/")
        data = issue_code(client, auth_headers, board.id).json()
        assert data["absolute_url"] == "https://markdownfilm.com" + data["url"]
        assert data["qr_svg"].startswith("<svg")
        assert "<path" in data["qr_svg"]

    def test_localhost_base_url_falls_back_to_the_address_the_laptop_used(self, client, auth_headers, board, monkeypatch):
        monkeypatch.setattr(teleprompter.settings, "APP_BASE_URL", "http://localhost:8000")
        data = issue_code(client, auth_headers, board.id).json()
        assert data["absolute_url"] == "http://testserver" + data["url"]

    def test_qr_code_encodes_the_text(self):
        assert teleprompter.qr_code_svg("a") != teleprompter.qr_code_svg("b")

    def test_database_error_is_reported_with_its_cause(self, client, auth_headers, board, monkeypatch):
        def missing_table(*args):
            raise OperationalError("INSERT", {}, Exception("no such table: teleprompter_pairings"))
        monkeypatch.setattr(teleprompter, "_replace_pairing_code", missing_table)
        response = issue_code(client, auth_headers, board.id)
        assert response.status_code == 503
        assert response.json()["detail"] == teleprompter.PAIRING_UNAVAILABLE
        assert "alembic upgrade head" in response.json()["detail"]


class TestExchangeCode:

    def test_code_gives_a_display_token(self, client, auth_headers, board):
        code = issue_code(client, auth_headers, board.id).json()["code"]
        response = pair(client, code)
        assert response.status_code == 200
        data = response.json()
        assert data["storyboard_id"] == board.id
        assert data["token_type"] == "bearer"
        assert data["expires_in"] == 12 * 3600

    def test_code_works_once(self, client, auth_headers, board):
        code = issue_code(client, auth_headers, board.id).json()["code"]
        assert pair(client, code).status_code == 200
        assert pair(client, code).status_code == 400

    def test_code_expires(self, client, db, auth_headers, board):
        code = issue_code(client, auth_headers, board.id).json()["code"]
        pairing = db.query(TeleprompterPairing).filter_by(code=code).one()
        pairing.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
        assert pair(client, code).status_code == 400

    def test_unknown_code_is_refused(self, client):
        assert pair(client, "not-a-real-code").status_code == 400

    def test_refused_when_the_pairing_user_lost_access(self, client, db, auth_headers, premium_user, test_user):
        sb = Storyboard(user_id=premium_user.id, title="Shared")
        db.add(sb)
        db.commit()
        collaborator = StoryboardCollaborator(storyboard_id=sb.id, user_id=test_user.id, role=CollaborationRole.VIEWER)
        db.add(collaborator)
        db.commit()
        code = issue_code(client, auth_headers, sb.id).json()["code"]
        db.delete(collaborator)
        db.commit()
        assert pair(client, code).status_code == 403

    def test_deleting_the_storyboard_deletes_its_codes(self, client, db, auth_headers, board):
        issue_code(client, auth_headers, board.id)
        assert client.delete(f"/api/storyboards/{board.id}", headers=auth_headers).status_code == 204
        assert db.query(TeleprompterPairing).count() == 0


class TestDisplayTokenScope:

    def test_reads_its_storyboard_script(self, client, board, display_token):
        response = client.get(f"/api/storyboards/{board.id}/cards/hierarchy", headers=bearer(display_token))
        assert response.status_code == 200
        assert [s["title"] for s in response.json()["scenes"]] == ["Scene"]

    def test_cannot_read_another_storyboard(self, client, other_board, display_token):
        response = client.get(f"/api/storyboards/{other_board.id}/cards/hierarchy", headers=bearer(display_token))
        assert response.status_code == 403

    @pytest.mark.parametrize("method, path, body", [
        ("get", "/api/storyboards", None),
        ("get", "/api/storyboards/{id}", None),
        ("get", "/api/auth/me", None),
        ("post", "/api/storyboards/{id}/cards", {"title": "New", "card_type": "scene"}),
        ("post", "/api/storyboards/{id}/teleprompter/pairing", None),
    ])
    def test_cannot_use_the_rest_of_the_api(self, client, board, display_token, method, path, body):
        kwargs = {"headers": bearer(display_token)}
        if body is not None:
            kwargs["json"] = body
        response = getattr(client, method)(path.format(id=board.id), **kwargs)
        assert response.status_code in (401, 403)

    def test_full_tokens_still_read_the_script(self, client, auth_headers, board):
        response = client.get(f"/api/storyboards/{board.id}/cards/hierarchy", headers=auth_headers)
        assert response.status_code == 200


@pytest.mark.usefixtures("socket_db")
class TestDisplayTokenSockets:

    def test_joins_its_teleprompter_room(self, client, board, display_token):
        with client.websocket_connect(f"/ws/teleprompter/{board.id}?token={display_token}") as ws:
            assert ws.receive_json()["type"] == "teleprompter_state"

    def _close_code(self, client, url):
        with pytest.raises(WebSocketDisconnect) as refused:
            with client.websocket_connect(url) as ws:
                ws.receive_json()
        return refused.value.code

    def test_cannot_join_another_storyboards_teleprompter(self, client, other_board, display_token):
        assert self._close_code(client, f"/ws/teleprompter/{other_board.id}?token={display_token}") == 4003

    def test_cannot_join_the_storyboard_editing_room(self, client, board, display_token):
        assert self._close_code(client, f"/ws/storyboard/{board.id}?token={display_token}") == 4003

    def test_full_tokens_still_join_both_rooms(self, client, board, test_user):
        token = login_token(client, "testuser", "testpassword123")
        with client.websocket_connect(f"/ws/storyboard/{board.id}?token={token}") as ws:
            ws.send_json({"type": "ping"})
            assert ws.receive_json()["type"] == "pong"
