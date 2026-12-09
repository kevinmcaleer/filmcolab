"""
Notes on a cut at a frame or over a range (issue #239).

Project members use ``/api/cuts/{id}/notes`` and ``/api/video-notes/{id}``:
anyone on the project can read and add notes, and a note can be deleted by
its author or by an owner or editor. Guest reviewers use
``/api/review/{token}/notes``: they see every note on the link's cut (with
names, not emails) and can delete only their own.
"""
import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.cuts import find_cut
from app.api.dependencies import get_current_user
from app.api.review_links import get_guest_reviewer
from app.api.video_note_schemas import VideoNoteCreate, VideoNoteResponse
from app.models import CollaborationRole, Cut, GuestReviewer, User, VideoNote, get_db

logger = logging.getLogger(__name__)

router = APIRouter(tags=["video notes"])


def note_response(note: VideoNote, user: Optional[User] = None, guest: Optional[GuestReviewer] = None) -> VideoNoteResponse:
    """A note as a member (with reviewers' emails) or a guest (without) sees it."""
    mine = (user is not None and note.user_id == user.id) or (guest is not None and note.guest_reviewer_id == guest.id)
    return VideoNoteResponse(
        id=note.id,
        cut_id=note.cut_id,
        start_frame=note.start_frame,
        end_frame=note.end_frame,
        pos_x=note.pos_x,
        pos_y=note.pos_y,
        note_type=note.note_type,
        content=note.content,
        author_name=note.author_name,
        author_email=note.author_email if guest is None else None,
        author_kind="guest" if note.user_id is None else "member",
        mine=mine,
        created_at=note.created_at,
    )


def cut_notes(db: Session, cut_id: int) -> List[VideoNote]:
    return db.query(VideoNote).filter(VideoNote.cut_id == cut_id).order_by(
        VideoNote.start_frame, VideoNote.created_at, VideoNote.id
    ).all()


def check_on_cut(cut: Cut, body: VideoNoteCreate) -> None:
    """Refuse an anchor past the end of the cut."""
    last = (cut.frame_count or 0) - 1
    if cut.frame_count and max(body.start_frame, body.end_frame or 0) > last:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="That note is past the end of the cut.")


def add_note(db: Session, cut: Cut, body: VideoNoteCreate, **author) -> VideoNote:
    check_on_cut(cut, body)
    note = VideoNote(
        cut_id=cut.id,
        start_frame=body.start_frame,
        end_frame=body.end_frame,
        pos_x=body.pos_x,
        pos_y=body.pos_y,
        note_type=body.note_type,
        content=body.content.strip(),
        **author,
    )
    db.add(note)
    db.commit()
    db.refresh(note)
    return note


# --- Project members ------------------------------------------------------------

@router.get("/cuts/{cut_id}/notes", response_model=List[VideoNoteResponse])
async def list_notes(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Every note on the cut, in the order they come in the cut."""
    cut = await find_cut(cut_id, current_user, db)
    return [note_response(note, user=current_user) for note in cut_notes(db, cut.id)]


@router.post("/cuts/{cut_id}/notes", response_model=VideoNoteResponse, status_code=status.HTTP_201_CREATED)
async def create_note(
    cut_id: int,
    body: VideoNoteCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Add a note at a frame or over a range."""
    cut = await find_cut(cut_id, current_user, db)
    note = add_note(
        db, cut, body,
        user_id=current_user.id,
        author_name=current_user.full_name or current_user.username,
        author_email=current_user.email,
    )
    return note_response(note, user=current_user)


@router.delete("/video-notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_note(note_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Delete a note: its author, or an owner or editor of the project."""
    from app.api.storyboards import get_storyboard_role
    note = db.get(VideoNote, note_id)
    if note is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found")
    cut = await find_cut(note.cut_id, current_user, db)
    role = get_storyboard_role(cut.storyboard, current_user, db)
    if note.user_id != current_user.id and role == CollaborationRole.VIEWER:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the note's author or an editor can delete it.")
    db.delete(note)
    db.commit()


# --- Guest reviewers ----------------------------------------------------------------

@router.get("/review/{token}/notes", response_model=List[VideoNoteResponse])
async def list_guest_notes(reviewer: GuestReviewer = Depends(get_guest_reviewer), db: Session = Depends(get_db)):
    """The notes on the link's cut, as a guest sees them."""
    return [note_response(note, guest=reviewer) for note in cut_notes(db, reviewer.review_link.cut_id)]


@router.post("/review/{token}/notes", response_model=VideoNoteResponse, status_code=status.HTTP_201_CREATED)
async def create_guest_note(
    body: VideoNoteCreate,
    reviewer: GuestReviewer = Depends(get_guest_reviewer),
    db: Session = Depends(get_db),
):
    """Add a note as the guest reviewer."""
    note = add_note(
        db, reviewer.review_link.cut, body,
        guest_reviewer_id=reviewer.id,
        author_name=reviewer.name,
        author_email=reviewer.email,
    )
    logger.info("Guest reviewer %s added note %s", reviewer.id, note.id)
    return note_response(note, guest=reviewer)


@router.delete("/review/{token}/notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_guest_note(note_id: int, reviewer: GuestReviewer = Depends(get_guest_reviewer), db: Session = Depends(get_db)):
    """A guest can delete only their own notes."""
    note = db.get(VideoNote, note_id)
    if note is None or note.cut_id != reviewer.review_link.cut_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found")
    if note.guest_reviewer_id != reviewer.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only delete your own notes.")
    db.delete(note)
    db.commit()
