"""
Tests for teleprompter functionality.
"""
import pytest
from fastapi.testclient import TestClient
from unittest.mock import patch, MagicMock

from app.main import app


client = TestClient(app)


class TestTeleprompterRoute:
    """Tests for teleprompter web route."""

    def test_teleprompter_route_exists(self):
        """Teleprompter route returns HTML response."""
        response = client.get("/storyboards/1/teleprompter")
        assert response.status_code == 200
        assert "text/html" in response.headers["content-type"]

    def test_teleprompter_contains_required_elements(self):
        """Teleprompter page contains required UI elements."""
        response = client.get("/storyboards/123/teleprompter")
        html = response.text

        # Check for essential elements
        assert "teleprompter-content" in html
        assert "btn-play" in html
        assert "speed-slider" in html
        assert "font-slider" in html
        assert "btn-mirror" in html
        assert "btn-fullscreen" in html

    def test_teleprompter_has_correct_storyboard_id(self):
        """Teleprompter page includes the correct storyboard ID."""
        response = client.get("/storyboards/456/teleprompter")
        html = response.text

        # Check storyboard ID is passed to JavaScript
        assert "const storyboardId = 456" in html

    def test_teleprompter_includes_app_js(self):
        """Teleprompter page includes app.js for authentication."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "/static/js/app.js" in html

    def test_teleprompter_has_keyboard_shortcuts(self):
        """Teleprompter page shows keyboard shortcuts hint."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "Space" in html
        assert "Play/Pause" in html
        assert "Mirror" in html
        assert "Fullscreen" in html

    def test_teleprompter_has_times_font(self):
        """Teleprompter uses Times New Roman font."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "Times New Roman" in html

    def test_teleprompter_has_black_background(self):
        """Teleprompter has black background styling."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "background-color: #000" in html

    def test_teleprompter_has_white_text(self):
        """Teleprompter has white text styling."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "color: #fff" in html

    def test_teleprompter_has_exit_link(self):
        """Teleprompter has exit link back to storyboard."""
        response = client.get("/storyboards/789/teleprompter")
        html = response.text

        assert 'href="/storyboards/789"' in html
        assert "Exit" in html

    def test_teleprompter_has_reading_guide(self):
        """Teleprompter has reading guide line element."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "reading-guide" in html

    def test_teleprompter_has_mirror_mode(self):
        """Teleprompter supports mirror mode for teleprompter mirrors."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "toggleMirror" in html
        assert "mirrored" in html
        assert "scaleX(-1)" in html

    def test_teleprompter_has_speed_control(self):
        """Teleprompter has scroll speed control."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert 'id="speed-slider"' in html
        assert 'min="10"' in html
        assert 'max="200"' in html
        assert "updateSpeed" in html

    def test_teleprompter_has_font_size_control(self):
        """Teleprompter has font size control."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert 'id="font-slider"' in html
        assert 'min="24"' in html
        assert 'max="120"' in html
        assert "updateFontSize" in html

    def test_teleprompter_has_dialogue_extraction(self):
        """Teleprompter has dialogue extraction function."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "extractDialogueHTML" in html
        assert "character-name" in html
        assert "dialogue-text" in html
        assert "parenthetical" in html

    def test_teleprompter_loads_from_hierarchy_api(self):
        """Teleprompter loads dialogue from hierarchy API endpoint."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "/cards/hierarchy" in html

    def test_teleprompter_has_auto_scroll(self):
        """Teleprompter has auto-scroll functionality."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "startScrolling" in html
        assert "stopScrolling" in html
        assert "scrollStep" in html
        assert "requestAnimationFrame" in html

    def test_teleprompter_has_fullscreen_support(self):
        """Teleprompter supports fullscreen mode."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "toggleFullscreen" in html
        assert "requestFullscreen" in html
        assert "exitFullscreen" in html


class TestTeleprompterDialogueExtraction:
    """Tests for dialogue extraction logic (JavaScript logic tested via response content)."""

    def test_character_cue_pattern(self):
        """Teleprompter recognizes @CHARACTER pattern."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        # Check the extraction logic handles @ character cues
        assert "startsWith('@')" in html
        assert "substring(1)" in html  # Removes @ prefix

    def test_parenthetical_pattern(self):
        """Teleprompter recognizes (parenthetical) pattern."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        # Check parenthetical handling
        assert "startsWith('(')" in html
        assert "endsWith(')')" in html

    def test_scene_heading_pattern(self):
        """Teleprompter recognizes ### scene heading pattern."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        # Check scene heading display
        assert "scene-heading" in html

    def test_skips_comments(self):
        """Teleprompter skips // comments."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "startsWith('//')" in html

    def test_skips_shot_markers(self):
        """Teleprompter skips ! shot markers."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "startsWith('!')" in html


