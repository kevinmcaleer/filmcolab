"""Teleprompter for one presenter (issue #333): the reader's speed and the room's reading settings."""
from app.services.websocket_manager import TeleprompterManager


def test_the_script_comes_with_the_reader_s_words_a_minute(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Arm"}).json()["id"]
    url = f"/api/storyboards/{project}/cards/hierarchy"
    assert client.get(url, headers=auth_headers).json()["words_per_minute"] == 150
    client.put("/api/auth/me", headers=auth_headers, json={"words_per_minute": 175})
    assert client.get(url, headers=auth_headers).json()["words_per_minute"] == 175


def test_names_and_directions_are_kept_for_devices_that_join():
    room = TeleprompterManager()
    room.record_control(1, "names", False)
    room.record_control(1, "directions", True)
    assert room.room_state[1]["names"] is False
    assert room.room_state[1]["directions"] is True
