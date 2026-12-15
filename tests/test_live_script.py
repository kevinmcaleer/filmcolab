"""
The live script is saved on the server, outside changes come into it, and a
device that reconnects catches up (issue #590).
"""
import asyncio
import time

import pytest

from app.models import Storyboard
from app.services.live_script import saving_live, stored_script_changed
from app.services.script_ot import ScriptRoom, apply, from_splice
from app.services.script_versions import save_script
from app.services.websocket_manager import ConnectionManager
from tests.conftest import TestingSessionLocal, login_token

TEXT = "### INTRO\n! SHOT\nHello there.\n"


class FakeSocket:
    def __init__(self):
        self.sent = []

    async def send_json(self, message):
        self.sent.append(message)

    async def send_text(self, text):
        import json
        self.sent.append(json.loads(text))

    def of_type(self, kind):
        return [m for m in self.sent if m["type"] == kind]


class TestRoomBookkeeping:

    def test_a_new_room_has_nothing_to_save(self):
        room = ScriptRoom(TEXT)
        assert room.unsaved is False
        room.receive(0, from_splice(len(TEXT), 0, 0, "x"))
        assert room.unsaved is True
        room.mark_saved(room.text, room.version)
        assert room.unsaved is False

    def test_an_outside_change_lands_past_typing_since_the_save(self):
        room = ScriptRoom(TEXT)
        # Typing at the top, not saved yet
        room.receive(0, from_splice(len(TEXT), 0, 0, "// Draft\n"))
        # Meanwhile a card was renamed on the storyboard, in the stored script
        stored = TEXT.replace("INTRO", "OPENING")
        applied = room.outside(stored)
        assert room.text == "// Draft\n" + stored
        assert applied == room.log[-1]
        assert room.unsaved
        # The same stored text again brings nothing twice; a second change lands too
        assert room.outside(stored) is None
        room.outside(stored.replace("Hello", "Hi"))
        assert room.text == "// Draft\n" + stored.replace("Hello", "Hi")

    def test_nothing_comes_in_when_the_stored_text_is_what_was_saved(self):
        room = ScriptRoom(TEXT)
        assert room.outside(TEXT) is None

    def test_an_outside_change_lands_after_much_typing(self):
        room = ScriptRoom("")
        for i in range(600):
            room.receive(i, from_splice(i, i, 0, "x"))
        room.outside("stored")
        assert "stored" in room.text and room.text.count("x") == 600

    def test_saving_part_way_through_typing_keeps_the_rest_unsaved(self):
        room = ScriptRoom(TEXT)
        room.receive(0, from_splice(len(TEXT), 0, 0, "a"))
        saved_text, saved_version = room.text, room.version
        room.receive(1, from_splice(len(TEXT) + 1, 0, 0, "b"))
        room.mark_saved(saved_text, saved_version)
        assert room.unsaved
        room.outside(saved_text + "!")
        assert room.text == "ba" + TEXT + "!"
        room.mark_saved(room.text, room.version)
        assert not room.unsaved

    def test_edits_since_a_version_say_who_made_them(self):
        room = ScriptRoom(TEXT)
        room.receive(0, from_splice(len(TEXT), 0, 0, "a"), ("mac", 1))
        room.receive(1, from_splice(len(TEXT) + 1, 0, 0, "b"), ("phone", 4))
        assert room.since(1) == [{"ops": ["b", len(TEXT) + 1], "client": "phone", "id": 4}]
        assert room.since(2) == []
        assert room.since(3) is None
        assert room.since("1") is None

    def test_an_edit_sent_again_is_not_applied_twice(self):
        from app.services.script_ot import AlreadyHave
        room = ScriptRoom(TEXT)
        room.receive(0, from_splice(len(TEXT), 0, 0, "a"), ("mac", 1))
        with pytest.raises(AlreadyHave):
            room.receive(0, from_splice(len(TEXT), 0, 0, "a"), ("mac", 1))
        # Edits with no client (the server's own) are never taken as repeats
        room.receive(1, from_splice(len(TEXT) + 1, 0, 0, "b"))
        room.receive(2, from_splice(len(TEXT) + 2, 0, 0, "c"))
        assert room.text == "cba" + TEXT

    def test_a_repeat_over_the_socket_reaches_nobody(self):
        async def run():
            manager = ConnectionManager()
            mac, phone = FakeSocket(), FakeSocket()
            await manager.join(mac, 1, 1, name="Test User", can_edit=True)
            await manager.join(phone, 1, 1, name="Test User", can_edit=True)
            manager.scripts.open(1, TEXT)
            manager.saver.schedule = lambda *args, **kwargs: None
            edit = {"base": 0, "ops": ["a", len(TEXT)], "id": 3, "client": "mac"}
            await manager.edit_script(mac, 1, edit)
            await manager.edit_script(mac, 1, edit)
            return manager.scripts.get(1), mac, phone
        room, mac, phone = asyncio.run(run())
        assert room.text == "a" + TEXT
        assert len(mac.of_type("edit_ack")) == 1
        [edit] = phone.of_type("edit")
        assert (edit["client"], edit["id"]) == ("mac", 3)

    def test_each_room_has_its_own_epoch(self):
        assert ScriptRoom(TEXT).epoch != ScriptRoom(TEXT).epoch


