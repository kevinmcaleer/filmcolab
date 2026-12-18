"""
Footage API (epic #674): the Final Cut panel's Footage tab asks the
person's own AI model what its clips are about. The panel signs in with an
API token, so this takes one; every call spends the caller's own key and
stops at their monthly limit.
"""
from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.coach import ai_http_error
from app.api.dependencies import get_current_user
from app.api.storyboards import get_user_storyboard
from app.models import User, get_db
from app.services import ai_gateway, ai_keys, footage_brief

router = APIRouter(tags=["footage"])


class ClipWords(BaseModel):
    """One clip as the panel read it on the Mac: never the video, only what is said in it."""
    key: str = Field(min_length=1, max_length=2000)
    name: str = Field("", max_length=1000)
    seconds: float = Field(0, ge=0, le=86400)
    transcript: str = Field("", max_length=footage_brief.MAX_TRANSCRIPT + 100)


class BriefRequest(BaseModel):
    clips: List[ClipWords] = Field(min_length=1, max_length=footage_brief.MAX_CLIPS)


@router.post("/storyboards/{storyboard_id}/footage/brief")
async def brief(storyboard_id: int, body: BriefRequest, current_user: User = Depends(get_current_user),
                db: Session = Depends(get_db)):
    """A one-line summary of each clip and the scene it seems to be about, on the caller's key."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    clips = [clip.model_dump() for clip in body.clips]
    if len({clip["key"] for clip in clips}) != len(clips):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Each clip must be sent once.")
    try:
        done = await footage_brief.brief(db, storyboard, current_user, clips)
    except (ai_gateway.AiNotConnected, ai_gateway.OverMonthlyLimit, ai_gateway.TooManyCalls,
            ai_gateway.ProviderError, ai_keys.KeyUnreadable) as error:
        raise ai_http_error(error) from error
    return {"clips": [answer.as_dict() for answer in done.clips], "model_label": done.model_label,
            "cost_microdollars": done.cost_microdollars}
