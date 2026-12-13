"""
Quick notes API (issue #456): jot a note for the Build log or Script notes,
list the notes with the places in the script they can go, place one in the
script as a to-do or a shot note, tick one off.
"""
import logging
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.storyboards import get_storyboard_role, get_user_storyboard
from app.models import CollaborationRole, QuickNote, User, get_db
from app.services import quick_notes as qn
from app.services.project_documents import writer_of

logger = logging.getLogger(__name__)

router = APIRouter(tags=["quick notes"])


class NoteIn(BaseModel):
    text: str = Field(..., min_length=1, max_length=2000)
    target: Literal["build_log", "script_notes"] = "script_notes"
    client_key: Optional[str] = Field(None, max_length=64)


class NoteChange(BaseModel):
    status: Literal["open", "done"]


class PlaceIn(BaseModel):
    placed_as: Literal["todo", "shot"]
    line: int = Field(..., ge=0)
    text: str = Field(..., min_length=1, max_length=2000)


def _answer(db: Session, storyboard, can_edit: bool) -> dict:
    return {"notes": [qn.note_dict(n) for n in qn.notes_of(db, storyboard.id)],
            "places": qn.places(storyboard.script_markdown), "can_edit": can_edit}


def _note(db: Session, storyboard_id: int, note_id: int) -> QuickNote:
    note = db.query(QuickNote).filter(QuickNote.id == note_id, QuickNote.storyboard_id == storyboard_id).first()
    if note is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found")
    return note


@router.get("/storyboards/{storyboard_id}/quick-notes")
async def list_notes(storyboard_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Open notes first, the last few dealt with, and the script's sections and shots to place them in."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    role = get_storyboard_role(storyboard, current_user, db)
    return _answer(db, storyboard, role != CollaborationRole.VIEWER)


@router.post("/storyboards/{storyboard_id}/quick-notes", status_code=status.HTTP_201_CREATED)
async def add_note(storyboard_id: int, body: NoteIn, response: Response,
                   current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """A note, added to the Build log or Script notes. Sent again with the same client_key, it is kept once."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    if not body.text.strip():
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Type the note first")
    writer, source = writer_of(current_user)
    note, new = qn.add_note(db, storyboard, body.text, body.target, writer, source, current_user.id, body.client_key)
    if not new:
        response.status_code = status.HTTP_200_OK
    return qn.note_dict(note)


@router.put("/storyboards/{storyboard_id}/quick-notes/{note_id}")
async def change_note(storyboard_id: int, note_id: int, body: NoteChange,
                      current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Tick a note as dealt with, or open it again."""
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    note = _note(db, storyboard_id, note_id)
    qn.close_note(db, note, body.status, writer_of(current_user)[0])
    return qn.note_dict(note)


@router.delete("/storyboards/{storyboard_id}/quick-notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_note(storyboard_id: int, note_id: int, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """Take a note off the list (the line stays in its document)."""
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    db.delete(_note(db, storyboard_id, note_id))
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/storyboards/{storyboard_id}/quick-notes/{note_id}/place")
async def place_note(storyboard_id: int, note_id: int, body: PlaceIn,
                     current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Put the note in the script: a to-do in a section, or a production note on a shot."""
    from app.services.script_sync import write_script
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    note = _note(db, storyboard_id, note_id)
    try:
        markdown = qn.insert_note(storyboard.script_markdown or "", note.text, body.placed_as, body.line, body.text)
    except qn.PlaceError as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error))
    await write_script(db, storyboard.id, markdown, current_user)
    note = _note(db, storyboard_id, note_id)
    note.placed_as = body.placed_as
    note.placed_at = body.text.strip()[:300]
    qn.close_note(db, note, "placed", writer_of(current_user)[0])
    db.refresh(storyboard)
    return _answer(db, storyboard, True)
