"""
WebSocket connection manager for real-time collaboration.
Manages connections per storyboard room and broadcasts updates.
"""
import asyncio
import json
import logging
from datetime import datetime, timezone
from typing import Any, Callable, Dict, Optional, Set
from fastapi import WebSocket

from app.services.live_script import SAVE_DELAY, LiveSaver
from app.services.presence import PresenceRooms
from app.services.script_ot import AlreadyHave, EditError, ScriptRooms, StaleEdit, normalise

logger = logging.getLogger(__name__)

# Storyboard messages that mean the script's cards changed
SCRIPT_CHANGE_TYPES = {
    "card_created", "card_updated", "card_deleted", "card_reordered",
    "scene_created", "scene_deleted", "scenes_reordered", "shot_moved",
}


class ConnectionManager:
    """Manages WebSocket connections grouped by storyboard rooms."""

    def __init__(self):
        # Maps storyboard_id -> set of active WebSocket connections
        self.active_connections: Dict[int, Set[WebSocket]] = {}
        # Maps each socket to its user, so a removed collaborator can be dropped
        self.socket_users: Dict[WebSocket, int] = {}
        # Told when a storyboard's cards change, so open teleprompters reload
        self.teleprompters: Optional["TeleprompterManager"] = None
        # Who each socket is, on which device and doing what (#585)
        self.presence = PresenceRooms()
        # The script as it is being typed, while anyone has it open live (#588)
        self.scripts = ScriptRooms()
        # One edit at a time per project, sent on before the next is taken, so
        # every device gets edits and acks in the room's order (#589)
        self.script_locks: Dict[int, asyncio.Lock] = {}
        # Saves the live script on the server, a second after typing stops (#590)
        self.saver = LiveSaver(self)
        # Where the saver opens database sessions; None is the app's own
        self.session_factory = None

    async def join(self, websocket: WebSocket, storyboard_id: int, user_id: int,
                   name: str = "", can_edit: bool = True):
        """Add an already accepted WebSocket to the storyboard room and tell the others."""
        self.active_connections.setdefault(storyboard_id, set()).add(websocket)
        self.socket_users[websocket] = user_id
        self.presence.add(storyboard_id, websocket, user_id, name or f"User {user_id}", can_edit)
        logger.info("User %s connected to storyboard %s", user_id, storyboard_id)

        # Notify others that a user joined
        await self.broadcast(
            storyboard_id,
            {
                "type": "user_joined",
                "user_id": user_id,
                "active_users": len(self.active_connections[storyboard_id])
            },
            exclude=websocket
        )

    def disconnect(self, websocket: WebSocket, storyboard_id: int, user_id: int):
        """Remove a WebSocket connection from the storyboard room."""
        self.socket_users.pop(websocket, None)
        self.presence.remove(storyboard_id, websocket)
        if storyboard_id in self.active_connections:
            self.active_connections[storyboard_id].discard(websocket)

            # Clean up empty rooms
            if not self.active_connections[storyboard_id]:
                del self.active_connections[storyboard_id]
                self.close_script(storyboard_id)

        logger.info("User %s disconnected from storyboard %s", user_id, storyboard_id)

    async def leave(self, websocket: WebSocket, storyboard_id: int, user_id: int):
        """Remove a socket however it closed, and tell the others how many are left."""
        # One message, with the list of who is still here (#585): a closing
        # socket's handler may not get to send a second
        self.disconnect(websocket, storyboard_id, user_id)
        await self.broadcast(storyboard_id, {
            "type": "user_left",
            "user_id": user_id,
            "active_users": self.get_active_user_count(storyboard_id),
            "people": self.presence.people(storyboard_id),
        })

    async def hello(self, websocket: WebSocket, storyboard_id: int, message: dict):
        """
        A device says what it is ({device, view, mode}). The first time, it is
        told its own session id so it can find itself in the list; whenever
        what others see changes, everyone gets the new list.
        """
        presence = self.presence.get(storyboard_id, websocket)
        if presence is None:
            return
        first = not presence.said_hello
        changed = self.presence.hello(storyboard_id, websocket, message)
        if first:
            await websocket.send_json({"type": "welcome", "session_id": presence.session_id})
        if changed:
            await self.broadcast_presence(storyboard_id)

    async def move_caret(self, websocket: WebSocket, storyboard_id: int, message: dict):
        """Pass on where someone's caret moved to in the script (#587) to everyone else."""
        start, end = message.get("start"), message.get("end")
        if not self.presence.set_caret(storyboard_id, websocket, start, end):
            return
        presence = self.presence.get(storyboard_id, websocket)
        caret = presence.caret
        await self.broadcast(storyboard_id, {
            "type": "caret", "session_id": presence.session_id,
            "start": caret[0] if caret else None, "end": caret[1] if caret else None,
        }, exclude=websocket)

    def close_script(self, storyboard_id: int):
        """The last device left: forget the live script, saving any typing first."""
        room = self.scripts.get(storyboard_id)
        self.scripts.close(storyboard_id)
        self.script_locks.pop(storyboard_id, None)
        if room is None or not room.unsaved:
            return
        try:
            asyncio.get_running_loop().create_task(self.saver.flush(storyboard_id, room))
        except RuntimeError:
            logger.warning("No event loop to save the live script of storyboard %s", storyboard_id)

    async def open_script(self, websocket: WebSocket, storyboard_id: int, stored_text: Callable[[], str],
                          message: Optional[dict] = None):
        """
        A device starts editing live: send it the script as the room has it,
        with its version and the room's epoch. The room is made from the
        stored script (`stored_text()`) when nobody has it open yet.

        A device coming back ({base, epoch} of the room it had) gets the
        edits it missed instead (script_catchup), with who made each, so it
        can tell which of its own arrived (#590).
        """
        message = message or {}
        async with self.script_locks.setdefault(storyboard_id, asyncio.Lock()):
            room = self.scripts.get(storyboard_id) or self.scripts.open(storyboard_id, stored_text())
            edits = room.since(message.get("base")) if message.get("epoch") == room.epoch else None
            if edits is not None:
                await websocket.send_json({
                    "type": "script_catchup", "edits": edits, "base": message["base"],
                    "version": room.version, "epoch": room.epoch,
                })
            else:
                await websocket.send_json({
                    "type": "script_state", "text": room.text, "version": room.version, "epoch": room.epoch,
                })

    async def bring_in(self, storyboard_id: int, stored: str):
        """
        The stored script changed outside the room (#590): put the change in
        the room as an edit everyone applies, and save the result.
        """
        async with self.script_locks.setdefault(storyboard_id, asyncio.Lock()):
            room = self.scripts.get(storyboard_id)
            if room is None:
                return
            applied = room.outside(stored)
            if applied is None:
                return
            await self.broadcast(storyboard_id, {
                "type": "edit", "ops": applied, "version": room.version, "session_id": None,
            })
        self.saver.schedule(storyboard_id, room, None, SAVE_DELAY)

    async def edit_script(self, websocket: WebSocket, storyboard_id: int, message: dict):
        """
        Take a live edit {base, ops, id}: shift it past edits made since
        `base`, apply it, tell the sender it landed (edit_ack, with its id and
        the new version) and send it to everyone else (edit). A device that
        can't edit is refused; one too far behind, or whose edit doesn't fit,
        gets the whole script again (resync).
        """
        presence = self.presence.get(storyboard_id, websocket)
        if presence is None or not presence.can_edit:
            await websocket.send_json({"type": "edit_refused", "id": message.get("id")})
            return
        async with self.script_locks.setdefault(storyboard_id, asyncio.Lock()):
            room = self.scripts.get(storyboard_id)
            try:
                if room is None:
                    raise StaleEdit()
                client = message.get("client") if isinstance(message.get("client"), str) else None
                applied = room.receive(message.get("base"), normalise(message.get("ops")),
                                       (client[:40] if client else None, message.get("id")))
            except AlreadyHave:
                # Its first copy reached everyone, the sender too, as an edit
                return
            except (StaleEdit, EditError):
                if room is None:
                    await websocket.send_json({"type": "resync", "text": None, "version": None})
                else:
                    await websocket.send_json({"type": "resync", "text": room.text, "version": room.version,
                                              "epoch": room.epoch})
                return
            await websocket.send_json({"type": "edit_ack", "id": message.get("id"), "version": room.version})
            await self.broadcast(storyboard_id, {
                "type": "edit", "ops": applied, "version": room.version, "session_id": presence.session_id,
                "client": client[:40] if client else None, "id": message.get("id"),
            }, exclude=websocket)
        self.saver.schedule(storyboard_id, room, presence.user_id)

    async def broadcast_presence(self, storyboard_id: int):
        """Send everyone in the room the list of who is here."""
        await self.broadcast(storyboard_id, {"type": "presence", "people": self.presence.people(storyboard_id)})

    async def broadcast(
        self,
        storyboard_id: int,
        message: dict,
        exclude: WebSocket = None
    ):
        """Broadcast a message to all connections in a storyboard room."""
        # Every card change goes through here, whoever made it (editor, API, MCP)
        if self.teleprompters and message.get("type") in SCRIPT_CHANGE_TYPES:
            await self.teleprompters.broadcast(storyboard_id, {"type": "script_changed"})

        if storyboard_id not in self.active_connections:
            logger.debug("No active connections for storyboard %s", storyboard_id)
            return

        num_connections = len(self.active_connections[storyboard_id])
        logger.debug("Broadcasting %s to %s connections for storyboard %s",
                     message.get("type"), num_connections, storyboard_id)

        disconnected = set()
        message_json = json.dumps(message)

        for connection in self.active_connections[storyboard_id]:
            if connection == exclude:
                continue
            try:
                await connection.send_text(message_json)
            except Exception as e:
                logger.warning("Failed to send message: %s", e)
                disconnected.add(connection)

        # Clean up disconnected clients
        for conn in disconnected:
            self.active_connections[storyboard_id].discard(conn)
            self.socket_users.pop(conn, None)
            self.presence.remove(storyboard_id, conn)

    async def broadcast_card_created(self, storyboard_id: int, card: dict, user_id: int):
        """Broadcast that a new card was created."""
        await self.broadcast(storyboard_id, {
            "type": "card_created",
            "card": card,
            "user_id": user_id
        })

    async def broadcast_card_updated(self, storyboard_id: int, card: dict, user_id: int):
        """Broadcast that a card was updated."""
        await self.broadcast(storyboard_id, {
            "type": "card_updated",
            "card": card,
            "user_id": user_id
        })

    async def broadcast_card_deleted(self, storyboard_id: int, card_id: int, user_id: int):
        """Broadcast that a card was deleted."""
        await self.broadcast(storyboard_id, {
            "type": "card_deleted",
            "card_id": card_id,
            "user_id": user_id
        })

    async def broadcast_card_reordered(
        self,
        storyboard_id: int,
        card_id: int,
        new_position: int,
        user_id: int
    ):
        """Broadcast that a card was reordered."""
        await self.broadcast(storyboard_id, {
            "type": "card_reordered",
            "card_id": card_id,
            "new_position": new_position,
            "user_id": user_id
        })

    async def broadcast_scene_created(self, storyboard_id: int, scene: dict, user_id: int):
        """Broadcast that a new scene was created."""
        await self.broadcast(storyboard_id, {
            "type": "scene_created",
            "scene": scene,
            "user_id": user_id
        })

    async def broadcast_scene_deleted(self, storyboard_id: int, scene_id: int, user_id: int):
        """Broadcast that a scene was deleted (including all its shots)."""
        await self.broadcast(storyboard_id, {
            "type": "scene_deleted",
            "scene_id": scene_id,
            "user_id": user_id
        })

    async def broadcast_scenes_reordered(
        self,
        storyboard_id: int,
        scene_order: list,
        user_id: int
    ):
        """Broadcast that scenes were reordered."""
        await self.broadcast(storyboard_id, {
            "type": "scenes_reordered",
            "scene_order": scene_order,
            "user_id": user_id
        })

    async def broadcast_shot_moved(
        self,
        storyboard_id: int,
        shot_id: int,
        from_scene_id: int,
        to_scene_id: int,
        new_position: int,
        user_id: int
    ):
        """Broadcast that a shot was moved to a different scene."""
        await self.broadcast(storyboard_id, {
            "type": "shot_moved",
            "shot_id": shot_id,
            "from_scene_id": from_scene_id,
            "to_scene_id": to_scene_id,
            "new_position": new_position,
            "user_id": user_id
        })

    def get_active_user_count(self, storyboard_id: int) -> int:
        """Get the number of active users in a storyboard room."""
        if storyboard_id in self.active_connections:
            return len(self.active_connections[storyboard_id])
        return 0


