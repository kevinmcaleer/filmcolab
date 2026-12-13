"""
Shorts on a cut (issue #442).

Anyone on the project lists a cut's Shorts (``GET /api/cuts/{id}/shorts``)
and downloads them as CSV (``.../shorts.csv``). Owners and editors add one
over a range of frames, move its ends or rename it, and take it away. Guest
reviewers never see them: these are member routes.
"""
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.cuts import find_cut
from app.api.dependencies import get_current_user
from app.models import CutShort, User, get_db
from app.services.cut_shorts import (
    SHORT_LIMIT_SECONDS, TITLE_LIMIT, clamp_range, short_row, shorts_csv, shorts_list, transcript_words,
)

router = APIRouter(tags=["cut shorts"])


class ShortResponse(BaseModel):
    id: int
    title: str
    start_frame: int
    end_frame: int
    in_timecode: str
    out_timecode: str
    seconds: float
    too_long: bool
    text: str = ""


class ShortsResponse(BaseModel):
    limit_seconds: int
    shorts: List[ShortResponse]


class ShortCreate(BaseModel):
    title: str = Field("", max_length=TITLE_LIMIT)
    start_frame: int = Field(..., ge=0)
    end_frame: int = Field(..., ge=0)


class ShortUpdate(BaseModel):
    title: Optional[str] = Field(None, max_length=TITLE_LIMIT)
    start_frame: Optional[int] = Field(None, ge=0)
    end_frame: Optional[int] = Field(None, ge=0)


def listing(db: Session, cut) -> ShortsResponse:
    db.refresh(cut)
    return ShortsResponse(limit_seconds=SHORT_LIMIT_SECONDS, shorts=shorts_list(cut))


def find_short(db: Session, cut, short_id: int) -> CutShort:
    short = db.get(CutShort, short_id)
    if short is None or short.cut_id != cut.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That Short isn't on this cut.")
    return short


@router.get("/cuts/{cut_id}/shorts", response_model=ShortsResponse)
async def list_shorts(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The cut's Shorts in the order they come."""
    return listing(db, await find_cut(cut_id, current_user, db))


@router.get("/cuts/{cut_id}/shorts.csv")
async def shorts_download(cut_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The Shorts as CSV: name, in, out, seconds, over the limit, and what is said."""
    cut = await find_cut(cut_id, current_user, db)
    name = f"{cut.title} Shorts.csv".replace('"', "")
    return Response(content=shorts_csv(shorts_list(cut)), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.post("/cuts/{cut_id}/shorts", response_model=ShortResponse, status_code=status.HTTP_201_CREATED)
async def add_short(cut_id: int, body: ShortCreate, current_user: User = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    """Mark a range of the cut as a Short."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    start, end = clamp_range(cut, body.start_frame, body.end_frame)
    title = body.title.strip() or f"Short {len(cut.shorts) + 1}"
    short = CutShort(cut_id=cut.id, title=title, start_frame=start, end_frame=end, created_by=current_user.id)
    db.add(short)
    db.commit()
    db.refresh(short)
    return short_row(cut, short, transcript_words(cut))


@router.put("/cuts/{cut_id}/shorts/{short_id}", response_model=ShortResponse)
async def change_short(cut_id: int, short_id: int, body: ShortUpdate, current_user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    """Rename a Short or move its ends."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    short = find_short(db, cut, short_id)
    if body.title is not None:
        if not body.title.strip():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="A Short needs a name.")
        short.title = body.title.strip()
    start = short.start_frame if body.start_frame is None else body.start_frame
    end = short.end_frame if body.end_frame is None else body.end_frame
    short.start_frame, short.end_frame = clamp_range(cut, start, end)
    db.commit()
    db.refresh(short)
    return short_row(cut, short, transcript_words(cut))


@router.delete("/cuts/{cut_id}/shorts/{short_id}", response_model=ShortsResponse)
async def remove_short(cut_id: int, short_id: int, current_user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    """Take a Short off the cut."""
    cut = await find_cut(cut_id, current_user, db, require_editor=True)
    db.delete(find_short(db, cut, short_id))
    db.commit()
    return listing(db, cut)
