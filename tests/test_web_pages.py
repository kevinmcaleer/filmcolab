"""
Every HTML page route renders its template.
"""
import pytest
from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)

PAGE_URLS = [
    "/",
    "/login",
    "/register",
    "/storyboards",
    "/storyboards/new",
    "/storyboards/56",
    "/welcome",
    "/profile",
    "/billing",
    "/verify-email?token=abc",
    "/storyboards/56/teleprompter",
    "/storyboards/56/companion",
    "/invite/abc123",
    "/workflow",
    "/storyboards/56/shoot",
    "/storyboards/56/workflow",
    "/storyboards/56/edit",
]


@pytest.mark.parametrize("url", PAGE_URLS)
def test_page_renders(url):
    response = client.get(url)
    assert response.status_code == 200
    assert "text/html" in response.headers["content-type"]


def test_old_cuts_address_opens_the_edit_stage():
    """Cuts moved onto the Edit stage page (issue #432); old links still work"""
    response = client.get("/storyboards/56/cuts", follow_redirects=False)
    assert response.status_code == 301
    assert response.headers["location"] == "/storyboards/56/edit"


def test_edit_page_is_the_edit_stage():
    response = client.get("/storyboards/56/edit")
    assert 'data-page="edit"' in response.text
    assert 'id="edit-export-button"' in response.text
    assert 'id="cut-upload-button"' in response.text


def test_invite_page_escapes_the_token():
    response = client.get('/invite/"><img src=x onerror=alert(1)>')
    assert response.status_code == 200
    assert "<img src=x" not in response.text


def test_gallery_is_hidden_outside_development(client):
    """The component gallery is a development page"""
    assert client.get("/gallery").status_code == 404


def test_gallery_shows_every_component_in_development(client, monkeypatch):
    from config.settings import settings
    monkeypatch.setattr(settings, "DEBUG", True)
    response = client.get("/gallery")
    assert response.status_code == 200
    for section in ("buttons", "fields", "messages", "storyboard", "filmstrip", "thumbnails", "panel", "tiles", "type"):
        assert f'id="gallery-{section}"' in response.text
