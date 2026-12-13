"""
Shot starts in a real Final Cut edit (issue #390).

The edit companion pins a shot to the playhead ("Starts here") while the
editor scrubs their cut. Starts are kept per Final Cut project name, so a
project's different cuts keep their own times.
"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.storyboards import get_user_storyboard
from app.models import Card, CardType, SequenceShotStart, User, get_db
from app.services.websocket_manager import manager

router = APIRouter(prefix="/storyboards/{storyboard_id}/sequence-starts", tags=["final cut"])

MAX_START_SECONDS = 24 * 60 * 60


class SequenceStartIn(BaseModel):
    sequence_name: str = Field(..., min_length=1, max_length=255)
    start_seconds: float = Field(..., ge=0, le=MAX_START_SECONDS)

    @field_validator("sequence_name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("The Final Cut project needs a name")
        return value


def starts_response(sequence_name: str, rows) -> dict:
    return {
        "sequence_name": sequence_name,
        "starts": [{"card_id": row.card_id, "start_seconds": row.start_seconds} for row in rows],
    }


async def starts_changed(storyboard_id: int, sequence_name: str, user: User) -> None:
    """Tell other open companions to reload this cut's starts."""
    await manager.broadcast(storyboard_id, {"type": "sequence_starts_changed", "sequence_name": sequence_name,
                                            "user_id": user.id})


@router.get("")
async def list_sequence_starts(
    storyboard_id: int,
    sequence: str = Query(..., min_length=1, max_length=255),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """The pinned shot starts in one Final Cut project of this storyboard."""
    await get_user_storyboard(storyboard_id, current_user, db)
    name = sequence.strip()
    rows = db.query(SequenceShotStart).filter(
        SequenceShotStart.storyboard_id == storyboard_id,
        SequenceShotStart.sequence_name == name).order_by(SequenceShotStart.start_seconds).all()
    return starts_response(name, rows)


def shot_in_storyboard(storyboard_id: int, card_id: int, db: Session) -> Card:
    card = db.query(Card).filter(Card.id == card_id, Card.storyboard_id == storyboard_id).first()
    if not card or card.card_type != CardType.SHOT:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Shot not found")
    return card


@router.put("/{card_id}")
async def pin_sequence_start(
    storyboard_id: int,
    card_id: int,
    body: SequenceStartIn,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Pin a shot's start in a Final Cut project ("Starts here"). Owners and editors only."""
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    shot_in_storyboard(storyboard_id, card_id, db)
    row = db.query(SequenceShotStart).filter(
        SequenceShotStart.storyboard_id == storyboard_id, SequenceShotStart.sequence_name == body.sequence_name,
        SequenceShotStart.card_id == card_id).first()
    if row is None:
        row = SequenceShotStart(storyboard_id=storyboard_id, sequence_name=body.sequence_name, card_id=card_id,
                                start_seconds=body.start_seconds)
        db.add(row)
    row.start_seconds = body.start_seconds
    row.user_id = current_user.id
    db.commit()
    await starts_changed(storyboard_id, body.sequence_name, current_user)
    rows = db.query(SequenceShotStart).filter(
        SequenceShotStart.storyboard_id == storyboard_id,
        SequenceShotStart.sequence_name == body.sequence_name).order_by(SequenceShotStart.start_seconds).all()
    return starts_response(body.sequence_name, rows)


@router.delete("/{card_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unpin_sequence_start(
    storyboard_id: int,
    card_id: int,
    sequence: str = Query(..., min_length=1, max_length=255),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """Unpin a shot, so it follows the shot before it again."""
    await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    name = sequence.strip()
    db.query(SequenceShotStart).filter(
        SequenceShotStart.storyboard_id == storyboard_id, SequenceShotStart.sequence_name == name,
        SequenceShotStart.card_id == card_id).delete()
    db.commit()
    await starts_changed(storyboard_id, name, current_user)
