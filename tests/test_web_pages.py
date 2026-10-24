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
]


@pytest.mark.parametrize("url", PAGE_URLS)
def test_page_renders(url):
    response = client.get(url)
    assert response.status_code == 200
    assert "text/html" in response.headers["content-type"]
