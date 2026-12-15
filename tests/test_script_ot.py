"""
Live script edits put in one order (issue #588): every pair of edits made at
the same time ends in the same text whichever arrives first, and neither
person's typing is lost.
"""
import random

import pytest

from app.services.script_ot import (
    LOG_LIMIT, EditError, ScriptRoom, ScriptRooms, StaleEdit, apply, base_length, from_splice, normalise,
    target_length, transform, transform_index,
)

TEXT = "### INTRO\n! SHOT\nHello there.\n"


def random_edit(rng: random.Random, text: str):
    """A random splice on the text, as people type, paste and delete."""
    at = rng.randint(0, len(text))
    removed = rng.randint(0, min(len(text) - at, rng.choice([0, 1, 3, 12])))
    inserted = "".join(rng.choice("ab \n#!") for _ in range(rng.choice([0, 0, 1, 2, 5])))
    return from_splice(len(text), at, removed, inserted)


class TestOperations:

    def test_a_splice_replaces_text(self):
        op = from_splice(len(TEXT), 17, 5, "Goodbye")
        assert apply(TEXT, op) == TEXT.replace("Hello", "Goodbye")
        assert base_length(op) == len(TEXT)
        assert target_length(op) == len(TEXT) + 2

    @pytest.mark.parametrize("at, removed", [(-1, 0), (0, len(TEXT) + 1), (len(TEXT), 1)])
    def test_a_splice_outside_the_script_is_refused(self, at, removed):
        with pytest.raises(EditError):
            from_splice(len(TEXT), at, removed, "x")

    def test_an_edit_that_does_not_fit_is_refused(self):
        with pytest.raises(EditError):
            apply("short", from_splice(len(TEXT), 0, 0, "x"))

    @pytest.mark.parametrize("parts", ["text", [0], [True], [1.5], [""], [None], [{"x": 1}]])
    def test_malformed_parts_are_refused(self, parts):
        with pytest.raises(EditError):
            normalise(parts)

    def test_parts_of_one_kind_are_merged(self):
        assert normalise([2, 3, "a", "b", -1, -2]) == [5, "ab", -3]

    def test_an_insert_goes_before_a_delete_at_the_same_place(self):
        assert normalise([1, -2, "x", 3]) == [1, "x", -2, 3]
        assert normalise([1, "a", -2, "b", 3]) == [1, "ab", -2, 3]

    def test_edits_on_different_texts_cannot_be_transformed(self):
        with pytest.raises(EditError):
            transform([3], [4])


class TestTransform:

    def test_two_people_typing_in_different_places_both_keep_their_words(self):
        mac = from_splice(len(TEXT), 4, 0, "BIG ")
        phone = from_splice(len(TEXT), len(TEXT) - 1, 0, " Welcome back.")
        mac_after, phone_after = transform(mac, phone)
        assert apply(apply(TEXT, mac), phone_after) == apply(apply(TEXT, phone), mac_after)
        assert "BIG INTRO" in apply(apply(TEXT, mac), phone_after)
        assert "Welcome back." in apply(apply(TEXT, mac), phone_after)

    def test_typing_at_the_same_place_keeps_both_first_one_first(self):
        a = from_splice(len(TEXT), 0, 0, "A")
        b = from_splice(len(TEXT), 0, 0, "B")
        a2, b2 = transform(a, b)
        assert apply(apply(TEXT, a), b2) == apply(apply(TEXT, b), a2) == "AB" + TEXT

    def test_typing_inside_text_someone_deleted_is_kept(self):
        delete = from_splice(len(TEXT), 17, 13, "")  # "Hello there.\n"
        typing = from_splice(len(TEXT), 22, 0, " out")
        d2, t2 = transform(delete, typing)
        assert apply(apply(TEXT, delete), t2) == apply(apply(TEXT, typing), d2)
        assert apply(apply(TEXT, delete), t2).endswith(" out")

    def test_deleting_the_same_text_twice_deletes_it_once(self):
        a = from_splice(len(TEXT), 0, 10, "")
        b = from_splice(len(TEXT), 4, 10, "")
        a2, b2 = transform(a, b)
        assert apply(apply(TEXT, a), b2) == apply(apply(TEXT, b), a2) == TEXT[14:]

    @pytest.mark.parametrize("seed", range(300))
    def test_any_two_edits_end_the_same_either_way(self, seed):
        rng = random.Random(seed)
        text = "".join(rng.choice("abc \n") for _ in range(rng.randint(0, 40)))
        a, b = random_edit(rng, text), random_edit(rng, text)
        a2, b2 = transform(a, b)
        assert apply(apply(text, a), b2) == apply(apply(text, b), a2)
        # Nothing either typed is lost
        merged = apply(apply(text, a), b2)
        for op in (a, b):
            for part in op:
                if isinstance(part, str):
                    assert part in merged


