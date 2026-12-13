"""
A project's slides (epic #451, issue #445): the slide markdown, stored as
typed, and its earlier versions.
"""
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.storyboards import get_user_storyboard
from app.models import SlideDeckVersion, User, get_db
from app.services.slide_decks import count_slides, get_deck, save_slides

router = APIRouter(prefix="/storyboards", tags=["slides"])


class SlidesWrite(BaseModel):
    markdown: str = Field(..., max_length=1_000_000)


class SlidesRead(BaseModel):
    markdown: str
    slides: int
    saved_at: Optional[datetime] = None
    saved_by: Optional[str] = None
    # False until the project's slides are first saved
    exists: bool


class SlideVersionSummary(BaseModel):
    id: int
    created_at: datetime
    author: Optional[str] = None
    slides: int


class SlideVersionDetail(SlideVersionSummary):
    markdown: str


def slides_read(deck) -> dict:
    if deck is None:
        return {"markdown": "", "slides": 0, "saved_at": None, "saved_by": None, "exists": False}
    return {"markdown": deck.markdown, "slides": count_slides(deck.markdown), "saved_at": deck.saved_at,
            "saved_by": deck.saver.username if deck.saver else None, "exists": True}


def version_summary(version: SlideDeckVersion) -> dict:
    return {"id": version.id, "created_at": version.created_at,
            "author": version.user.username if version.user else None, "slides": count_slides(version.markdown)}


def get_version(db: Session, deck, version_id: int) -> SlideDeckVersion:
    version = None if deck is None else db.query(SlideDeckVersion).filter(
        SlideDeckVersion.id == version_id, SlideDeckVersion.deck_id == deck.id).first()
    if version is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That version of the slides isn't here.")
    return version


@router.get("/{storyboard_id}/slides", response_model=SlidesRead)
async def read_slides(storyboard_id: int, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """The project's slide markdown, empty when it has no slides."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return slides_read(get_deck(db, storyboard))


@router.put("/{storyboard_id}/slides", response_model=SlidesRead)
async def write_slides(storyboard_id: int, body: SlidesWrite, current_user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    """Store the slide markdown as typed. The deck it replaces is kept as a version."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    return slides_read(save_slides(db, storyboard, body.markdown, current_user.id))


@router.get("/{storyboard_id}/slides/versions", response_model=list[SlideVersionSummary])
async def list_slide_versions(storyboard_id: int, current_user: User = Depends(get_current_user),
                              db: Session = Depends(get_db)):
    """Earlier versions of the slides, newest first."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    deck = get_deck(db, storyboard)
    return [version_summary(v) for v in deck.versions] if deck else []


@router.get("/{storyboard_id}/slides/versions/{version_id}", response_model=SlideVersionDetail)
async def read_slide_version(storyboard_id: int, version_id: int, current_user: User = Depends(get_current_user),
                             db: Session = Depends(get_db)):
    """One earlier version of the slides, in full."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    version = get_version(db, get_deck(db, storyboard), version_id)
    return {**version_summary(version), "markdown": version.markdown}


@router.post("/{storyboard_id}/slides/versions/{version_id}/restore", response_model=SlidesRead)
async def restore_slide_version(storyboard_id: int, version_id: int,
                                current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Put an earlier version back. The deck it replaces is kept as a version too."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    version = get_version(db, get_deck(db, storyboard), version_id)
    return slides_read(save_slides(db, storyboard, version.markdown, current_user.id, keep_version=True))
