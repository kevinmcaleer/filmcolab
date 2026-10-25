"""
Tests for teleprompter room state: devices that join late get the room's
current controls instead of their own defaults.
"""
import pytest

from app.models import Storyboard
from app.services.websocket_manager import TeleprompterManager, teleprompter_manager
from tests.conftest import login_token


class FakeSocket:
    """Records what the manager sends."""

    def __init__(self):
        self.sent = []

    async def send_json(self, message):
        self.sent.append(message)

    async def send_text(self, text):
        import json
        self.sent.append(json.loads(text))


@pytest.fixture
def room():
    return TeleprompterManager()


class TestTeleprompterRoomState:

    def test_records_the_latest_value_of_each_control(self, room):
        room.record_control(1, "speed", 60)
        room.record_control(1, "speed", 80)
        room.record_control(1, "fontSize", 72)
        room.record_control(1, "play", True)
        state = room.room_state[1]
        assert (state["speed"], state["fontSize"], state["play"]) == (80, 72, True)
        assert "updated_at" in state

    @pytest.mark.parametrize("control", ["mirror", "display_mirror"])
    def test_mirroring_is_per_device_and_not_room_state(self, room, control):
        room.record_control(1, control, True)
        assert control not in room.room_state[1]

    def test_rooms_are_separate(self, room):
        room.record_control(1, "speed", 60)
        room.record_control(2, "speed", 90)
        assert room.room_state[1]["speed"] == 60
        assert room.room_state[2]["speed"] == 90

    @pytest.mark.parametrize("control", ["shot", "restart"])
    def test_new_shot_or_restart_resets_position(self, room, control):
        room.record_control(1, "position", 1500)
        room.record_control(1, control, 2 if control == "shot" else True)
        assert room.room_state[1]["position"] == 0

    def test_restart_is_not_stored_as_a_control(self, room):
        room.record_control(1, "restart", True)
        assert "restart" not in room.room_state[1]

    @pytest.mark.asyncio
    async def test_snapshot_sent_to_a_device_on_connect(self, room):
        laptop, phone = FakeSocket(), FakeSocket()
        await room.connect(laptop, 1, user_id=1)
        await room.broadcast_control(1, "shot", "3", user_id=1, exclude=laptop)
        await room.broadcast_control(1, "fontSize", 72, user_id=1, exclude=laptop)
        await room.connect(phone, 1, user_id=2)
        snapshot = phone.sent[0]
        assert snapshot["type"] == "teleprompter_state"
        assert (snapshot["state"]["shot"], snapshot["state"]["fontSize"]) == ("3", 72)
        assert phone.sent[1] == {"type": "connection_count", "count": 2}

    @pytest.mark.asyncio
    async def test_first_device_gets_an_empty_state(self, room):
        laptop = FakeSocket()
        await room.connect(laptop, 1, user_id=1)
        assert laptop.sent[0] == {"type": "teleprompter_state", "state": {}}

    @pytest.mark.asyncio
    async def test_state_is_cleared_when_the_last_device_leaves(self, room):
        laptop, phone = FakeSocket(), FakeSocket()
        await room.connect(laptop, 1, user_id=1)
        await room.connect(phone, 1, user_id=1)
        await room.broadcast_control(1, "speed", 120, user_id=1, exclude=laptop)
        room.disconnect(laptop, 1, user_id=1)
        assert room.room_state[1]["speed"] == 120
        room.disconnect(phone, 1, user_id=1)
        assert 1 not in room.room_state
        assert 1 not in room.active_connections

        returning = FakeSocket()
        await room.connect(returning, 1, user_id=1)
        assert returning.sent[0]["state"] == {}


@pytest.mark.usefixtures("socket_db")
class TestTeleprompterSnapshotOverSocket:

    def test_late_joiner_receives_the_room_state(self, client, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="Snapshot")
        db.add(sb)
        db.commit()
        token = login_token(client, "testuser", "testpassword123")
        url = f"/ws/teleprompter/{sb.id}?token={token}"
        try:
            with client.websocket_connect(url) as laptop:
                assert laptop.receive_json() == {"type": "teleprompter_state", "state": {}}
                laptop.receive_json()  # connection_count
                for control, value in [("shot", "2"), ("fontSize", 72), ("play", True), ("position", 640)]:
                    laptop.send_json({"type": "control", "control": control, "value": value})
                laptop.send_json({"type": "ping"})
                assert laptop.receive_json()["type"] == "pong"  # controls above are processed

                with client.websocket_connect(url) as phone:
                    snapshot = phone.receive_json()
                    assert snapshot["type"] == "teleprompter_state"
                    state = snapshot["state"]
                    assert (state["shot"], state["fontSize"], state["play"], state["position"]) == ("2", 72, True, 640)
        finally:
            teleprompter_manager.room_state.pop(sb.id, None)


class TestTeleprompterCue:

    def test_records_an_integer_cue(self, room):
        assert room.record_cue(1, 12, 3) == {"card_id": 12, "line": 3}
        assert room.get_cue(1) == {"card_id": 12, "line": 3}

    @pytest.mark.parametrize("card_id, line", [("12", 3), (12, None), (True, 0), (12, 1.5)])
    def test_ignores_a_malformed_cue(self, room, card_id, line):
        assert room.record_cue(1, card_id, line) is None
        assert room.get_cue(1) is None

    @pytest.mark.asyncio
    async def test_cue_is_cleared_when_the_last_device_leaves(self, room):
        laptop = FakeSocket()
        await room.connect(laptop, 1, user_id=1)
        room.record_cue(1, 12, 3)
        room.disconnect(laptop, 1, user_id=1)
        assert room.get_cue(1) is None


