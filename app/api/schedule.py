"""
Content calendar and schedule API (issue #459): the calendar, each
creator's schedule template, a project's schedule (publish date, stage due
dates, embargo) and the calendar feed for a calendar app.
"""
import logging
from datetime import date, datetime, timedelta
from typing import Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.storyboards import get_user_storyboard
from app.models import ScheduleTemplate, User, get_db
from app.services import schedule as sched

logger = logging.getLogger(__name__)

router = APIRouter(tags=["calendar"])
feed_router = APIRouter(tags=["calendar"])

MAX_RANGE_DAYS = 400


class TemplateIn(BaseModel):
    stages: Dict[str, int] = Field(default_factory=dict)
    cadence_days: Optional[int] = Field(None, ge=1, le=120)

    @model_validator(mode="after")
    def known_stages(self):
        for stage, days in self.stages.items():
            if stage not in sched.SCHEDULED_STAGES:
                raise ValueError(f"Unknown stage: {stage}")
            if not 0 <= days <= 365:
                raise ValueError("Days before publishing must be 0 to 365")
        return self


class ScheduleIn(BaseModel):
    publish_date: Optional[date] = None
    move_dues: bool = True
    stage_dues: Dict[str, Optional[date]] = Field(default_factory=dict)
    embargo_until: Optional[datetime] = None
    embargo_note: Optional[str] = Field(None, max_length=2000)

    @model_validator(mode="after")
    def known_stages(self):
        for stage in self.stage_dues:
            if stage not in sched.SCHEDULED_STAGES:
                raise ValueError(f"Unknown stage: {stage}")
        return self


@router.get("/calendar")
async def read_calendar(start: Optional[date] = None, end: Optional[date] = None,
                        current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Projects on their publish dates (and embargoes), pencilled ideas and empty slots, start to end."""
    start = start or date.today().replace(day=1)
    end = end or start + timedelta(days=62)
    if end < start or (end - start).days > MAX_RANGE_DAYS:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                            detail=f"Ask for at most {MAX_RANGE_DAYS} days, ending after the start.")
    result = sched.calendar(db, current_user.id, start, end)
    db.commit()
    return result


@router.get("/schedule-template")
async def read_template(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    template = sched.template_of(db, current_user.id)
    db.commit()
    return sched.template_dict(template)


@router.put("/schedule-template")
async def save_template(body: TemplateIn, current_user: User = Depends(get_current_user),
                        db: Session = Depends(get_db)):
    """Days before the publish date each stage is due, and the cadence (14: a video a fortnight)."""
    template = sched.template_of(db, current_user.id)
    template.stages = {**sched.stages_of(template), **body.stages}
    if body.cadence_days:
        template.cadence_days = body.cadence_days
    db.commit()
    return sched.template_dict(template)


@router.delete("/schedule-template")
async def reset_template(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    template = sched.template_of(db, current_user.id)
    template.stages = dict(sched.DEFAULT_STAGES)
    template.cadence_days = sched.DEFAULT_CADENCE
    db.commit()
    return sched.template_dict(template)


def _owner_stages(db: Session, storyboard) -> Dict[str, int]:
    return sched.stages_of(db.query(ScheduleTemplate).filter(ScheduleTemplate.user_id == storyboard.user_id).first())


@router.get("/storyboards/{storyboard_id}/schedule")
async def read_schedule(storyboard_id: int, current_user: User = Depends(get_current_user),
                        db: Session = Depends(get_db)):
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return sched.schedule_dict(storyboard, _owner_stages(db, storyboard))


@router.put("/storyboards/{storyboard_id}/schedule")
async def save_schedule(storyboard_id: int, body: ScheduleIn, current_user: User = Depends(get_current_user),
                        db: Session = Depends(get_db)):
    """
    Move the publish date (the stage due dates move too, unless move_dues is
    false), fix a stage's due date (null goes back to the template), or set
    the embargo. Only the fields sent change.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    sent = body.model_fields_set
    stages = _owner_stages(db, storyboard)
    sched.change_schedule(
        storyboard, stages,
        publish_date=body.publish_date if "publish_date" in sent else ...,
        move_dues=body.move_dues, dues=body.stage_dues if "stage_dues" in sent else None,
        embargo_until=body.embargo_until if "embargo_until" in sent else ...,
        embargo_note=body.embargo_note if "embargo_note" in sent else ...)
    db.commit()
    db.refresh(storyboard)
    logger.info("Schedule of storyboard %s changed by user %s", storyboard_id, current_user.id)
    return sched.schedule_dict(storyboard, stages)


@router.get("/calendar/feed")
async def feed_link(request: Request, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """A private link to your calendar for a calendar app. Anyone with the link can read it."""
    token = sched.feed_token(db, current_user.id)
    return {"url": str(request.base_url).rstrip("/") + f"/calendar/{token}.ics"}


@router.post("/calendar/feed/reset")
async def reset_feed_link(request: Request, current_user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    """A new link; the old one stops working."""
    token = sched.feed_token(db, current_user.id, reset=True)
    return {"url": str(request.base_url).rstrip("/") + f"/calendar/{token}.ics"}


@feed_router.get("/calendar/{token}.ics")
async def calendar_feed(token: str, db: Session = Depends(get_db)):
    """The calendar feed itself: no sign-in, the secret link is the key."""
    template = db.query(ScheduleTemplate).filter(ScheduleTemplate.feed_token == token).first() if token else None
    if template is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No such calendar")
    return Response(sched.ics_feed(db, template.user_id), media_type="text/calendar; charset=utf-8",
                    headers={"Cache-Control": "private, max-age=900"})
