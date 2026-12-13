"""
Sessions (#94): short login tokens renewed from an httpOnly refresh cookie,
token_version to end sessions on a password change or "Log out everywhere",
and no tokens from WebSocket URLs in the logs.
"""
import logging

import pytest
from fastapi import status

from app.models import Storyboard, User
from app.services.log_redaction import RedactTokens, redact
from tests.conftest import login_token


def login_with_cookie(client) -> str:
    token = login_token(client, "testuser", "testpassword123")
    response = client.post("/api/auth/session", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == status.HTTP_204_NO_CONTENT
    assert "fc_refresh" in client.cookies
    return token


def me(client, token):
    return client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})


class TestRefresh:

    def test_refresh_cookie_gives_a_working_token(self, client, test_user):
        login_with_cookie(client)
        response = client.post("/api/auth/refresh")
        assert response.status_code == status.HTTP_200_OK
        assert me(client, response.json()["access_token"]).status_code == status.HTTP_200_OK

    def test_cookie_is_http_only_and_strict(self, client, test_user):
        token = login_token(client, "testuser", "testpassword123")
        response = client.post("/api/auth/session", headers={"Authorization": f"Bearer {token}"})
        cookie = response.headers["set-cookie"].lower()
        assert "httponly" in cookie and "samesite=strict" in cookie and "path=/api/auth" in cookie

    def test_no_cookie_is_refused(self, client, test_user):
        assert client.post("/api/auth/refresh").status_code == status.HTTP_401_UNAUTHORIZED

    def test_refresh_token_is_not_a_bearer_token(self, client, test_user):
        login_with_cookie(client)
        refresh = client.cookies["fc_refresh"]
        assert me(client, refresh).status_code == status.HTTP_403_FORBIDDEN

    def test_logout_clears_the_cookie(self, client, test_user):
        login_with_cookie(client)
        client.post("/api/auth/logout")
        assert client.post("/api/auth/refresh").status_code == status.HTTP_401_UNAUTHORIZED

    def test_an_api_token_cannot_start_a_session(self, client, auth_headers):
        api_token = client.post("/api/auth/tokens", headers=auth_headers, json={"name": "agent"}).json()["token"]
        response = client.post("/api/auth/session", headers={"Authorization": f"Bearer {api_token}"})
        assert response.status_code == status.HTTP_403_FORBIDDEN


class TestEndingSessions:

    def test_logout_everywhere_ends_every_token_and_cookie(self, client, test_user):
        token = login_with_cookie(client)
        other_device = login_token(client, "testuser", "testpassword123")
        response = client.post("/api/auth/logout-everywhere", headers={"Authorization": f"Bearer {token}"})
        assert response.status_code == status.HTTP_204_NO_CONTENT
        assert me(client, token).status_code == status.HTTP_401_UNAUTHORIZED
        assert me(client, other_device).status_code == status.HTTP_401_UNAUTHORIZED
        assert client.post("/api/auth/refresh").status_code == status.HTTP_401_UNAUTHORIZED

    def test_password_change_ends_other_sessions_but_not_this_browser(self, client, test_user):
        token = login_with_cookie(client)
        other_device = login_token(client, "testuser", "testpassword123")
        response = client.put("/api/auth/me", headers={"Authorization": f"Bearer {token}"},
                              json={"password": "a-new-password-123"})
        assert response.status_code == status.HTTP_200_OK
        assert me(client, other_device).status_code == status.HTTP_401_UNAUTHORIZED
        renewed = client.post("/api/auth/refresh")
        assert renewed.status_code == status.HTTP_200_OK
        assert me(client, renewed.json()["access_token"]).status_code == status.HTTP_200_OK

    def test_tokens_from_before_token_version_still_work(self, client, db, test_user):
        from app.services.auth import create_access_token
        old_style = create_access_token({"sub": "testuser"})
        assert me(client, old_style).status_code == status.HTTP_200_OK

    @pytest.mark.usefixtures("socket_db")
    def test_a_socket_refuses_a_stale_token(self, client, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="Socket")
        db.add(sb)
        db.commit()
        token = login_token(client, "testuser", "testpassword123")
        db.get(User, test_user.id).token_version = 3
        db.commit()
        with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={token}") as ws:
            message = ws.receive()
            assert message["type"] == "websocket.close" and message["code"] == 4001


class TestLogRedaction:

    def test_token_values_are_hidden(self):
        line = '127.0.0.1:5000 - "WebSocket /ws/storyboard/3?token=eyJabc.def.ghi" [accepted]'
        assert redact(line) == '127.0.0.1:5000 - "WebSocket /ws/storyboard/3?token=[hidden]" [accepted]'

    def test_filter_rewrites_records_with_args(self):
        record = logging.LogRecord("uvicorn.error", logging.INFO, __file__, 1,
                                   '%s - "WebSocket %s" [accepted]', ("1.2.3.4", "/ws/x?a=1&token=secret"), None)
        RedactTokens().filter(record)
        assert "secret" not in record.getMessage() and "a=1" in record.getMessage()


@pytest.mark.usefixtures("socket_db")
class TestTokenOutOfTheUrl:
    """Browsers send the token as a WebSocket subprotocol, not in ?token= (#94)."""

    def test_storyboard_socket_takes_the_token_as_a_subprotocol(self, client, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="Protocol")
        db.add(sb)
        db.commit()
        token = login_token(client, "testuser", "testpassword123")
        with client.websocket_connect(f"/ws/storyboard/{sb.id}", subprotocols=["bearer", token]) as ws:
            assert ws.accepted_subprotocol == "bearer"
            ws.send_json({"type": "ping"})
            assert ws.receive_json() == {"type": "pong"}

    def test_no_token_at_all_is_refused(self, client, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="Protocol")
        db.add(sb)
        db.commit()
        with client.websocket_connect(f"/ws/teleprompter/{sb.id}") as ws:
            message = ws.receive()
            assert message["type"] == "websocket.close" and message["code"] == 4001

    def test_the_query_string_still_works_for_the_final_cut_extension(self, client, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="Protocol")
        db.add(sb)
        db.commit()
        token = login_token(client, "testuser", "testpassword123")
        with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={token}") as ws:
            ws.send_json({"type": "ping"})
            assert ws.receive_json() == {"type": "pong"}
