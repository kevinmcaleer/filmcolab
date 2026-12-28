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
from app.services import ai_gateway, ai_keys, footage_brief, footage_gaps, footage_story, footage_summary, footage_takes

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


# --- A story drafted from the footage (issue #680) ---------------------------

AI_ERRORS = (ai_gateway.AiNotConnected, ai_gateway.OverMonthlyLimit, ai_gateway.TooManyCalls,
             ai_gateway.ProviderError, ai_keys.KeyUnreadable)


class StoryClip(BaseModel):
    """One clip as the panel knows it: its summary and its words with times, never the video."""
    key: str = Field(min_length=1, max_length=2000)
    name: str = Field("", max_length=1000)
    seconds: float = Field(0, ge=0, le=86400)
    summary: str = Field("", max_length=footage_story.MAX_SUMMARY + 100)
    transcript: str = Field("", max_length=footage_story.MAX_TRANSCRIPT + 100)


class StoryRequest(BaseModel):
    clips: List[StoryClip] = Field(min_length=1, max_length=footage_story.MAX_CLIPS)
    shape: Optional[str] = Field(None, max_length=40)


class StorySelect(BaseModel):
    name: str = Field("", max_length=1000)
    start: float = Field(0, ge=0, le=86400)
    end: float = Field(0, ge=0, le=86400)
    title: str = Field("", max_length=footage_story.MAX_TITLE + 100)
    words: str = Field("", max_length=footage_story.MAX_TEXT + 100)
    why: str = Field("", max_length=400)


class StoryScene(BaseModel):
    title: str = Field("", max_length=footage_story.MAX_TITLE + 100)
    beat: str = Field("", max_length=100)
    purpose: str = Field("", max_length=400)
    selects: List[StorySelect] = Field(min_length=1, max_length=footage_story.MAX_SELECTS)


class StoryApply(BaseModel):
    scenes: List[StoryScene] = Field(min_length=1, max_length=footage_story.MAX_SCENES)
    mode: Literal["append", "replace"] = "append"


def _story_clips(body: StoryRequest) -> List[dict]:
    clips = [clip.model_dump() for clip in body.clips]
    if len({clip["key"] for clip in clips}) != len(clips):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Each clip must be sent once.")
    return clips


@router.get("/footage/story-shapes")
async def story_shapes(current_user: User = Depends(get_current_user)):
    """The story shapes a draft can follow, as the script's Story panel offers them."""
    return {"shapes": footage_story.SHAPES}


@router.post("/storyboards/{storyboard_id}/footage/story/estimate")
async def story_estimate(storyboard_id: int, body: StoryRequest, current_user: User = Depends(get_current_user),
                         db: Session = Depends(get_db)):
    """What drafting a story from these clips is likely to cost. Nothing is spent."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    clips = _story_clips(body)
    try:
        return {"connected": True, **footage_story.estimate(db, storyboard, current_user, clips, body.shape)}
    except ai_gateway.AiNotConnected:
        return {"connected": False}
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error


@router.post("/storyboards/{storyboard_id}/footage/story")
async def story_draft(storyboard_id: int, body: StoryRequest, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """Scenes, beats and selects drafted from the clips on the caller's key. Nothing is written."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    clips = _story_clips(body)
    try:
        done = await footage_story.draft(db, storyboard, current_user, clips, body.shape)
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error
    except AI_ERRORS as error:
        raise ai_http_error(error) from error
    return {"shape": done.shape, "scenes": [scene.as_dict() for scene in done.scenes], "unused": done.unused,
            "model_label": done.model_label, "cost_microdollars": done.cost_microdollars}


