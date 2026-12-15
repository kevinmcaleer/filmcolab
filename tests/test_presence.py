"""
Who is in a project (issue #585): one presence entry per open device, with a
colour of its own, sent to everyone in the storyboard room.
"""
import asyncio

import pytest

from app.models import CollaborationRole, Storyboard, StoryboardCollaborator
from app.services.presence import PERSON_COLOURS, PresenceRooms, display_name, initials
from app.services.websocket_manager import ConnectionManager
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

    def of_type(self, kind):
        return [m for m in self.sent if m["type"] == kind]


class TestNames:

    @pytest.mark.parametrize("name, expected", [
        ("Kevin McAleer", "KM"),
        ("Sam de la Cruz", "SC"),
        ("kev", "KE"),
        ("k", "K"),
        ("", "?"),
        ("  __ ", "?"),
        ("Zoë Ångström", "ZÅ"),
    ])
    def test_initials(self, name, expected):
        assert initials(name) == expected

    def test_display_name_prefers_the_full_name(self):
        assert display_name("Kevin McAleer", "kev") == "Kevin McAleer"
        assert display_name("  ", "kev") == "kev"
        assert display_name(None, "kev") == "kev"


class TestPresenceRooms:

    def test_each_device_gets_a_colour_nobody_else_has(self):
        rooms = PresenceRooms()
        colours = [rooms.add(1, object(), 7, "Kev", True).colour for _ in range(PERSON_COLOURS)]
        assert sorted(colours) == list(range(PERSON_COLOURS))

    def test_a_colour_is_free_again_once_its_device_leaves(self):
        rooms = PresenceRooms()
        first, second = object(), object()
        rooms.add(1, first, 7, "Kev", True)
        rooms.add(1, second, 8, "Sam", True)
        rooms.remove(1, first)
        assert rooms.add(1, object(), 9, "Ana", True).colour == 0

    def test_a_ninth_device_shares_a_colour(self):
        rooms = PresenceRooms()
        for _ in range(PERSON_COLOURS):
            rooms.add(1, object(), 7, "Kev", True)
        assert rooms.add(1, object(), 7, "Kev", True).colour in range(PERSON_COLOURS)

    def test_rooms_are_separate(self):
        rooms = PresenceRooms()
        rooms.add(1, object(), 7, "Kev", True)
        assert rooms.add(2, object(), 7, "Kev", True).colour == 0

    def test_only_devices_that_said_hello_are_listed(self):
        rooms = PresenceRooms()
        mac, phone = object(), object()
        rooms.add(1, mac, 7, "Kev", True)
        rooms.add(1, phone, 7, "Kev", True)
        assert rooms.people(1) == []
        rooms.hello(1, phone, {"device": "iPhone", "view": "script", "mode": "editing"})
        [person] = rooms.people(1)
        assert person["device"] == "iPhone" and person["mode"] == "editing"
        assert person["initials"] == "KE" and person["user_id"] == 7

    def test_the_same_person_on_two_devices_is_two_entries_in_joining_order(self):
        rooms = PresenceRooms()
        mac, phone = object(), object()
        rooms.add(1, mac, 7, "Kev", True)
        rooms.add(1, phone, 7, "Kev", True)
        rooms.hello(1, phone, {"device": "iPhone"})
        rooms.hello(1, mac, {"device": "Mac"})
        assert [p["device"] for p in rooms.people(1)] == ["Mac", "iPhone"]
        assert len({p["session_id"] for p in rooms.people(1)}) == 2

    def test_someone_who_can_only_view_is_never_editing(self):
        rooms = PresenceRooms()
        socket = object()
        rooms.add(1, socket, 7, "Ana", can_edit=False)
        rooms.hello(1, socket, {"mode": "editing"})
        assert rooms.people(1)[0]["mode"] == "viewing"
        assert rooms.people(1)[0]["can_edit"] is False

    @pytest.mark.parametrize("message", [
        {"device": "<b>Mac</b>"},
        {"device": "x" * 25},
        {"device": 3},
        {"view": "Script!"},
        {"mode": "owning"},
    ])
    def test_ignores_fields_that_are_not_well_formed(self, message):
        rooms = PresenceRooms()
        socket = object()
        rooms.add(1, socket, 7, "Kev", True)
        rooms.hello(1, socket, {"device": "Mac", "view": "script", "mode": "editing"})
        rooms.hello(1, socket, message)
        person = rooms.people(1)[0]
        assert (person["device"], person["view"], person["mode"]) == ("Mac", "script", "editing")

    def test_hello_says_whether_anything_changed(self):
        rooms = PresenceRooms()
        socket = object()
        rooms.add(1, socket, 7, "Kev", True)
        assert rooms.hello(1, socket, {}) is True  # first hello: now listed
        assert rooms.hello(1, socket, {"view": "script"}) is True
        assert rooms.hello(1, socket, {"view": "script"}) is False

    def test_unknown_sockets_are_ignored(self):
        rooms = PresenceRooms()
        assert rooms.hello(1, object(), {"device": "Mac"}) is False
        assert rooms.remove(1, object()) is None

    def test_an_empty_room_is_forgotten(self):
        rooms = PresenceRooms()
        socket = object()
        rooms.add(1, socket, 7, "Kev", True)
        rooms.remove(1, socket)
        assert rooms.rooms == {}


