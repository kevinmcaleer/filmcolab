"""
Creative direction API (issue #455): a project's locked creative decisions
and decision log, and your channel profile. Anyone with access reads them;
editors write. An API token (your assistant) can fill in fields and add log
rows, but cannot change or unlock a field a person locked.
"""
import logging
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.storyboards import get_storyboard_role, get_user_storyboard
from app.models import ChannelProfile, CollaborationRole, CreativeDecision, User, get_db
from app.services import creative_direction as cd
from app.services.project_documents import PERSON, writer_of

logger = logging.getLogger(__name__)

router = APIRouter(tags=["creative direction"])

FieldName = Literal["working_title", "ab_title", "title_shortlist", "pillar", "audience", "tone",
                    "mention_limits", "hook", "thumbnail", "notes"]


class DirectionUpdate(BaseModel):
    working_title: Optional[str] = Field(None, max_length=200)
    ab_title: Optional[str] = Field(None, max_length=200)
    title_shortlist: Optional[List[str]] = None
    pillar: Optional[str] = Field(None, max_length=60)
    audience: Optional[str] = Field(None, max_length=200)
    tone: Optional[str] = None
    mention_limits: Optional[str] = None
    hook: Optional[str] = None
    thumbnail: Optional[str] = None
    notes: Optional[str] = None
    lock: List[FieldName] = []
    unlock: List[FieldName] = []


class DecisionCreate(BaseModel):
    decision: str = Field(..., min_length=1, max_length=2000)
    why: Optional[str] = Field(None, max_length=4000)


class ProfileUpdate(BaseModel):
    voice: Optional[str] = None
    pillars: Optional[List[str]] = None
    audiences: Optional[List[str]] = None
    notes: Optional[str] = None


def direction_response(db: Session, storyboard, user: User) -> dict:
    direction = cd.direction_of(db, storyboard)
    role = get_storyboard_role(storyboard, user, db)
    return {
        "fields": cd.fields_of(direction),
        "labels": cd.LABELS,
        "locked": cd.locked_of(direction),
        "defaults": cd.profile_dict(cd.profile_of(db, storyboard.user_id)),
        "decisions": [cd.decision_dict(row) for row in storyboard.creative_decisions],
        "updated_by": direction.updated_by if direction else None,
        "can_edit": role != CollaborationRole.VIEWER,
    }


def clean(value):
    if isinstance(value, list):
        return [item.strip() for item in value if item and item.strip()]
    if isinstance(value, str):
        return value.strip() or None
    return value


@router.get("/storyboards/{storyboard_id}/direction")
async def read_direction(storyboard_id: int, current_user: User = Depends(get_current_user),
                         db: Session = Depends(get_db)):
    """The project's creative direction, which fields are locked, your channel defaults and the decision log."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return direction_response(db, storyboard, current_user)


@router.get("/storyboards/{storyboard_id}/direction/context")
async def read_agent_context(storyboard_id: int, current_user: User = Depends(get_current_user),
                             db: Session = Depends(get_db)):
    """What an agent reads before anything else: the direction with channel defaults filled in, and the log."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return cd.agent_context(db, storyboard)


@router.get("/storyboards/{storyboard_id}/direction.md", response_class=PlainTextResponse)
async def read_direction_markdown(storyboard_id: int, current_user: User = Depends(get_current_user),
                                  db: Session = Depends(get_db)):
    """The creative direction as a markdown note, in the shape of the vault's 00 Creative Direction."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return cd.direction_markdown(storyboard, cd.direction_of(db, storyboard), storyboard.creative_decisions)


@router.put("/storyboards/{storyboard_id}/direction")
async def update_direction(storyboard_id: int, body: DirectionUpdate, current_user: User = Depends(get_current_user),
                           db: Session = Depends(get_db)):
    """
    Change fields (those left out are kept) and lock or unlock them. Locking,
    and choosing a hook or thumbnail, adds a decision log row.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    changes = {name: clean(value) for name, value in body.model_dump(exclude={"lock", "unlock"}).items()
               if name in body.model_fields_set}
    writer, source = writer_of(current_user)
    try:
        cd.change_direction(db, storyboard, changes, writer, source, lock=body.lock, unlock=body.unlock)
    except cd.PeopleOnly:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="Only a person can lock or unlock creative direction.")
    except cd.LockedField as locked:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail=f"Locked by the creator, so it can't be changed: {locked}. Add a decision log row to suggest a change.")
    db.refresh(storyboard)
    return direction_response(db, storyboard, current_user)


@router.post("/storyboards/{storyboard_id}/direction/decisions", status_code=status.HTTP_201_CREATED)
async def add_decision(storyboard_id: int, body: DecisionCreate, current_user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    """Add a row to the decision log, credited to you or your assistant."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    writer, source = writer_of(current_user)
    row = cd.add_decision(db, storyboard, body.decision, body.why, writer, source)
    db.commit()
    db.refresh(row)
    return cd.decision_dict(row)


@router.delete("/storyboards/{storyboard_id}/direction/decisions/{decision_id}",
               status_code=status.HTTP_204_NO_CONTENT)
async def delete_decision(storyboard_id: int, decision_id: int, current_user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    """Take a row out of the log. Only a person can."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    if writer_of(current_user)[1] != PERSON:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only a person can remove a decision.")
    row = db.query(CreativeDecision).filter(CreativeDecision.id == decision_id,
                                            CreativeDecision.storyboard_id == storyboard.id).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Decision not found")
    db.delete(row)
    db.commit()


@router.get("/channel-profile")
async def read_channel_profile(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Your defaults for every project: voice, usual pillars and audiences."""
    return cd.profile_dict(cd.profile_of(db, current_user.id))


@router.put("/channel-profile")
async def save_channel_profile(body: ProfileUpdate, current_user: User = Depends(get_current_user),
                               db: Session = Depends(get_db)):
    profile = cd.profile_of(db, current_user.id)
    if profile is None:
        profile = ChannelProfile(user_id=current_user.id)
        db.add(profile)
    for name in body.model_fields_set:
        setattr(profile, name, clean(getattr(body, name)))
    db.commit()
    return cd.profile_dict(profile)