@router.post("/storyboards/{storyboard_id}/footage/story/apply")
async def story_apply(storyboard_id: int, body: StoryApply, current_user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    """Writes the scenes the editor kept into the script, keeping the old script as a version."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    scenes = [scene.model_dump() for scene in body.scenes]
    try:
        result = await footage_story.apply(db, storyboard, current_user, scenes, body.mode)
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error
    return {"scenes": result["scenes"], "shots": result["shots"]}


# --- Gaps in the footage, turned into pickup shots (issue #705) --------------

class ShotClips(BaseModel):
    """The clips the panel filed under one shot, by name."""
    card_id: int
    clips: List[str] = Field(default_factory=list, max_length=50)


class GapsRequest(BaseModel):
    clips: List[StoryClip] = Field(min_length=1, max_length=footage_story.MAX_CLIPS)
    shots: List[ShotClips] = Field(default_factory=list, max_length=2000)


class KeptGap(BaseModel):
    scene_id: int
    after_shot_id: Optional[int] = None
    title: str = Field(min_length=1, max_length=footage_story.MAX_TITLE + 100)
    direction: str = Field("", max_length=footage_gaps.MAX_DIRECTION + 20)
    why: str = Field("", max_length=footage_gaps.MAX_WHY + 100)


class KeptGaps(BaseModel):
    gaps: List[KeptGap] = Field(min_length=1, max_length=footage_gaps.MAX_GAPS)


def _gap_clips(body: GapsRequest) -> List[dict]:
    clips = [clip.model_dump() for clip in body.clips]
    if len({clip["key"] for clip in clips}) != len(clips):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Each clip must be sent once.")
    return clips


@router.post("/storyboards/{storyboard_id}/footage/gaps/estimate")
async def gaps_estimate(storyboard_id: int, body: GapsRequest, current_user: User = Depends(get_current_user),
                        db: Session = Depends(get_db)):
    """What a check for gaps would cost. Nothing is spent."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    clips = _gap_clips(body)
    shots = [shot.model_dump() for shot in body.shots]
    try:
        return {"connected": True, **footage_gaps.estimate(db, storyboard, current_user, clips, shots)}
    except ai_gateway.AiNotConnected:
        return {"connected": False}
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error


@router.post("/storyboards/{storyboard_id}/footage/gaps")
async def gaps(storyboard_id: int, body: GapsRequest, current_user: User = Depends(get_current_user),
               db: Session = Depends(get_db)):
    """What still needs filming, on the caller's key. Nothing is written."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    clips = _gap_clips(body)
    shots = [shot.model_dump() for shot in body.shots]
    try:
        found = await footage_gaps.find_gaps(db, storyboard, current_user, clips, shots)
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error
    except AI_ERRORS as error:
        raise ai_http_error(error) from error
    return {"gaps": [gap.as_dict() for gap in found.gaps], "model_label": found.model_label,
            "cost_microdollars": found.cost_microdollars}


@router.post("/storyboards/{storyboard_id}/footage/gaps/pickups")
async def gaps_pickups(storyboard_id: int, body: KeptGaps, current_user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    """The gaps the editor kept, as new pickup shots on the Shoot page."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    # Imported here, as the services do: app.api.cards imports a great deal
    from app.api.cards import check_card_limit
    await check_card_limit(storyboard, current_user, db)
    try:
        added = footage_gaps.add_pickups(db, storyboard, current_user, [gap.model_dump() for gap in body.gaps])
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error
    return {"added": [{"id": card.id, "title": card.title, "scene_id": card.parent_card_id} for card in added]}


# --- The best take by delivery (issue #679) ----------------------------------

class TakeHeard(BaseModel):
    """One take of a line as the Mac heard it."""
    clip: str = Field("", max_length=1000)
    seconds: float = Field(0, ge=0, le=86400)
    rate: float = Field(0, ge=0, le=100)
    words: str = Field("", max_length=footage_takes.MAX_WORDS + 200)


class LineTakes(BaseModel):
    line: str = Field("", max_length=footage_takes.MAX_LINE + 200)
    takes: List[TakeHeard] = Field(min_length=2, max_length=footage_takes.MAX_TAKES)


class TakesRequest(BaseModel):
    lines: List[LineTakes] = Field(min_length=1, max_length=footage_takes.MAX_LINES)


@router.post("/storyboards/{storyboard_id}/footage/best-takes")
async def best_takes(storyboard_id: int, body: TakesRequest, current_user: User = Depends(get_current_user),
                     db: Session = Depends(get_db)):
    """The best take of each line by delivery, on the caller's key. Numbers are 0-based, as sent."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    try:
        found = await footage_takes.best_takes(db, storyboard, current_user, [line.model_dump() for line in body.lines])
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(error)) from error
    except AI_ERRORS as error:
        raise ai_http_error(error) from error
    return {"picks": [pick.as_dict() for pick in found.picks], "model_label": found.model_label,
            "cost_microdollars": found.cost_microdollars}

