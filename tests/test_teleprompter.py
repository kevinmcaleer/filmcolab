"""
Server-side tests for the teleprompter page.

Behaviour of the page script (dialogue extraction, remote control, etc.) is
covered by the JavaScript unit tests in tests/js/ (run with `npm test`).
"""
import re

import pytest
from fastapi.testclient import TestClient

from app.main import app
from config.settings import settings


client = TestClient(app)


@pytest.fixture
def page_html() -> str:
    response = client.get("/storyboards/123/teleprompter")
    assert response.status_code == 200
    return response.text


class TestTeleprompterRoute:
    """The route serves the page shell."""

    def test_teleprompter_route_exists(self):
        response = client.get("/storyboards/1/teleprompter")
        assert response.status_code == 200
        assert "text/html" in response.headers["content-type"]

    def test_storyboard_id_is_on_the_body(self, page_html):
        assert 'data-storyboard-id="123"' in page_html

    def test_exit_link_points_back_to_storyboard(self):
        html = client.get("/storyboards/789/teleprompter").text
        assert 'href="/storyboards/789"' in html
        assert "Exit" in html


class TestTeleprompterStaticAssets:
    """CSS and JS live in static files loaded with a cache-busting version."""

    def test_links_versioned_stylesheet(self, page_html):
        assert f'/static/css/teleprompter.css?v={settings.APP_VERSION}' in page_html

    def test_loads_app_js_before_teleprompter_js(self, page_html):
        app_js = page_html.index(f'/static/js/app.js?v={settings.APP_VERSION}')
        teleprompter_js = page_html.index(f'/static/js/teleprompter.js?v={settings.APP_VERSION}')
        assert app_js < teleprompter_js

    def test_loads_no_third_party_scripts(self, page_html):
        """The pairing QR code is drawn by the server, so no CDN is needed."""
        assert re.findall(r'<script[^>]*src="https?://', page_html) == []

    def test_has_no_inline_style_or_script(self, page_html):
        assert "<style" not in page_html
        inline_scripts = re.findall(r"<script(?![^>]*\bsrc=)[^>]*>", page_html)
        assert inline_scripts == []

    @pytest.mark.parametrize("path", ["/static/css/teleprompter.css", "/static/js/teleprompter.js"])
    def test_static_files_are_served(self, path):
        response = client.get(path)
        assert response.status_code == 200
        assert response.text.strip()


class TestTeleprompterMarkup:
    """Elements the page script expects to find."""

    @pytest.mark.parametrize("element_id", [
        "teleprompter-container",
        "teleprompter-content",
        "reading-guide",
        "controls-panel",
        "shot-selector",
        "btn-prev-shot",
        "btn-next-shot",
        "btn-play",
        "btn-restart",
        "speed-slider",
        "speed-value",
        "font-slider",
        "font-value",
        "btn-mirror",
        "btn-mirror-displays",
        "btn-display-mirror",
        "btn-exit",
        "btn-fullscreen",
        "connection-indicator",
        "connection-count",
        "btn-display",
        "display-overlay",
        "btn-show-controls",
        "btn-pair",
        "pair-modal",
        "pair-qr",
        "pair-link",
    ])
    def test_has_element(self, page_html, element_id):
        assert f'id="{element_id}"' in page_html

    def test_speed_slider_range(self, page_html):
        # Words a minute (issue #333)
        assert re.search(r'id="speed-slider" min="60" max="300" step="5"', page_html)

    def test_font_slider_range(self, page_html):
        assert re.search(r'id="font-slider" min="24" max="120"', page_html)

    def test_shot_selector_defaults_to_all_shots(self, page_html):
        assert '<option value="all">All shots</option>' in page_html

    def test_shows_keyboard_shortcuts(self, page_html):
        for hint in ["Play or pause", "Previous or next shot", "All shots", "Speed", "Font", "Mirror", "Fullscreen"]:
            assert hint in page_html
