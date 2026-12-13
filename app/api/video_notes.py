"""
Notes on a cut at a frame or over a range (issue #239).

Project members use ``/api/cuts/{id}/notes`` and ``/api/video-notes/{id}``:
anyone on the project can read and add notes, and a note can be deleted by
its author or by an owner or editor. Guest reviewers use
``/api/review/{token}/notes``: they see every note on the link's cut (with
names, not emails) and can delete only their own.

Notes to self (#433): a member's note marked ``only_me`` (and its replies) is
seen by its author alone; every other member and every guest gets a 404 or
a list without it.

Replies and status (#243): anyone who can see a note can reply to it
(``/api/video-notes/{id}/replies`` or ``/api/review/{token}/notes/{id}/replies``).
Owners and editors mark a thread done or won't do
(``/api/video-notes/{id}/resolve``) or reopen it. Every change tells the
cut's live room (``app.services.notes_live``) so open pages reload.
"""
import logging
from datetime import datetime, timezone
from typing import List, Optional

from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.api.cuts import find_cut
from app.api.dependencies import get_current_user
from app.api.review_links import get_guest_reviewer
from app.api.video_note_schemas import VideoNoteCreate, VideoNoteReply, VideoNoteResolve, VideoNoteResponse
from app.models import CollaborationRole, Cut, CutStatus, GuestReviewer, User, VideoNote, VideoNoteResolution, get_db
from app.services.cut_chapters import cut_chapters
from app.services.fcpxml_markers import cut_markers_fcpxml
from app.services.notes_live import notes_rooms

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
        only_me=note.only_me,
        created_at=note.created_at,
        parent_id=note.parent_id,
        status=note.status,
        resolved_at=note.resolved_at,
        resolved_by=note.resolved_by,
        confirmed_at=note.confirmed_at,
        confirmed_by=note.confirmed_by,
        replies=[note_response(reply, user=user, guest=guest) for reply in note.replies],
    )


def visible_to(user_id: Optional[int]):
    """Notes a member (by id) or a guest (None) may see: not someone else's notes to self."""
    if user_id is None:
        return VideoNote.only_me.is_(False)
    return or_(VideoNote.only_me.is_(False), VideoNote.user_id == user_id)


def can_see(note: VideoNote, user_id: Optional[int]) -> bool:
    thread = note.parent or note
    return not thread.only_me or (user_id is not None and thread.user_id == user_id)


def cut_notes(db: Session, cut_id: int, user_id: Optional[int] = None) -> List[VideoNote]:
    """The cut's threads (first notes, with their replies) that a member or a guest (None) may see, in order."""
    return db.query(VideoNote).filter(
        VideoNote.cut_id == cut_id, VideoNote.parent_id.is_(None), visible_to(user_id),
    ).order_by(
        VideoNote.start_frame, VideoNote.created_at, VideoNote.id
    ).all()


def check_on_cut(cut: Cut, body: VideoNoteCreate) -> None:
    """Refuse an anchor past the end of the cut."""
    last = (cut.frame_count or 0) - 1
    if cut.frame_count and max(body.start_frame, body.end_frame or 0) > last:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="That note is past the end of the cut.")


def add_note(db: Session, cut: Cut, body: VideoNoteCreate, only_me: bool = False, **author) -> VideoNote:
    check_on_cut(cut, body)
    note = VideoNote(
        cut_id=cut.id,
        start_frame=body.start_frame,
        end_frame=body.end_frame,
        pos_x=body.pos_x,
        pos_y=body.pos_y,
        note_type=body.note_type,
        content=body.content.strip(),
        only_me=only_me,
        **author,
    )
    db.add(note)
    db.commit()
    db.refresh(note)
    return note


def add_reply(db: Session, parent: VideoNote, body: VideoNoteReply, **author) -> VideoNote:
    """A reply shares its thread's anchor and isn't listed on its own."""
    thread = parent.parent or parent
    reply = VideoNote(
        cut_id=thread.cut_id,
        parent_id=thread.id,
        start_frame=thread.start_frame,
        end_frame=thread.end_frame,
        note_type=thread.note_type,
        only_me=thread.only_me,
        content=body.content.strip(),
        **author,
    )
    db.add(reply)
    db.commit()
    db.refresh(thread)
    return thread


def member_author(user: User) -> dict:
    return {"user_id": user.id, "author_name": user.full_name or user.username, "author_email": user.email}


def guest_author(reviewer: GuestReviewer) -> dict:
    return {"guest_reviewer_id": reviewer.id, "author_name": reviewer.name, "author_email": reviewer.email}


