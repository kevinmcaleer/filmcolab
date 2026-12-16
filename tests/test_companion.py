"""
The edit companion page (issue #208): it renders, and its live socket accepts
a personal API token, as the Final Cut extension signs in with one.
"""
import pytest
from starlette.websockets import WebSocketDisconnect

from tests.test_permissions import _assert_joined, _close_code


def api_token(client, auth_headers):
    return client.post("/api/auth/tokens", headers=auth_headers, json={"name": "Final Cut"}).json()["token"]


def test_page_names_the_project_and_loads_its_script(client):
    html = client.get("/storyboards/12/companion").text
    assert 'data-storyboard-id="12"' in html
    assert "/js/companion.js" in html and "/css/companion.css" in html
    for tab in ("Script", "Notes", "Timeline", "Comments"):
        assert f">{tab}</button>" in html


def test_panel_thumbnails_page_draws_with_the_storyboards_own_code(client):
    html = client.get("/storyboards/12/panel-thumbnails").text
    assert 'data-storyboard-id="12"' in html
    assert "/js/shot_thumbnails.js" in html and "/js/panel_thumbnails.js" in html
    assert "/css/theme.css" in html and "/css/tokens.css" in html


@pytest.mark.usefixtures("socket_db")
class TestSocketWithApiToken:
    def test_owner_api_token_joins(self, client, auth_headers):
        project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot"}).json()
        token = api_token(client, auth_headers)
        with client.websocket_connect(f"/ws/storyboard/{project['id']}?token={token}") as ws:
            _assert_joined(ws, "/ws/storyboard/")

    def test_other_users_token_is_refused(self, client, auth_headers, premium_auth_headers):
        project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot"}).json()
        token = api_token(client, premium_auth_headers)
        assert _close_code(client, f"/ws/storyboard/{project['id']}?token={token}") == 4003

    def test_revoked_or_unknown_token_is_refused(self, client, auth_headers):
        project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot"}).json()
        assert _close_code(client, f"/ws/storyboard/{project['id']}?token=fc_not-a-real-token") == 4001

    def test_inactive_user_is_refused(self, client, auth_headers, test_user, db):
        project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot"}).json()
        token = api_token(client, auth_headers)
        test_user.is_active = False
        db.commit()
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect(f"/ws/storyboard/{project['id']}?token={token}") as ws:
                ws.receive_json()
