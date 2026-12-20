"""
The Edit checklist (issue #436): everything left to do in the edit, in one
list. Open notes on the project's cuts (the ones this person can see) and
shots that need a pickup, then shots the Final Cut panel found no footage
for (#615). Script to-do markers (#403) join once they exist.
The creator lists' ticks (B-roll, graphics) live in the browser, so they
are not part of it.
"""
from typing import List, Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models import Card, CardType, Cut, CutStatus, Storyboard, VideoNote
from app.services import footage_summary

LABEL_LIMIT = 120


def position_text(frame: int, cut: Cut) -> str:
    """Where a frame is in the cut, as "1:07"."""
    if not cut.fps_num:
        return "0:00"
    seconds = int(frame * (cut.fps_den or 1) / cut.fps_num)
    return f"{seconds // 60}:{seconds % 60:02d}"


def short(text: str) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= LABEL_LIMIT else text[:LABEL_LIMIT - 1].rstrip() + "…"


def open_note_items(storyboard_id: int, user_id: Optional[int], db: Session) -> List[dict]:
    """Open notes on every ready cut, newest cut first, in the order they come in each cut."""
    rows = db.query(VideoNote, Cut).join(Cut, VideoNote.cut_id == Cut.id).filter(
        Cut.storyboard_id == storyboard_id, Cut.status == CutStatus.READY,
        VideoNote.parent_id.is_(None), VideoNote.resolution.is_(None),
        or_(VideoNote.only_me.is_(False), VideoNote.user_id == user_id),
    ).order_by(Cut.created_at.desc(), Cut.id.desc(), VideoNote.start_frame, VideoNote.id).all()
    return [{
        "kind": "note", "id": note.id, "label": short(note.content),
        "detail": f"{cut.title} at {position_text(note.start_frame, cut)} · {note.author_name}",
        "url": f"/cuts/{cut.id}",
    } for note, cut in rows]


def pickup_items(storyboard_id: int, db: Session) -> List[dict]:
    """Shots marked as needing a pickup, in script order."""
    cards = db.query(Card).filter(
        Card.storyboard_id == storyboard_id, Card.card_type == CardType.SHOT, Card.shot_status == "pickup",
    ).order_by(Card.position, Card.id).all()
    return [{
        "kind": "pickup", "id": card.id, "label": short(card.title or "Untitled shot"),
        "detail": short(card.shoot_note) if card.shoot_note else "Needs a pickup shot",
        "url": f"/storyboards/{storyboard_id}/shoot",
    } for card in cards]


def no_footage_items(storyboard_id: int, db: Session) -> List[dict]:
    """Shots the Final Cut panel's Footage tab found no footage for, in script order."""
    return [{
        "kind": "footage", "id": shot["card_id"], "label": short(shot["title"]),
        "detail": short(f"No footage found · {shot['scene']}"),
        "url": f"/storyboards/{storyboard_id}/shoot",
    } for shot in footage_summary.shots_not_found(db, storyboard_id)]


def edit_checklist(storyboard: Storyboard, user_id: Optional[int], db: Session) -> List[dict]:
    pickups = pickup_items(storyboard.id, db)
    waiting = {item["id"] for item in pickups}
    # A shot already listed as a pickup is not listed again for its footage
    missing = [item for item in no_footage_items(storyboard.id, db) if item["id"] not in waiting]
    return open_note_items(storyboard.id, user_id, db) + pickups + missing
