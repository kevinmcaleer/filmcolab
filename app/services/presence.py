"""
Who is in each project right now, one entry per open device (issue #585).

The storyboard WebSocket room knows its sockets; this keeps, for each one, the
person behind it, the device they are on, what they are looking at and a
colour of their own, so pages can draw the circles in the top bar and the
carets in the script. It holds no sockets' I/O: ConnectionManager sends.
"""
import re
import secrets
from dataclasses import dataclass, field
from itertools import count
from typing import Any, Dict, Hashable, List, Optional

# A person's colour is one of the eight scene colours (tokens scene-1..8)
PERSON_COLOURS = 8

# What a device may say about itself: short words, nothing that could be markup
LABEL_PATTERN = re.compile(r"^[A-Za-z0-9 ._-]{1,24}$")
VIEW_PATTERN = re.compile(r"^[a-z][a-z_-]{0,23}$")
MODES = {"editing", "viewing"}

_joined_order = count()


@dataclass
class Presence:
    """One device in a project's room."""
    user_id: int
    name: str
    can_edit: bool
    colour: int
    session_id: str = field(default_factory=lambda: secrets.token_hex(6))
    device: str = ""
    view: str = ""
    mode: str = "viewing"
    said_hello: bool = False
    joined: int = field(default_factory=lambda: next(_joined_order))

    def as_dict(self) -> Dict[str, Any]:
        return {
            "session_id": self.session_id,
            "user_id": self.user_id,
            "name": self.name,
            "initials": initials(self.name),
            "colour": self.colour,
            "device": self.device,
            "view": self.view,
            "mode": self.mode,
            "can_edit": self.can_edit,
        }


def initials(name: str) -> str:
    """Two letters for a circle: first and last word of a name, else its first two letters."""
    words = re.findall(r"[^\W_]+", name or "")
    if not words:
        return "?"
    if len(words) == 1:
        return words[0][:2].upper()
    return (words[0][0] + words[-1][0]).upper()


def display_name(full_name: Optional[str], username: str) -> str:
    """The name people see: the full name when set, else the username."""
    return (full_name or "").strip() or username


class PresenceRooms:
    """Presence entries per storyboard, keyed by the socket they belong to."""

    def __init__(self):
        self.rooms: Dict[int, Dict[Hashable, Presence]] = {}

    def add(self, storyboard_id: int, socket: Hashable, user_id: int, name: str, can_edit: bool) -> Presence:
        """Give a new socket an entry and the first colour nobody in the room has."""
        room = self.rooms.setdefault(storyboard_id, {})
        taken = {p.colour for p in room.values()}
        colour = next((c for c in range(PERSON_COLOURS) if c not in taken), len(room) % PERSON_COLOURS)
        presence = Presence(user_id=user_id, name=name, can_edit=can_edit, colour=colour)
        room[socket] = presence
        return presence

    def get(self, storyboard_id: int, socket: Hashable) -> Optional[Presence]:
        return self.rooms.get(storyboard_id, {}).get(socket)

    def remove(self, storyboard_id: int, socket: Hashable) -> Optional[Presence]:
        """Forget a socket's entry; returns it, or None when it had none."""
        room = self.rooms.get(storyboard_id)
        if room is None:
            return None
        presence = room.pop(socket, None)
        if not room:
            del self.rooms[storyboard_id]
        return presence

    def hello(self, storyboard_id: int, socket: Hashable, message: Dict[str, Any]) -> bool:
        """
        Take a device's own description: {device, view, mode}. Fields that are
        missing or not well formed are left as they were. Someone who can only
        view is never shown as editing. Returns True when anything others see
        changed, including the first hello.
        """
        presence = self.get(storyboard_id, socket)
        if presence is None:
            return False
        before = presence.as_dict(), presence.said_hello
        device, view, mode = message.get("device"), message.get("view"), message.get("mode")
        if isinstance(device, str) and LABEL_PATTERN.match(device):
            presence.device = device
        if isinstance(view, str) and VIEW_PATTERN.match(view):
            presence.view = view
        if mode in MODES:
            presence.mode = mode if presence.can_edit else "viewing"
        presence.said_hello = True
        return (presence.as_dict(), presence.said_hello) != before

    def people(self, storyboard_id: int) -> List[Dict[str, Any]]:
        """Everyone who has said hello, in the order they joined."""
        room = self.rooms.get(storyboard_id, {})
        shown = sorted((p for p in room.values() if p.said_hello), key=lambda p: p.joined)
        return [p.as_dict() for p in shown]