@pytest.fixture
def project(db, test_user):
    sb = Storyboard(user_id=test_user.id, title="Live", script_markdown=TEXT)
    db.add(sb)
    db.commit()
    return sb


def live_manager():
    manager = ConnectionManager()
    manager.session_factory = TestingSessionLocal
    return manager


def stored(storyboard_id):
    db = TestingSessionLocal()
    try:
        return db.query(Storyboard).filter(Storyboard.id == storyboard_id).first().script_markdown
    finally:
        db.close()


class TestSaving:

    def test_the_room_saves_its_text_and_says_so(self, project, test_user):
        async def run():
            manager = live_manager()
            mac = FakeSocket()
            await manager.join(mac, project.id, test_user.id, name="Test User")
            room = manager.scripts.open(project.id, TEXT)
            room.receive(0, from_splice(len(TEXT), len(TEXT), 0, "Bye.\n"))
            manager.saver.editors[project.id] = test_user.id
            assert await manager.saver.save(project.id, room) is True
            return manager, room, mac
        manager, room, mac = asyncio.run(run())
        assert stored(project.id) == TEXT + "Bye.\n"
        assert room.unsaved is False
        assert mac.of_type("script_saved") == [{"type": "script_saved", "version": 1}]

    def test_shot_lines_added_on_save_come_back_as_an_edit(self, project, test_user):
        async def run():
            manager = live_manager()
            mac = FakeSocket()
            await manager.join(mac, project.id, test_user.id, name="Test User")
            room = manager.scripts.open(project.id, TEXT)
            # Words under a new scene heading, with no shot line yet
            room.receive(0, from_splice(len(TEXT), len(TEXT), 0, "### OUTRO\nSee you.\n"))
            await manager.saver.save(project.id, room)
            return room, mac
        room, mac = asyncio.run(run())
        assert room.text.count("! SHOT") == 2 and room.text.endswith("See you.\n")
        assert room.text == stored(project.id)
        [edit] = mac.of_type("edit")
        assert edit["session_id"] is None and edit["version"] == room.version

    def test_an_emptied_script_is_not_stored_over_cards(self, project, test_user):
        async def run():
            manager = live_manager()
            room = manager.scripts.open(project.id, TEXT)
            room.receive(0, from_splice(len(TEXT), len(TEXT), 0, "Bye.\n"))
            manager.saver.editors[project.id] = test_user.id
            assert await manager.saver.save(project.id, room) is True
            room.receive(room.version, from_splice(len(room.text), 0, len(room.text), ""))
            return await manager.saver.save(project.id, room), room
        saved, room = asyncio.run(run())
        assert saved is False and room.unsaved is True
        assert stored(project.id) == TEXT + "Bye.\n"

    def test_nothing_to_save_is_not_saved(self, project):
        async def run():
            manager = live_manager()
            return await manager.saver.save(project.id, ScriptRoom(TEXT))
        assert asyncio.run(run()) is True

    def test_a_failed_save_tries_again(self, project, monkeypatch):
        async def run():
            manager = live_manager()
            room = manager.scripts.open(project.id, TEXT)
            room.receive(0, from_splice(len(TEXT), 0, 0, "x"))

            async def broken(*args):
                raise RuntimeError("database gone")
            monkeypatch.setattr(manager.saver, "_write", broken)
            saved = await manager.saver.save(project.id, room)
            retry = manager.saver.tasks.get(project.id)
            retry.cancel()
            return saved, retry, room
        saved, retry, room = asyncio.run(run())
        assert saved is False and retry is not None and room.unsaved

    def test_typing_puts_the_save_off(self, project, test_user):
        end = len(TEXT) - 1  # before the last newline

        async def run():
            manager = live_manager()
            room = manager.scripts.open(project.id, TEXT)
            room.receive(0, from_splice(len(TEXT), end, 0, " a"))
            manager.saver.schedule(project.id, room, test_user.id, delay=0.05)
            await asyncio.sleep(0.02)
            room.receive(1, from_splice(len(TEXT) + 2, end + 2, 0, " b"))
            manager.saver.schedule(project.id, room, test_user.id, delay=0.05)
            await asyncio.sleep(0.03)
            before = stored(project.id)
            await asyncio.sleep(0.2)
            return before
        before = asyncio.run(run())
        assert before == TEXT
        assert stored(project.id) == TEXT[:-1] + " a b\n"


