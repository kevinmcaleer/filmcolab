"""
The FilmColab mark is the tab icon and the logo in the top bar.
"""
import re

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import app
from app.api.web import STATIC_DIR

client = TestClient(app)
IMG = STATIC_DIR / "img"


@pytest.mark.parametrize("url", ["/", "/storyboards/56/teleprompter", "/storyboards/56/companion"])
def test_every_page_head_names_the_icons(url):
    html = client.get(url).text
    for href in ("/static/img/favicon.ico", "/static/img/logo.svg", "/static/img/favicon-32.png",
                 "/static/img/favicon-16.png", "/static/img/apple-touch-icon.png"):
        assert f'href="{href}"' in html


@pytest.mark.parametrize("href", re.findall(r'href="(/static/img/[^"]+)"',
                                            (STATIC_DIR.parent / "templates" / "partials" / "favicon.html").read_text()))
def test_each_named_icon_is_served(href):
    assert client.get(href).status_code == 200


def test_top_bar_shows_the_logo_with_a_name():
    html = client.get("/login").text
    assert '<a class="navbar-brand" href="/" aria-label="FilmColab">' in html
    assert 'class="app-bar-logo" src="/static/img/logo.svg?v=' in html


@pytest.mark.parametrize("url,media_type", [("/favicon.ico", "image/x-icon"), ("/apple-touch-icon.png", "image/png")])
def test_root_icon_paths(url, media_type):
    response = client.get(url)
    assert response.status_code == 200
    assert response.headers["content-type"] == media_type


@pytest.mark.parametrize("name,size", [("favicon-16.png", 16), ("favicon-32.png", 32), ("apple-touch-icon.png", 180)])
def test_png_sizes(name, size):
    assert Image.open(IMG / name).size == (size, size)


def test_apple_touch_icon_is_opaque():
    # iOS rounds the corners itself and fills transparency with black
    assert Image.open(IMG / "apple-touch-icon.png").mode == "RGB"


def test_ico_holds_three_sizes():
    assert Image.open(IMG / "favicon.ico").ico.sizes() == {(16, 16), (32, 32), (48, 48)}


def test_logo_svg_draws_the_f_as_a_path():
    svg = (IMG / "logo.svg").read_text()
    assert "<text" not in svg
    assert 'viewBox="0 0 64 64"' in svg
