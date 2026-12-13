"""
FilmColab installs as an app: a web app manifest, icons, and a service worker
that keeps only the app shell.
"""
import json
import re

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.api.web import STATIC_DIR, templates
from app.main import app

client = TestClient(app)
SW_SOURCE = (STATIC_DIR / "js" / "sw.js").read_text()


def manifest():
    response = client.get("/manifest.webmanifest")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/manifest+json"
    return json.loads(response.text)


def test_manifest_opens_standalone_on_the_project_list():
    data = manifest()
    assert data["name"] == "FilmColab"
    assert data["display"] == "standalone"
    assert data["start_url"] == "/storyboards"
    assert data["scope"] == "/"


def test_manifest_has_the_icons_browsers_need():
    icons = manifest()["icons"]
    sizes = {(icon["sizes"], icon.get("purpose", "any")) for icon in icons}
    assert ("192x192", "any") in sizes
    assert ("512x512", "any") in sizes
    assert ("512x512", "maskable") in sizes


@pytest.mark.parametrize("icon", json.loads((STATIC_DIR / "manifest.webmanifest").read_text())["icons"])
def test_each_manifest_icon_is_served_at_its_size(icon):
    response = client.get(icon["src"])
    assert response.status_code == 200
    if icon["type"] == "image/png":
        width, height = (int(n) for n in icon["sizes"].split("x"))
        assert Image.open(STATIC_DIR / icon["src"].removeprefix("/static/")).size == (width, height)


def test_maskable_icon_fills_the_square():
    # Android crops a maskable icon to any shape, so it must have no transparent corners
    icon = Image.open(STATIC_DIR / "img" / "icon-maskable-512.png")
    assert icon.mode == "RGB"


@pytest.mark.parametrize("url", ["/", "/storyboards", "/storyboards/56/teleprompter", "/storyboards/56/companion"])
def test_every_page_links_the_manifest_and_worker(url):
    html = client.get(url).text
    assert '<link rel="manifest" href="/manifest.webmanifest">' in html
    assert re.search(r'<script src="/static/js/pwa\.js\?v=[^"]+" defer></script>', html)
    assert '<meta name="apple-mobile-web-app-title" content="FilmColab">' in html


def test_service_worker_is_served_from_the_root_uncached():
    response = client.get("/sw.js")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/javascript")
    assert response.headers["cache-control"] == "no-cache"


def test_service_worker_leaves_the_api_and_saves_to_the_network():
    # Only GETs are handled, and only versioned static files are cached
    assert "if (request.method !== 'GET') return;" in SW_SOURCE
    assert "/api" not in SW_SOURCE.replace("/api requests", "")
    assert "url.searchParams.has('v')" in SW_SOURCE


def test_offline_page_and_its_files_are_served():
    response = client.get("/offline")
    assert response.status_code == 200
    assert "You're offline" in response.text
    version = templates.env.globals["app_version"]
    for path in re.findall(r"`(/static/[^`]+)`", SW_SOURCE) + re.findall(r"'(/static/[^']+)'", SW_SOURCE):
        assert client.get(path.replace("${VERSION}", version)).status_code == 200


def test_account_menu_offers_install_when_the_browser_allows():
    html = client.get("/storyboards").text
    assert '<li id="install-app-item" hidden>' in html
    assert 'id="install-app-button"' in html
