"""
Live updates for notes on a cut (issue #243).

Everyone looking at a cut's notes (project members on the cut page, clients
on a review link) joins the cut's room. When a note, reply or status
changes, the room is told ``{"type": "notes_changed"}`` and each page loads
the notes again through its own API, so guests never receive what only
members may see (such as reviewers' emails).
"""
import json
import logging
from typing import Dict, Set

from fastapi import WebSocket

logger = logging.getLogger(__name__)


class NotesRooms:
    """Open sockets grouped by cut."""

    def __init__(self):
        self.rooms: Dict[int, Set[WebSocket]] = {}

    def join(self, cut_id: int, websocket: WebSocket) -> None:
        self.rooms.setdefault(cut_id, set()).add(websocket)

    def leave(self, cut_id: int, websocket: WebSocket) -> None:
        room = self.rooms.get(cut_id)
        if room is None:
            return
        room.discard(websocket)
        if not room:
            del self.rooms[cut_id]

    def count(self, cut_id: int) -> int:
        return len(self.rooms.get(cut_id, ()))

    async def notes_changed(self, cut_id: int) -> None:
        """Tell everyone on the cut to load its notes again."""
        message = json.dumps({"type": "notes_changed", "cut_id": cut_id})
        for websocket in list(self.rooms.get(cut_id, ())):
            try:
                await websocket.send_text(message)
            except Exception as error:  # A closed socket: drop it
                logger.info("Dropping a notes socket on cut %s: %s", cut_id, error)
                self.leave(cut_id, websocket)


notes_rooms = NotesRooms()