class TestTeleprompterShotSelection:
    """Tests for shot selection functionality."""

    def test_shot_selector_dropdown_exists(self):
        """Teleprompter has shot selector dropdown."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert 'id="shot-selector"' in html
        assert "shot-selector" in html
        assert "All Shots" in html

    def test_prev_next_buttons_exist(self):
        """Teleprompter has prev/next shot buttons."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert 'id="btn-prev-shot"' in html
        assert 'id="btn-next-shot"' in html
        assert "prevShot()" in html
        assert "nextShot()" in html

    def test_shot_navigation_functions(self):
        """Teleprompter has shot navigation functions."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "function selectShot" in html
        assert "function prevShot" in html
        assert "function nextShot" in html
        assert "populateShotSelector" in html

    def test_selected_shot_index_state(self):
        """Teleprompter tracks selected shot index."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "selectedShotIndex" in html
        assert "allShots" in html

    def test_render_content_function(self):
        """Teleprompter has content rendering for selected shot."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "function renderContent" in html
        assert "selectedShotIndex < 0" in html  # Check for "all shots" case


class TestTeleprompterUserPreferences:
    """Tests for user preferences persistence."""

    def test_preferences_storage_key(self):
        """Teleprompter has preferences storage key."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "PREFS_KEY" in html
        assert "teleprompter_prefs_" in html

    def test_save_preferences_function(self):
        """Teleprompter has save preferences function."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "function saveUserPreferences" in html
        assert "localStorage.setItem" in html

    def test_load_preferences_function(self):
        """Teleprompter has load preferences function."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "function loadUserPreferences" in html
        assert "localStorage.getItem" in html

    def test_preferences_include_speed(self):
        """Teleprompter saves scroll speed preference."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "scrollSpeed:" in html or "prefs.scrollSpeed" in html

    def test_preferences_include_font_size(self):
        """Teleprompter saves font size preference."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "fontSize:" in html or "prefs.fontSize" in html

    def test_preferences_include_selected_shot(self):
        """Teleprompter saves selected shot preference."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "selectedShotIndex:" in html or "prefs.selectedShotIndex" in html


class TestTeleprompterKeyboardShortcuts:
    """Tests for keyboard shortcuts."""

    def test_left_right_arrow_shortcuts(self):
        """Teleprompter has left/right arrow shortcuts for shot navigation."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "ArrowLeft" in html
        assert "ArrowRight" in html

    def test_all_shots_shortcut(self):
        """Teleprompter has 'A' key shortcut for all shots."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "case 'a':" in html or "case 'A':" in html

    def test_shortcuts_hint_updated(self):
        """Teleprompter shortcuts hint includes new shortcuts."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "Prev/Next Shot" in html
        assert "All Shots" in html


class TestTeleprompterRemoteControl:
    """Tests for remote control functionality."""

    def test_websocket_connection_code(self):
        """Teleprompter has WebSocket connection code."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "connectWebSocket" in html
        assert "new WebSocket" in html
        assert "/ws/teleprompter/" in html

    def test_broadcast_control_function(self):
        """Teleprompter has broadcast control function."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "function broadcastControl" in html
        assert "ws.send" in html

    def test_handle_websocket_message(self):
        """Teleprompter handles incoming WebSocket messages."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "handleWebSocketMessage" in html
        assert "teleprompter_control" in html
        assert "connection_count" in html

    def test_apply_remote_control(self):
        """Teleprompter applies remote control changes."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "applyRemoteControl" in html
        assert "case 'speed':" in html
        assert "case 'fontSize':" in html
        assert "case 'shot':" in html
        assert "case 'play':" in html

    def test_connection_indicator_exists(self):
        """Teleprompter has connection indicator element."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert 'id="connection-indicator"' in html
        assert 'id="connection-count"' in html
        assert "connection-dot" in html

    def test_connection_indicator_styling(self):
        """Teleprompter has connection indicator CSS."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert ".connection-indicator" in html
        assert ".connection-indicator.connected" in html

    def test_update_connection_indicator_function(self):
        """Teleprompter has function to update connection indicator."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "updateConnectionIndicator" in html

    def test_reconnect_on_disconnect(self):
        """Teleprompter attempts to reconnect on WebSocket disconnect."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "wsReconnectTimeout" in html
        assert "setTimeout(connectWebSocket" in html

    def test_cleanup_on_unload(self):
        """Teleprompter cleans up WebSocket on page unload."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "beforeunload" in html
        assert "ws.close()" in html

    def test_prevents_broadcast_loops(self):
        """Teleprompter prevents broadcast loops with isRemoteUpdate flag."""
        response = client.get("/storyboards/1/teleprompter")
        html = response.text

        assert "isRemoteUpdate" in html
        assert "if (isRemoteUpdate" in html