@pytest.mark.usefixtures("socket_db")
class TestTeleprompterCueOverSocket:

    def test_cue_reaches_the_storyboard_editor(self, client, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="Cue")
        db.add(sb)
        db.commit()
        token = login_token(client, "testuser", "testpassword123")
        with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={token}") as editor:
            with client.websocket_connect(f"/ws/teleprompter/{sb.id}?token={token}") as prompter:
                prompter.receive_json()  # teleprompter_state
                prompter.receive_json()  # connection_count
                prompter.send_json({"type": "cue", "card_id": 5, "line": 2})
                assert editor.receive_json() == {
                    "type": "teleprompter_cue", "cue": {"card_id": 5, "line": 2}
                }

                # An editor opened later starts with the current cue
                with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={token}") as late:
                    assert late.receive_json() == {
                        "type": "teleprompter_cue", "cue": {"card_id": 5, "line": 2}
                    }
                    editor.receive_json()  # user_joined
                editor.receive_json()  # user_left, as the late editor closes

            # Closing the teleprompter clears the marker
            assert editor.receive_json() == {"type": "teleprompter_cue", "cue": None}


@pytest.mark.usefixtures("socket_db")
class TestTeleprompterSeekOverSocket:

    def test_editor_moves_the_teleprompter(self, client, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="Seek")
        db.add(sb)
        db.commit()
        token = login_token(client, "testuser", "testpassword123")
        with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={token}") as editor:
            with client.websocket_connect(f"/ws/teleprompter/{sb.id}?token={token}") as prompter:
                prompter.receive_json()  # teleprompter_state
                prompter.receive_json()  # connection_count
                editor.send_json({"type": "teleprompter_seek", "card_id": 5, "line": 2})
                assert prompter.receive_json() == {
                    "type": "teleprompter_seek", "cue": {"card_id": 5, "line": 2}
                }
                assert teleprompter_manager.get_cue(sb.id) == {"card_id": 5, "line": 2}

    def test_seek_without_a_teleprompter_is_ignored(self, client, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="No prompter")
        db.add(sb)
        db.commit()
        token = login_token(client, "testuser", "testpassword123")
        with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={token}") as editor:
            editor.send_json({"type": "teleprompter_seek", "card_id": 5, "line": 2})
            editor.send_json({"type": "ping"})
            assert editor.receive_json() == {"type": "pong"}
        assert teleprompter_manager.get_cue(sb.id) is None


@pytest.mark.usefixtures("socket_db")
class TestTeleprompterRelayOverSocket:

    def test_two_devices_in_a_room_relay_controls_both_ways(self, client, db, test_user):
        sb = Storyboard(user_id=test_user.id, title="Relay")
        db.add(sb)
        db.commit()
        token = login_token(client, "testuser", "testpassword123")
        url = f"/ws/teleprompter/{sb.id}?token={token}"
        try:
            with client.websocket_connect(url) as laptop:
                laptop.receive_json()  # teleprompter_state
                laptop.receive_json()  # connection_count
                with client.websocket_connect(url) as phone:
                    phone.receive_json()  # teleprompter_state
                    assert phone.receive_json() == {"type": "connection_count", "count": 2}
                    assert laptop.receive_json() == {"type": "connection_count", "count": 2}

                    laptop.send_json({"type": "control", "control": "play", "value": True})
                    relayed = phone.receive_json()
                    assert (relayed["type"], relayed["control"], relayed["value"]) == ("teleprompter_control", "play", True)

                    phone.send_json({"type": "control", "control": "speed", "value": 7})
                    relayed = laptop.receive_json()
                    assert (relayed["type"], relayed["control"], relayed["value"]) == ("teleprompter_control", "speed", 7)
        finally:
            teleprompter_manager.room_state.pop(sb.id, None)


class TestScriptChangedReachesTeleprompters:

    @pytest.mark.asyncio
    @pytest.mark.parametrize("message_type", ["card_created", "card_updated", "card_deleted", "scenes_reordered"])
    async def test_card_changes_tell_teleprompters_to_reload(self, message_type):
        from app.services.websocket_manager import ConnectionManager
        storyboards, prompters = ConnectionManager(), TeleprompterManager()
        storyboards.teleprompters = prompters
        phone = FakeSocket()
        await prompters.connect(phone, 1, user_id=1)
        phone.sent.clear()
        # No editor open: the change came from the API or MCP server
        await storyboards.broadcast(1, {"type": message_type})
        assert phone.sent == [{"type": "script_changed"}]

    @pytest.mark.asyncio
    async def test_other_messages_do_not(self):
        from app.services.websocket_manager import ConnectionManager
        storyboards, prompters = ConnectionManager(), TeleprompterManager()
        storyboards.teleprompters = prompters
        phone = FakeSocket()
        await prompters.connect(phone, 1, user_id=1)
        phone.sent.clear()
        await storyboards.broadcast(1, {"type": "user_joined"})
        await storyboards.broadcast(1, {"type": "teleprompter_cue", "cue": None})
        assert phone.sent == []

    def test_the_app_managers_are_wired_together(self):
        from app.services.websocket_manager import manager
        assert manager.teleprompters is teleprompter_manager