class TestManagerPresence:

    def test_hello_welcomes_the_device_and_tells_everyone(self):
        async def run():
            room = ConnectionManager()
            mac, phone = FakeSocket(), FakeSocket()
            await room.join(mac, 1, 7, name="Kevin McAleer")
            await room.hello(mac, 1, {"device": "Mac", "mode": "editing"})
            await room.join(phone, 1, 7, name="Kevin McAleer")
            await room.hello(phone, 1, {"device": "iPhone", "mode": "editing"})
            return room, mac, phone
        room, mac, phone = asyncio.run(run())

        [welcome] = phone.of_type("welcome")
        latest = mac.of_type("presence")[-1]["people"]
        assert [p["device"] for p in latest] == ["Mac", "iPhone"]
        assert latest[1]["session_id"] == welcome["session_id"]
        assert phone.of_type("presence")[-1] == mac.of_type("presence")[-1]

    def test_a_repeated_hello_sends_nothing_new(self):
        async def run():
            room = ConnectionManager()
            mac = FakeSocket()
            await room.join(mac, 1, 7, name="Kev")
            await room.hello(mac, 1, {"device": "Mac"})
            await room.hello(mac, 1, {"device": "Mac"})
            return mac
        mac = asyncio.run(run())
        assert len(mac.of_type("presence")) == 1
        assert len(mac.of_type("welcome")) == 1

    def test_leaving_updates_the_list(self):
        async def run():
            room = ConnectionManager()
            mac, phone = FakeSocket(), FakeSocket()
            for socket, device in ((mac, "Mac"), (phone, "iPhone")):
                await room.join(socket, 1, 7, name="Kev")
                await room.hello(socket, 1, {"device": device})
            await room.leave(phone, 1, 7)
            return room, mac
        room, mac = asyncio.run(run())
        assert [p["device"] for p in mac.of_type("user_left")[-1]["people"]] == ["Mac"]
        assert room.presence.get(1, mac) is not None

    def test_a_socket_that_never_said_hello_is_not_listed(self):
        async def run():
            room = ConnectionManager()
            mac, old_page = FakeSocket(), FakeSocket()
            await room.join(mac, 1, 7, name="Kev")
            await room.hello(mac, 1, {"device": "Mac"})
            await room.join(old_page, 1, 7)
            await room.leave(old_page, 1, 7)
            return mac
        mac = asyncio.run(run())
        left = mac.of_type("user_left")[-1]
        assert left["active_users"] == 1 and [p["device"] for p in left["people"]] == ["Mac"]

    def test_a_socket_that_fails_to_send_is_forgotten(self):
        class BrokenSocket(FakeSocket):
            async def send_text(self, text):
                raise RuntimeError("gone")

        async def run():
            room = ConnectionManager()
            broken = BrokenSocket()
            await room.join(broken, 1, 7, name="Kev")
            await room.broadcast(1, {"type": "ping"})
            return room
        assert asyncio.run(run()).presence.rooms == {}