class TestCarets:

    def test_typing_before_a_caret_moves_it_along(self):
        assert transform_index(10, from_splice(20, 2, 0, "abc")) == 13

    def test_typing_after_a_caret_leaves_it(self):
        assert transform_index(10, from_splice(20, 12, 0, "abc")) == 10

    def test_deleting_around_a_caret_moves_it_to_the_start(self):
        assert transform_index(10, from_splice(20, 5, 10, "")) == 5

    def test_deleting_before_a_caret(self):
        assert transform_index(10, from_splice(20, 2, 3, "")) == 7

    def test_someone_typing_right_at_your_caret_pushes_it_on(self):
        op = from_splice(20, 10, 0, "xy")
        assert transform_index(10, op) == 12
        assert transform_index(10, op, own=True) == 10


class TestScriptRoom:

    def test_three_devices_on_different_versions_agree(self):
        room = ScriptRoom(TEXT)
        mac = room.receive(0, from_splice(len(TEXT), 0, 0, "// Draft\n"))
        phone = room.receive(0, from_splice(len(TEXT), len(TEXT), 0, "Bye.\n"))
        laptop = room.receive(1, from_splice(len(TEXT) + 9, 9, 3, "##"))
        assert room.version == 3
        assert room.text == "// Draft\n## INTRO\n! SHOT\nHello there.\nBye.\n"
        assert [mac, phone, laptop] == room.log

    @pytest.mark.parametrize("seed", range(50))
    def test_late_edits_from_random_devices_replay_to_the_room_text(self, seed):
        rng = random.Random(seed)
        room = ScriptRoom(TEXT)
        # Each device keeps its own copy and its version; edits reach the room late
        devices = [{"text": TEXT, "version": 0} for _ in range(3)]
        for _ in range(30):
            device = rng.choice(devices)
            op = random_edit(rng, device["text"])
            applied = room.receive(device["version"], op)
            assert applied == room.log[-1]
            # Sometimes a device catches up with everything before its next edit
            for other in devices:
                if rng.random() < 0.5:
                    other["text"], other["version"] = room.text, room.version
        # Replaying the room's edits in order rebuilds its text
        text = TEXT
        for op in room.log:
            text = apply(text, op)
        assert text == room.text

    @pytest.mark.parametrize("base", [-1, 2, "0", True, None])
    def test_an_unknown_version_is_stale(self, base):
        room = ScriptRoom(TEXT)
        room.receive(0, from_splice(len(TEXT), 0, 0, "x"))
        with pytest.raises(StaleEdit):
            room.receive(base, from_splice(len(TEXT), 0, 0, "y"))

    def test_an_edit_older_than_the_log_is_stale(self):
        room = ScriptRoom("")
        for i in range(LOG_LIMIT + 1):
            room.receive(i, from_splice(i, i, 0, "x"))
        assert room.oldest == 1
        with pytest.raises(StaleEdit):
            room.receive(0, from_splice(0, 0, 0, "y"))
        room.receive(1, from_splice(1, 0, 0, "y"))
        assert room.text.startswith("y")

    def test_an_edit_that_does_not_fit_leaves_the_room_alone(self):
        room = ScriptRoom(TEXT)
        with pytest.raises(EditError):
            room.receive(0, from_splice(3, 0, 0, "x"))
        assert (room.text, room.version) == (TEXT, 0)

    def test_a_change_from_outside_becomes_one_edit(self):
        room = ScriptRoom(TEXT)
        assert room.replace(TEXT) is None
        op = room.replace(TEXT.replace("Hello", "Hi"))
        assert room.text == TEXT.replace("Hello", "Hi")
        assert room.version == 1 and apply(TEXT, op) == room.text


class TestScriptRooms:

    def test_a_room_opens_once_from_the_stored_script(self):
        rooms = ScriptRooms()
        room = rooms.open(1, TEXT)
        assert rooms.open(1, "something else") is room
        assert rooms.get(1).text == TEXT
        rooms.close(1)
        assert rooms.get(1) is None


