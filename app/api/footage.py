"""
Footage API (epic #674): the Final Cut panel's Footage tab asks the
person's own AI model what its clips are about. The panel signs in with an
API token, so this takes one; every call spends the caller's own key and
stops at their monthly limit.
"""
from datetime import datetime
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.coach import ai_http_error
from app.api.dependencies import get_current_user
from app.api.storyboards import get_user_storyboard
from app.models import User, get_db
from app.services import ai_gateway, ai_keys, footage_brief, footage_summary

router = APIRouter(tags=["footage"])


class ClipFrame(BaseModel):
    """A small still from a silent clip, taken on the Mac (issue #678)."""
    seconds: float = Field(0, ge=0, le=86400)
    jpeg: str = Field(min_length=1, max_length=footage_brief.MAX_FRAME_BASE64)


class ClipWords(BaseModel):
    """One clip as the panel read it on the Mac: never the video, only what is said in it and a few stills."""
    key: str = Field(min_length=1, max_length=2000)
    name: str = Field("", max_length=1000)
    seconds: float = Field(0, ge=0, le=86400)
    transcript: str = Field("", max_length=footage_brief.MAX_TRANSCRIPT + 100)
    frames: List[ClipFrame] = Field(default_factory=list, max_length=footage_brief.MAX_FRAMES_PER_CLIP)


class BriefRequest(BaseModel):
    clips: List[ClipWords] = Field(min_length=1, max_length=footage_brief.MAX_CLIPS)


def _clips_of(body: BriefRequest) -> List[dict]:
    clips = [clip.model_dump() for clip in body.clips]
    if len({clip["key"] for clip in clips}) != len(clips):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Each clip must be sent once.")
    return clips


@router.post("/storyboards/{storyboard_id}/footage/brief/estimate")
async def brief_estimate(storyboard_id: int, body: BriefRequest, current_user: User = Depends(get_current_user),
                         db: Session = Depends(get_db)):
    """What a brief of these clips is likely to cost, shown before pictures are sent (issue #678)."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    clips = _clips_of(body)
    try:
        return {"connected": True, **footage_brief.estimate(db, storyboard, current_user, clips)}
    except ai_gateway.AiNotConnected:
        return {"connected": False}
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error


@router.post("/storyboards/{storyboard_id}/footage/brief")
async def brief(storyboard_id: int, body: BriefRequest, current_user: User = Depends(get_current_user),
                db: Session = Depends(get_db)):
    """A one-line summary of each clip and the scene it seems to be about, on the caller's key."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    clips = _clips_of(body)
    try:
        done = await footage_brief.brief(db, storyboard, current_user, clips)
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error
    except (ai_gateway.AiNotConnected, ai_gateway.OverMonthlyLimit, ai_gateway.TooManyCalls,
            ai_gateway.ProviderError, ai_keys.KeyUnreadable) as error:
        raise ai_http_error(error) from error
    return {"clips": [answer.as_dict() for answer in done.clips], "model_label": done.model_label,
            "cost_microdollars": done.cost_microdollars}


# --- Coverage for the Edit page (issue #615) --------------------------------

MAX_SUMMARY_SHOTS = 2000


class ShotCoverage(BaseModel):
    """One shot as the panel found it: numbers only."""
    card_id: int
    coverage: Literal["covered", "partly", "not_found"]
    takes: int = Field(0, ge=0, le=10000)
    keeper_seconds: float = Field(0, ge=0, le=86400)


class FootageSummaryIn(BaseModel):
    clip_count: int = Field(0, ge=0, le=100000)
    unsorted_count: int = Field(0, ge=0, le=100000)
    filmed_seconds: float = Field(0, ge=0, le=8640000)
    keeper_seconds: float = Field(0, ge=0, le=8640000)
    shots: List[ShotCoverage] = Field(default_factory=list, max_length=MAX_SUMMARY_SHOTS)


class ShotCoverageOut(BaseModel):
    card_id: int
    title: str
    coverage: str
    takes: int
    keeper_seconds: float


class SceneCoverageOut(BaseModel):
    card_id: int
    title: str
    covered: int
    partly: int
    not_found: int
    takes: int
    keeper_seconds: float
    shots: List[ShotCoverageOut]


class FootageSummaryOut(BaseModel):
    has_summary: bool
    clip_count: int
    unsorted_count: int
    filmed_seconds: float
    keeper_seconds: float
    covered: int
    partly: int
    not_found: int
    updated_at: Optional[datetime] = None
    scenes: List[SceneCoverageOut]


@router.put("/storyboards/{storyboard_id}/footage/summary", response_model=FootageSummaryOut)
async def put_summary(storyboard_id: int, body: FootageSummaryIn, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """
    Store what the Final Cut panel's Footage tab found: each shot's coverage,
    take count and keeper time, plus the totals. Numbers only. Owners and
    editors; the panel calls it with an API token.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    totals = body.model_dump(exclude={"shots"})
    footage_summary.store(db, storyboard, current_user.id, totals, [shot.model_dump() for shot in body.shots])
    return footage_summary.as_response(db, storyboard_id)


@router.get("/storyboards/{storyboard_id}/footage/summary", response_model=FootageSummaryOut)
async def get_summary(storyboard_id: int, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """The project's footage coverage scene by scene, or has_summary false when the panel has sent none."""
    await get_user_storyboard(storyboard_id, current_user, db)
    return footage_summary.as_response(db, storyboard_id)