# Controls whose latest value makes up a teleprompter room's state. Mirroring
# is per device, so it is not shared with devices that join. Speaker names and
# directions change where lines sit, so every device shows the same (issue 333).
TELEPROMPTER_STATE_CONTROLS = {"speed", "fontSize", "shot", "play", "position", "names", "directions"}

# Controls a device may send, and the values each takes (#64). Anything else is dropped.
NUMBER_CONTROLS = {"speed": (0, 10_000), "fontSize": (1, 1_000), "position": (0, 100_000_000)}
FLAG_CONTROLS = {"play", "names", "directions", "restart", "display_mirror"}


def valid_control(control: Any, value: Any) -> bool:
    """Whether a teleprompter control message is one the devices understand."""
    if control in NUMBER_CONTROLS:
        low, high = NUMBER_CONTROLS[control]
        try:
            number = float(value)
        except (TypeError, ValueError):
            return False
        return not isinstance(value, bool) and low <= number <= high
    if control in FLAG_CONTROLS:
        return value is None or isinstance(value, bool)
    if control == "shot":
        return value == "all" or (str(value).isdigit() and int(value) < 100_000)
    return False


class TeleprompterManager:
    """Manages WebSocket connections for teleprompter remote control."""

    def __init__(self):
        # Maps storyboard_id -> set of active teleprompter WebSocket connections
        self.active_connections: Dict[int, Set[WebSocket]] = {}
        # Maps each socket to its user, so a removed collaborator can be dropped
        self.socket_users: Dict[WebSocket, int] = {}
        # Maps storyboard_id -> latest value of each control, sent to devices that join
        self.room_state: Dict[int, Dict[str, Any]] = {}
        # Maps storyboard_id -> the script line the reader is up to, for the editor
        self.cues: Dict[int, Dict[str, int]] = {}
        # Maps storyboard_id -> a line picked on the storyboard page while no
        # teleprompter was open; the next one to open starts there
        self.pending_seeks: Dict[int, Dict[str, int]] = {}

    async def connect(self, websocket: WebSocket, storyboard_id: int, user_id: int):
        """Add an already accepted teleprompter WebSocket to the storyboard's room."""
        if storyboard_id not in self.active_connections:
            self.active_connections[storyboard_id] = set()

        self.active_connections[storyboard_id].add(websocket)
        self.socket_users[websocket] = user_id
        logger.info("Teleprompter: user %s connected to storyboard %s", user_id, storyboard_id)

        # Bring the new device up to date; an empty state asks it to seed the room
        state = self.room_state.get(storyboard_id, {})
        message = {"type": "teleprompter_state", "state": state}
        if not state and storyboard_id in self.pending_seeks:
            message["seek"] = self.pending_seeks.pop(storyboard_id)
        await websocket.send_json(message)

        # Notify all clients of the new connection count
        await self.broadcast_connection_count(storyboard_id)

    def disconnect(self, websocket: WebSocket, storyboard_id: int, user_id: int):
        """Remove a teleprompter WebSocket connection."""
        self.socket_users.pop(websocket, None)
        if storyboard_id in self.active_connections:
            self.active_connections[storyboard_id].discard(websocket)
            self._forget_room_if_empty(storyboard_id)

        logger.info("Teleprompter: user %s disconnected from storyboard %s", user_id, storyboard_id)

    def _forget_room_if_empty(self, storyboard_id: int):
        """Drop a room and its state once its last device has gone."""
        if not self.active_connections.get(storyboard_id):
            self.active_connections.pop(storyboard_id, None)
            self.room_state.pop(storyboard_id, None)
            self.cues.pop(storyboard_id, None)

    def record_control(self, storyboard_id: int, control_type: str, value: Any):
        """Remember a control's latest value for devices that join later."""
        state = self.room_state.setdefault(storyboard_id, {})
        if control_type in TELEPROMPTER_STATE_CONTROLS:
            state[control_type] = value
        # A new shot or a restart starts reading from the top
        if control_type in ("shot", "restart"):
            state["position"] = 0
        # Any move replaces the line the room was last sent to
        if control_type in ("shot", "restart", "position"):
            state.pop("seek", None)
        state["updated_at"] = datetime.now(timezone.utc).isoformat()

    def record_place(self, storyboard_id: int, shot: Any, position: Any, cue: Any = None):
        """
        Remember the shot and position a device moved to by itself (a seek from
        the storyboard page, or a reload after an edit), so devices that join
        later show the same text. Nothing is broadcast: every device in the room
        made the same move.

        After a seek, cue is the line it went to, so a device that joins seeks
        to it too (as "seek").
        """
        if storyboard_id not in self.active_connections:
            return
        if not (shot == "all" or (isinstance(shot, int) and not isinstance(shot, bool))):
            return
        if not isinstance(position, (int, float)) or isinstance(position, bool):
            return
        state = self.room_state.setdefault(storyboard_id, {})
        state["shot"] = shot
        state["position"] = position
        if self._valid_cue(cue):
            state["seek"] = {"card_id": cue["card_id"], "line": cue["line"]}
        else:
            state.pop("seek", None)
        state["updated_at"] = datetime.now(timezone.utc).isoformat()

    @staticmethod
    def _valid_cue(cue: Any) -> bool:
        return isinstance(cue, dict) and all(
            isinstance(cue.get(k), int) and not isinstance(cue.get(k), bool) for k in ("card_id", "line")
        )

    def record_pending_seek(self, storyboard_id: int, card_id: Any, line: Any) -> bool:
        """Keep a line picked while no teleprompter is open for the next one to open."""
        if not all(isinstance(v, int) and not isinstance(v, bool) for v in (card_id, line)):
            return False
        self.pending_seeks[storyboard_id] = {"card_id": card_id, "line": line}
        return True

    async def broadcast(
        self,
        storyboard_id: int,
        message: dict,
        exclude: WebSocket = None
    ):
        """Broadcast a message to all teleprompter connections."""
        if storyboard_id not in self.active_connections:
            return

        disconnected = set()
        message_json = json.dumps(message)

        for connection in self.active_connections[storyboard_id]:
            if connection == exclude:
                continue
            try:
                await connection.send_text(message_json)
            except Exception as e:
                logger.warning(f"Teleprompter broadcast failed: {e}")
                disconnected.add(connection)

        for conn in disconnected:
            self.active_connections[storyboard_id].discard(conn)
            self.socket_users.pop(conn, None)
        if disconnected:
            self._forget_room_if_empty(storyboard_id)

    async def broadcast_connection_count(self, storyboard_id: int):
        """Broadcast the current connection count to all clients."""
        count = self.get_connection_count(storyboard_id)
        await self.broadcast(storyboard_id, {
            "type": "connection_count",
            "count": count
        })

    async def broadcast_control(
        self,
        storyboard_id: int,
        control_type: str,
        value: any,
        user_id: int,
        exclude: WebSocket = None
    ):
        """Record a teleprompter control change and broadcast it."""
        self.record_control(storyboard_id, control_type, value)
        await self.broadcast(storyboard_id, {
            "type": "teleprompter_control",
            "control": control_type,
            "value": value,
            "user_id": user_id
        }, exclude=exclude)

    def record_cue(self, storyboard_id: int, card_id: Any, line: Any) -> Optional[Dict[str, int]]:
        """
        Remember the script line at the top of the teleprompter.

        Returns the cue as {card_id, line}, or None when the values are not integers.
        """
        if not all(isinstance(v, int) and not isinstance(v, bool) for v in (card_id, line)):
            return None
        cue = {"card_id": card_id, "line": line}
        self.cues[storyboard_id] = cue
        return cue

    def get_cue(self, storyboard_id: int) -> Optional[Dict[str, int]]:
        """The latest cue for a storyboard, or None when no teleprompter is open."""
        return self.cues.get(storyboard_id)

    def get_connection_count(self, storyboard_id: int) -> int:
        """Get the number of connected teleprompter clients."""
        if storyboard_id in self.active_connections:
            return len(self.active_connections[storyboard_id])
        return 0


async def close_user_sockets(room_manager, storyboard_id: int, user_id: int) -> int:
    """Close and forget one user's sockets in a manager's storyboard room. Returns how many."""
    sockets = [
        ws for ws in room_manager.active_connections.get(storyboard_id, set())
        if room_manager.socket_users.get(ws) == user_id
    ]
    for ws in sockets:
        room_manager.disconnect(ws, storyboard_id, user_id)
        try:
            await ws.close(code=4003, reason="Access removed")
        except Exception as e:
            logger.warning(f"Closing a removed user's socket failed: {e}")
    return len(sockets)


async def disconnect_user(storyboard_id: int, user_id: int):
    """Drop a user who lost access from the storyboard's live rooms."""
    if await close_user_sockets(manager, storyboard_id, user_id):
        await manager.broadcast_presence(storyboard_id)
    if await close_user_sockets(teleprompter_manager, storyboard_id, user_id):
        await teleprompter_manager.broadcast_connection_count(storyboard_id)


# Global connection manager instance
manager = ConnectionManager()
teleprompter_manager = TeleprompterManager()
manager.teleprompters = teleprompter_manager
