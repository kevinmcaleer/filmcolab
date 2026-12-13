"""
Frames from a cut (issue #443).

Anyone on the project can ask which shot a frame falls in and download a
full-size frame (a starting point for the YouTube thumbnail). Owners and
editors put a frame on a shot as its own picture, which never replaces one
already there unless ``replace`` is set, and fill every shot that has none
from the cut's placed scenes after looking at the list.
"""
import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.card_schemas import CardResponse
from app.api.cuts import find_cut
from app.api.dependencies import get_current_user
from app.api.pictures import _tell_others
from app.models import Card, User, get_db
from app.services.card_pictures import PictureError
from app.services.cut_frames import FrameError, fill_plan, fill_shots, grab_frame, put_frame_on_shot, shot_at

logger = logging.getLogger(__name__)

router = APIRouter(tags=["cut frames"])


class ShotAtResponse(BaseModel):
    card_id: int
    title: str
    scene_title: str
    has_picture: bool
    start_frame: int
    end_frame: int
    placed: bool


class FrameToShot(BaseModel):
    replace: bool = False


class FillRequest(BaseModel):
    card_ids: Optional[List[int]] = None


class FillResponse(BaseModel):
    filled: List[int]
    failed: List[int]


def span_response(span) -> ShotAtResponse:
    return ShotAtResponse(card_id=span.card_id, title=span.title, scene_title=span.scene_title,
                          has_picture=span.has_picture, start_frame=span.start_frame, end_frame=span.end_frame,
                          placed=span.placed)


def frame_failed(exc: Exception) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))


@router.get("/cuts/{cut_id}/shot-at", response_model=Optional[ShotAtResponse])
async def get_shot_at(cut_id: int, frame: int, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """The shot a frame of the cut falls in, or null."""
    cut = await find_cut(cut_id, current_user, db)
    span = shot_at(db, cut, frame)
    return span_response(span) if span else None


@router.get("/cuts/{cut_id}/frames/{frame}.jpg")
async def download_frame(cut_id: int, frame: int, current_user: User = Depends(get_current_user),
                         db: Session = Depends(get_db)):
    """One frame of the cut at full size, as a JPEG to download."""
    cut = await find_cut(cut_id, current_user, db)
    try:
        data = grab_frame(cut, frame)
    except FrameError as exc:
        raise frame_failed(exc)
    name = f"{cut.title} frame {frame}.jpg".replace('"', "")
    return Response(content=data, media_type="image/jpeg",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.post("/cuts/{cut_id}/frames/{frame}/shot", response_model=CardResponse)
async def frame_to_shot(cut_id: int, frame: int, body: FrameToShot, current_user: User = Depends(get_current_user),
                        db: Session = Depends(get_db)):
    """Make the frame the picture of the shot it falls in."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    span = shot_at(db, cut, frame)
    if span is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No shot falls at that frame.")
    card = db.get(Card, span.card_id)
    if card.picture_key and not body.replace:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail=f'"{card.title}" already has its own picture.')
    try:
        put_frame_on_shot(db, cut, card, frame)
    except (FrameError, PictureError) as exc:
        raise frame_failed(exc)
    db.commit()
    db.refresh(card)
    logger.info("Frame %s of cut %s put on card %s", frame, cut.id, card.id)
    return await _tell_others(card, current_user)


@router.get("/cuts/{cut_id}/fill-pictures", response_model=List[ShotAtResponse])
async def preview_fill(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The shots that would get a picture: no picture of their own, in a scene placed on the cut."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    return [span_response(span) for span in fill_plan(db, cut)]


@router.post("/cuts/{cut_id}/fill-pictures", response_model=FillResponse)
async def fill_pictures(cut_id: int, body: FillRequest, current_user: User = Depends(get_current_user),
                        db: Session = Depends(get_db)):
    """Give each listed shot (or every one in the preview) the middle frame of its part of the cut."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    filled, failed = fill_shots(db, cut, body.card_ids)
    for card_id in filled:
        await _tell_others(db.get(Card, card_id), current_user)
    return FillResponse(filled=filled, failed=failed)
