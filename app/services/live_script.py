"""
Saving the live script, and bringing outside changes into it (issue #590).

While a project's script is open live (``ScriptRoom``, issue #588), the
devices stop saving it themselves: the server saves the room's text once,
SAVE_DELAY after the last edit, through ``write_script``, so cards, versions
and characters follow it as they did. When the stored script changes any
other way (a card moved on the storyboard, the API or MCP, a version
restored), ``stored_script_changed`` brings the change into the room so open
editors see it.
"""
import asyncio
import logging
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Dict, Optional

from app.services.script_ot import ScriptRoom

logger = logging.getLogger(__name__)

SAVE_DELAY = 1.0
RETRY_DELAY = 5.0

_saving_live: ContextVar[bool] = ContextVar("saving_live", default=False)


@contextmanager
def saving_live():
    """While the room's own save runs: its write is not an outside change."""
    token = _saving_live.set(True)
    try:
        yield
    finally:
        _saving_live.reset(token)


class LiveSaver:
    """One pending save per project, put off while typing goes on."""

    def __init__(self, manager):
        self.manager = manager
        self.tasks: Dict[int, asyncio.Task] = {}
        self.editors: Dict[int, int] = {}

    def schedule(self, storyboard_id: int, room: ScriptRoom, user_id: Optional[int], delay: float = SAVE_DELAY):
        """Save the room's text `delay` seconds from now, unless more typing puts it off."""
        if user_id is not None:
            self.editors[storyboard_id] = user_id
        task = self.tasks.get(storyboard_id)
        if task and not task.done():
            task.cancel()
        self.tasks[storyboard_id] = asyncio.get_running_loop().create_task(
            self._save_later(storyboard_id, room, delay))

    async def _save_later(self, storyboard_id: int, room: ScriptRoom, delay: float):
        try:
            await asyncio.sleep(delay)
        except asyncio.CancelledError:
            return
        # Not cancelled once started: a save half done is still finished
        self.tasks.pop(storyboard_id, None)
        await self.save(storyboard_id, room)

    async def save(self, storyboard_id: int, room: ScriptRoom) -> bool:
        """Store the room's text now. Returns True when it was stored."""
        if not room.unsaved:
            return True
        user_id = self.editors.get(storyboard_id)
        text, version = room.text, room.version
        try:
            stored = await asyncio.shield(self._write(storyboard_id, text, user_id))
        except Exception as error:
            logger.error("Saving the live script of storyboard %s failed: %s", storyboard_id, error)
            if self.manager.scripts.get(storyboard_id) is room:
                self.schedule(storyboard_id, room, None, RETRY_DELAY)
            return False
        if stored is None:
            return False
        room.mark_saved(text, version)
        await self.manager.broadcast(storyboard_id, {"type": "script_saved", "version": version})
        # Saving can add `! SHOT` lines; they come back as an edit everyone applies
        if stored != text:
            await self.manager.bring_in(storyboard_id, stored)
        return True

    async def _write(self, storyboard_id: int, text: str, user_id: Optional[int]) -> Optional[str]:
        # Imported here: script_sync imports the card API, which imports the manager
        from app.models import SessionLocal, Storyboard, User
        from app.services.script_sync import write_script
        db = self.manager.session_factory() if self.manager.session_factory else SessionLocal()
        try:
            user = db.query(User).filter(User.id == user_id).first() if user_id is not None else None
            storyboard = db.query(Storyboard).filter(Storyboard.id == storyboard_id).first()
            if storyboard is None:
                return None
            if user is None:
                user = db.query(User).filter(User.id == storyboard.user_id).first()
            # As the editor does: a script with no scenes or shots left is not
            # stored over cards, which would delete them and their pictures
            if wipes_every_card(db, storyboard, text):
                return None
            with saving_live():
                await write_script(db, storyboard_id, text, user)
            db.refresh(storyboard)
            return storyboard.script_markdown
        finally:
            db.close()

    async def flush(self, storyboard_id: int, room: ScriptRoom):
        """Save at once, as the last device leaves."""
        task = self.tasks.pop(storyboard_id, None)
        if task and not task.done():
            task.cancel()
        await self.save(storyboard_id, room)
        self.editors.pop(storyboard_id, None)


def wipes_every_card(db, storyboard, text: str) -> bool:
    """True when storing `text` would leave the project with no cards at all."""
    from app.models import Card
    from app.services.script_parser import insert_missing_shot_markers, parse_editor_scenes
    marked, _ = insert_missing_shot_markers(text)
    if parse_editor_scenes(marked, storyboard.words_per_minute):
        return False
    return db.query(Card).filter(Card.storyboard_id == storyboard.id).count() > 0


def stored_script_changed(storyboard_id: int, markdown: str) -> None:
    """
    Called whenever a project's script is stored. A change that didn't come
    from the room's own save goes into the open room, if there is one.
    """
    if _saving_live.get():
        return
    from app.services.websocket_manager import manager
    if manager.scripts.get(storyboard_id) is None:
        return
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    loop.create_task(manager.bring_in(storyboard_id, markdown))