def add_viewer(db, storyboard, user):
    db.add(StoryboardCollaborator(storyboard_id=storyboard.id, user_id=user.id, role=CollaborationRole.VIEWER))
    db.commit()


@pytest.mark.usefixtures("socket_db")
class TestPresenceOverSocket:

    def test_two_devices_see_each_other(self, client, db, test_user, premium_user):
        sb = Storyboard(user_id=test_user.id, title="Live")
        db.add(sb)
        db.commit()
        add_viewer(db, sb, premium_user)
        owner = login_token(client, "testuser", "testpassword123")
        viewer = login_token(client, "premiumuser", "premium123")

        with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={owner}") as mac:
            mac.send_json({"type": "hello", "device": "Mac", "view": "script", "mode": "editing"})
            assert mac.receive_json()["type"] == "welcome"
            assert [p["name"] for p in mac.receive_json()["people"]] == ["Test User"]

            with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={viewer}") as phone:
                assert mac.receive_json()["type"] == "user_joined"
                phone.send_json({"type": "hello", "device": "iPhone", "view": "storyboard", "mode": "editing"})
                assert phone.receive_json()["type"] == "welcome"
                people = phone.receive_json()["people"]
                assert mac.receive_json()["people"] == people

            assert [(p["initials"], p["device"], p["mode"], p["can_edit"]) for p in people] == [
                ("TU", "Mac", "editing", True), ("PU", "iPhone", "viewing", False),
            ]
            assert people[0]["colour"] != people[1]["colour"]

            left = mac.receive_json()
            assert left["type"] == "user_left"
            assert [p["device"] for p in left["people"]] == ["Mac"]


class TestCarets:

    def rooms_with(self, can_edit=True, hello=True):
        rooms = PresenceRooms()
        socket = object()
        rooms.add(1, socket, 7, "Kev", can_edit)
        if hello:
            rooms.hello(1, socket, {"device": "Mac"})
        return rooms, socket

    def test_keeps_a_caret_in_order(self):
        rooms, socket = self.rooms_with()
        assert rooms.set_caret(1, socket, 12, 4) is True
        assert rooms.people(1)[0]["caret"] == [4, 12]
        assert rooms.set_caret(1, socket, None, None) is True
        assert rooms.people(1)[0]["caret"] is None

    @pytest.mark.parametrize("start, end", [(-1, 2), (1, None), ("1", 2), (True, 2), (1.5, 2), (0, 10_000_001)])
    def test_ignores_a_malformed_caret(self, start, end):
        rooms, socket = self.rooms_with()
        rooms.set_caret(1, socket, 3, 3)
        assert rooms.set_caret(1, socket, start, end) is False
        assert rooms.people(1)[0]["caret"] == [3, 3]

    def test_someone_who_can_only_view_has_no_caret(self):
        rooms, socket = self.rooms_with(can_edit=False)
        assert rooms.set_caret(1, socket, 1, 1) is False

    def test_a_device_must_say_hello_first(self):
        rooms, socket = self.rooms_with(hello=False)
        assert rooms.set_caret(1, socket, 1, 1) is False
        assert rooms.set_caret(1, object(), 1, 1) is False

    def test_the_manager_passes_a_caret_on_to_the_others(self):
        async def run():
            room = ConnectionManager()
            mac, phone = FakeSocket(), FakeSocket()
            for socket, device in ((mac, "Mac"), (phone, "iPhone")):
                await room.join(socket, 1, 7, name="Kev")
                await room.hello(socket, 1, {"device": device})
            await room.move_caret(phone, 1, {"start": 5, "end": 9})
            await room.move_caret(phone, 1, {"start": "x", "end": 9})
            await room.move_caret(phone, 1, {"start": None, "end": None})
            return room, mac, phone
        room, mac, phone = asyncio.run(run())
        session = room.presence.get(1, phone).session_id
        assert mac.of_type("caret") == [
            {"type": "caret", "session_id": session, "start": 5, "end": 9},
            {"type": "caret", "session_id": session, "start": None, "end": None},
        ]
        assert phone.of_type("caret") == []
