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
    "/profile",
    "/billing",
    "/verify-email?token=abc",
    "/storyboards/56/teleprompter",
    "/invite/abc123",
]


@pytest.mark.parametrize("url", PAGE_URLS)
def test_page_renders(url):
    response = client.get(url)
    assert response.status_code == 200
    assert "text/html" in response.headers["content-type"]


def test_invite_page_escapes_the_token():
    response = client.get('/invite/"><img src=x onerror=alert(1)>')
    assert response.status_code == 200
    assert "<img src=x" not in response.text