@pytest.mark.usefixtures("socket_db")
class TestLiveEditsOverSocket:

    def test_an_edit_reaches_the_other_device_and_is_acknowledged(self, client, db, test_user):
        from app.models import Storyboard
        from tests.conftest import login_token
        sb = Storyboard(user_id=test_user.id, title="Live", script_markdown=TEXT)
        db.add(sb)
        db.commit()
        token = login_token(client, "testuser", "testpassword123")
        with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={token}") as mac:
            with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={token}") as phone:
                mac.receive_json()  # user_joined
                for device in (mac, phone):
                    device.send_json({"type": "script_open"})
                    state = device.receive_json()
                    assert (state["type"], state["text"], state["version"]) == ("script_state", TEXT, 0)
                phone.send_json({"type": "edit", "base": 0, "id": 1, "ops": from_splice(len(TEXT), 0, 0, "// Hi\n")})
                assert phone.receive_json() == {"type": "edit_ack", "id": 1, "version": 1}
                edit = mac.receive_json()
                assert (edit["type"], edit["version"], edit["ops"]) == ("edit", 1, ["// Hi\n", len(TEXT)])

                # The Mac typed on version 0 too: its edit is shifted past the phone's
                mac.send_json({"type": "edit", "base": 0, "id": 7, "ops": from_splice(len(TEXT), len(TEXT), 0, "End.")})
                assert mac.receive_json() == {"type": "edit_ack", "id": 7, "version": 2}
                assert phone.receive_json()["ops"] == [len(TEXT) + 6, "End."]

                # Too far ahead: the whole script again
                mac.send_json({"type": "edit", "base": 9, "id": 8, "ops": [1]})
                resync = mac.receive_json()
                assert resync.pop("epoch")
                assert resync == {"type": "resync", "text": "// Hi\n" + TEXT + "End.", "version": 2}
                mac.send_json({"type": "edit", "base": 2, "id": 9, "ops": "nonsense"})
                assert mac.receive_json()["type"] == "resync"

    def test_an_edit_before_opening_the_script_asks_for_a_resync(self, client, db, test_user):
        from app.models import Storyboard
        from tests.conftest import login_token
        sb = Storyboard(user_id=test_user.id, title="Live")
        db.add(sb)
        db.commit()
        token = login_token(client, "testuser", "testpassword123")
        with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={token}") as mac:
            mac.send_json({"type": "edit", "base": 0, "id": 1, "ops": ["x"]})
            assert mac.receive_json() == {"type": "resync", "text": None, "version": None}

    def test_someone_who_can_only_view_cannot_edit(self, client, db, test_user, premium_user):
        from app.models import CollaborationRole, Storyboard, StoryboardCollaborator
        from tests.conftest import login_token
        sb = Storyboard(user_id=test_user.id, title="Live", script_markdown=TEXT)
        db.add(sb)
        db.commit()
        db.add(StoryboardCollaborator(storyboard_id=sb.id, user_id=premium_user.id, role=CollaborationRole.VIEWER))
        db.commit()
        token = login_token(client, "premiumuser", "premium123")
        with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={token}") as viewer:
            viewer.send_json({"type": "script_open"})
            assert viewer.receive_json()["text"] == TEXT
            viewer.send_json({"type": "edit", "base": 0, "id": 3, "ops": ["x", len(TEXT)]})
            assert viewer.receive_json() == {"type": "edit_refused", "id": 3}

    def test_the_room_is_forgotten_when_the_last_device_leaves(self, client, db, test_user):
        from app.models import Storyboard
        from app.services.websocket_manager import manager
        from tests.conftest import login_token
        sb = Storyboard(user_id=test_user.id, title="Live", script_markdown=TEXT)
        db.add(sb)
        db.commit()
        token = login_token(client, "testuser", "testpassword123")
        with client.websocket_connect(f"/ws/storyboard/{sb.id}?token={token}") as mac:
            mac.send_json({"type": "script_open"})
            mac.receive_json()
            assert manager.scripts.get(sb.id) is not None
        assert manager.scripts.get(sb.id) is None


class TestCompose:

    @pytest.mark.parametrize("seed", range(200))
    def test_compose_is_one_after_the_other(self, seed):
        from app.services.script_ot import compose
        rng = random.Random(seed)
        text = "".join(rng.choice("abc \n") for _ in range(rng.randint(0, 30)))
        a = random_edit(rng, text)
        b = random_edit(rng, apply(text, a))
        assert apply(text, compose(a, b)) == apply(apply(text, a), b)

    def test_edits_that_do_not_follow_each_other(self):
        from app.services.script_ot import compose
        with pytest.raises(EditError):
            compose([3], [4])