class TestOutsideChanges:

    def test_a_stored_change_reaches_the_open_room(self, project, db, test_user, monkeypatch):
        from app.services import websocket_manager
        manager = live_manager()
        monkeypatch.setattr(websocket_manager, "manager", manager)

        async def run():
            mac = FakeSocket()
            await manager.join(mac, project.id, test_user.id, name="Test User")
            room = manager.scripts.open(project.id, TEXT)
            room.receive(0, from_splice(len(TEXT), 0, 0, "// Draft\n"))
            # A card renamed on the storyboard writes the stored script
            sb = db.query(Storyboard).filter(Storyboard.id == project.id).first()
            save_script(db, sb, TEXT.replace("Hello", "Hi"), test_user.id)
            await asyncio.sleep(0.01)
            for task in list(manager.saver.tasks.values()):
                task.cancel()
            return room, mac
        room, mac = asyncio.run(run())
        assert room.text == "// Draft\n" + TEXT.replace("Hello", "Hi")
        assert mac.of_type("edit")[-1]["session_id"] is None

    def test_the_rooms_own_save_is_not_an_outside_change(self, monkeypatch):
        from app.services import websocket_manager
        manager = live_manager()
        monkeypatch.setattr(websocket_manager, "manager", manager)
        brought = []
        monkeypatch.setattr(manager, "bring_in", lambda *a: brought.append(a))

        async def run():
            manager.scripts.open(1, TEXT)
            with saving_live():
                stored_script_changed(1, "other")
            stored_script_changed(2, "no room")
        asyncio.run(run())
        assert brought == []

    def test_without_a_running_loop_nothing_happens(self, monkeypatch):
        from app.services import websocket_manager
        manager = live_manager()
        manager.scripts.open(1, TEXT)
        monkeypatch.setattr(websocket_manager, "manager", manager)
        stored_script_changed(1, "other")
        assert manager.scripts.get(1).text == TEXT


@pytest.mark.usefixtures("socket_db")
class TestOverSocket:

    def test_a_device_coming_back_catches_up_and_the_last_to_leave_saves(self, client, project):
        token = login_token(client, "testuser", "testpassword123")
        url = f"/ws/storyboard/{project.id}?token={token}"
        with client.websocket_connect(url) as mac:
            mac.send_json({"type": "hello", "device": "Mac"})
            mac.receive_json()  # welcome
            mac.receive_json()  # presence
            mac.send_json({"type": "script_open"})
            state = mac.receive_json()
            with client.websocket_connect(url) as phone:
                mac.receive_json()  # user_joined
                phone.send_json({"type": "hello", "device": "iPhone"})
                phone.receive_json()  # welcome
                phone.receive_json()  # presence
                mac.receive_json()  # presence
                phone.send_json({"type": "edit", "base": 0, "id": 1, "client": "phone-page",
                                 "ops": from_splice(len(TEXT), 0, 0, "// Hi\n")})
                assert phone.receive_json()["type"] == "edit_ack"
                assert mac.receive_json()["type"] == "edit"

                # The Mac comes back from a dropped connection, at version 0 of the same room
                with client.websocket_connect(url) as mac_again:
                    mac_again.send_json({"type": "script_open", "base": 0, "epoch": state["epoch"]})
                    catchup = mac_again.receive_json()
                    assert catchup["type"] == "script_catchup"
                    assert catchup["edits"] == [{"ops": ["// Hi\n", len(TEXT)], "client": "phone-page", "id": 1}]
                    assert catchup["version"] == 1

                    # Another room's epoch gets the whole script
                    mac_again.send_json({"type": "script_open", "base": 0, "epoch": "old"})
                    assert mac_again.receive_json()["type"] == "script_state"

        # Everyone left: the typing was saved
        deadline = time.time() + 3
        while stored(project.id) != "// Hi\n" + TEXT and time.time() < deadline:
            time.sleep(0.05)
        assert stored(project.id) == "// Hi\n" + TEXT
        assert apply(TEXT, from_splice(len(TEXT), 0, 0, "// Hi\n")) == stored(project.id)
