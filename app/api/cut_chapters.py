"""
Scene chapters on a cut (issue #250).

``GET /api/cuts/{id}/chapters`` lists the project's scenes as chapters on
the cut, for anyone on the project. Owners and editors place a scene's start
with ``PUT /api/cuts/{id}/chapters/{scene id}`` and send it back to the
storyboard's estimate with ``DELETE``. Guest reviewers don't see chapters:
scene names are project data (#237).
"""
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.cuts import find_cut
from app.api.dependencies import get_current_user
from app.models import Card, CardType, CutSceneMarker, User, get_db
from app.services.cut_chapters import cut_chapters

router = APIRouter(tags=["cut chapters"])


class ChapterResponse(BaseModel):
    card_id: int
    title: str
    colour: int
    start_frame: int
    end_frame: int
    placed: bool


class ChapterPlace(BaseModel):
    start_frame: int = Field(..., ge=0)


def chapters_response(db: Session, cut) -> List[ChapterResponse]:
    db.refresh(cut)
    return [ChapterResponse(**vars(chapter)) for chapter in cut_chapters(db, cut)]


def find_scene(db: Session, cut, card_id: int) -> Card:
    scene = db.get(Card, card_id)
    if scene is None or scene.storyboard_id != cut.storyboard_id or scene.card_type != CardType.SCENE:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That scene isn't in this cut's project.")
    return scene


def find_marker(db: Session, cut_id: int, card_id: int) -> Optional[CutSceneMarker]:
    return db.query(CutSceneMarker).filter(CutSceneMarker.cut_id == cut_id, CutSceneMarker.card_id == card_id).first()


@router.get("/cuts/{cut_id}/chapters", response_model=List[ChapterResponse])
async def list_chapters(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The project's scenes as chapters on the cut, in the order they come."""
    cut = await find_cut(cut_id, current_user, db)
    return chapters_response(db, cut)


@router.put("/cuts/{cut_id}/chapters/{card_id}", response_model=List[ChapterResponse])
async def place_chapter(
    cut_id: int,
    card_id: int,
    body: ChapterPlace,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Start a scene at a frame of the cut. Returns every chapter, since others' ends move."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    find_scene(db, cut, card_id)
    if cut.frame_count and body.start_frame >= cut.frame_count:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="That frame is past the end of the cut.")
    marker = find_marker(db, cut.id, card_id) or CutSceneMarker(cut_id=cut.id, card_id=card_id, start_frame=0)
    marker.start_frame = body.start_frame
    db.add(marker)
    db.commit()
    return chapters_response(db, cut)


@router.delete("/cuts/{cut_id}/chapters/{card_id}", response_model=List[ChapterResponse])
async def reset_chapter(cut_id: int, card_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Put a scene back where the storyboard's plan estimates it."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    marker = find_marker(db, cut.id, card_id)
    if marker is not None:
        db.delete(marker)
        db.commit()
    return chapters_response(db, cut)