async def find_member_note(note_id: int, user: User, db: Session):
    """A note on a cut the member can open, with their role, or 404."""
    from app.api.storyboards import get_storyboard_role
    note = db.get(VideoNote, note_id)
    if note is None or not can_see(note, user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found")
    cut = await find_cut(note.cut_id, user, db)
    return note, get_storyboard_role(cut.storyboard, user, db)


def find_guest_note(note_id: int, reviewer: GuestReviewer, db: Session) -> VideoNote:
    note = db.get(VideoNote, note_id)
    if note is None or note.cut_id != reviewer.review_link.cut_id or not can_see(note, None):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found")
    return note


# --- Project members ------------------------------------------------------------

@router.get("/cuts/{cut_id}/notes", response_model=List[VideoNoteResponse])
async def list_notes(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Every note on the cut, in the order they come in the cut."""
    cut = await find_cut(cut_id, current_user, db)
    return [note_response(note, user=current_user) for note in cut_notes(db, cut.id, current_user.id)]


@router.get("/cuts/{cut_id}/notes/fcpxml")
async def notes_for_final_cut(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    The cut's notes as Final Cut Pro markers: open notes as to-dos, done notes
    as completed to-dos, won't do as plain markers, and scenes as chapter markers.
    """
    cut = await find_cut(cut_id, current_user, db)
    if cut.status != CutStatus.READY:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This cut is still being processed.")
    text = cut_markers_fcpxml(cut, cut_notes(db, cut.id, current_user.id), cut_chapters(db, cut), cut.shorts)
    filename = f"{cut.title} notes.fcpxml"
    return Response(
        content=text,
        media_type="application/xml",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"},
    )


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
        only_me=body.only_me,
        user_id=current_user.id,
        author_name=current_user.full_name or current_user.username,
        author_email=current_user.email,
    )
    await notes_rooms.notes_changed(cut.id)
    return note_response(note, user=current_user)


@router.delete("/video-notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_note(note_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Delete a note or reply: its author, or an owner or editor of the project. A thread goes with its replies."""
    note, role = await find_member_note(note_id, current_user, db)
    if note.user_id != current_user.id and role == CollaborationRole.VIEWER:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the note's author or an editor can delete it.")
    cut_id = note.cut_id
    db.delete(note)
    db.commit()
    await notes_rooms.notes_changed(cut_id)


@router.post("/video-notes/{note_id}/replies", response_model=VideoNoteResponse, status_code=status.HTTP_201_CREATED)
async def reply_to_note(
    note_id: int,
    body: VideoNoteReply,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Reply to a note. Returns the whole thread."""
    note, _ = await find_member_note(note_id, current_user, db)
    thread = add_reply(db, note, body, **member_author(current_user))
    await notes_rooms.notes_changed(thread.cut_id)
    return note_response(thread, user=current_user)


async def find_editable_thread(note_id: int, user: User, db: Session) -> VideoNote:
    note, role = await find_member_note(note_id, user, db)
    if role not in (CollaborationRole.OWNER, CollaborationRole.EDITOR):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only owners and editors can mark notes done.")
    return note.parent or note


@router.post("/video-notes/{note_id}/resolve", response_model=VideoNoteResponse)
async def resolve_note(
    note_id: int,
    body: VideoNoteResolve,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Mark a thread done or won't do (owners and editors)."""
    thread = await find_editable_thread(note_id, current_user, db)
    thread.resolution = VideoNoteResolution(body.resolution)
    thread.resolved_at = datetime.now(timezone.utc)
    thread.resolved_by = current_user.full_name or current_user.username
    thread.confirmed_at = None
    thread.confirmed_by = None
    db.commit()
    db.refresh(thread)
    await notes_rooms.notes_changed(thread.cut_id)
    return note_response(thread, user=current_user)


@router.post("/video-notes/{note_id}/reopen", response_model=VideoNoteResponse)
async def reopen_note(note_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Open a done or won't do thread again (owners and editors)."""
    thread = await find_editable_thread(note_id, current_user, db)
    thread.resolution = None
    thread.resolved_at = None
    thread.resolved_by = None
    thread.confirmed_at = None
    thread.confirmed_by = None
    db.commit()
    db.refresh(thread)
    await notes_rooms.notes_changed(thread.cut_id)
    return note_response(thread, user=current_user)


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
    await notes_rooms.notes_changed(note.cut_id)
    return note_response(note, guest=reviewer)


@router.post("/review/{token}/notes/{note_id}/replies", response_model=VideoNoteResponse, status_code=status.HTTP_201_CREATED)
async def reply_as_guest(
    note_id: int,
    body: VideoNoteReply,
    reviewer: GuestReviewer = Depends(get_guest_reviewer),
    db: Session = Depends(get_db),
):
    """Reply to a note on the link's cut as the guest. Returns the whole thread."""
    note = find_guest_note(note_id, reviewer, db)
    thread = add_reply(db, note, body, **guest_author(reviewer))
    await notes_rooms.notes_changed(thread.cut_id)
    return note_response(thread, guest=reviewer)


@router.delete("/review/{token}/notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_guest_note(note_id: int, reviewer: GuestReviewer = Depends(get_guest_reviewer), db: Session = Depends(get_db)):
    """A guest can delete only their own notes."""
    note = find_guest_note(note_id, reviewer, db)
    if note.guest_reviewer_id != reviewer.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only delete your own notes.")
    cut_id = note.cut_id
    db.delete(note)
    db.commit()
    await notes_rooms.notes_changed(cut_id)
