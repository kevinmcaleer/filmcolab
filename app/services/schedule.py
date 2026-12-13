"""
Content calendar and schedule (issue #459).

Each stage of a project is due some days before its publish date, by the
owner's schedule template (default: a two week rhythm). A project's due
dates follow its publish date unless they were fixed: when the publish date
changes and the creator keeps the old due dates, they are stored on the
project (`stage_dues`). The calendar shows projects on their publish dates,
embargoes, ideas pencilled into a slot, and slots of the cadence with no
video.
"""
import secrets
from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models import Idea, ScheduleTemplate, Storyboard, StoryboardCollaborator

SCHEDULED_STAGES = ["develop", "script", "storyboard", "build", "rehearse", "shoot", "edit", "publish"]
STAGE_NAMES = {"develop": "Develop", "script": "Script", "storyboard": "Storyboard", "build": "Build", "rehearse": "Rehearse",
               "shoot": "Shoot", "edit": "Edit", "publish": "Publish"}
# The two week rhythm: idea and research, script, build, film, edit, publish
DEFAULT_STAGES = {"develop": 12, "script": 9, "storyboard": 8, "build": 7, "rehearse": 7, "shoot": 6, "edit": 3, "publish": 0}
DEFAULT_CADENCE = 14


def template_of(db: Session, user_id: int) -> ScheduleTemplate:
    """The creator's template, made with the defaults the first time it's asked for (not committed)."""
    template = db.query(ScheduleTemplate).filter(ScheduleTemplate.user_id == user_id).first()
    if template is None:
        template = ScheduleTemplate(user_id=user_id, stages=dict(DEFAULT_STAGES), cadence_days=DEFAULT_CADENCE)
        db.add(template)
        db.flush()
    return template


def stages_of(template: Optional[ScheduleTemplate]) -> Dict[str, int]:
    stages = dict(DEFAULT_STAGES)
    stages.update({k: int(v) for k, v in ((template.stages or {}) if template else {}).items()
                   if k in DEFAULT_STAGES and v is not None})
    return stages


def template_dict(template: ScheduleTemplate) -> dict:
    return {"stages": stages_of(template), "cadence_days": template.cadence_days or DEFAULT_CADENCE,
            "stage_names": STAGE_NAMES, "is_default": stages_of(template) == DEFAULT_STAGES}


def derived_dues(publish_date: Optional[date], stages: Dict[str, int]) -> Dict[str, date]:
    if not publish_date:
        return {}
    return {stage: publish_date - timedelta(days=stages[stage]) for stage in SCHEDULED_STAGES}


def _parse(value) -> Optional[date]:
    try:
        return date.fromisoformat(str(value)[:10])
    except (TypeError, ValueError):
        return None


def effective_dues(storyboard: Storyboard, stages: Dict[str, int]) -> Dict[str, date]:
    """The stored due dates where there are some, else those the template gives for the publish date."""
    dues = derived_dues(storyboard.target_publish_date, stages)
    for stage, value in (storyboard.stage_dues or {}).items():
        when = _parse(value)
        if stage in SCHEDULED_STAGES and when:
            dues[stage] = when
    # The Build stage only on projects that have it (issue #460)
    from app.services.build_stage import has_build_stage
    if not has_build_stage(storyboard):
        dues.pop("build", None)
    return dues


def late_stage(storyboard: Storyboard, dues: Dict[str, date], today: Optional[date] = None) -> Optional[str]:
    """The project's own stage, when its due date has passed."""
    today = today or date.today()
    due = dues.get(storyboard.stage)
    return storyboard.stage if due and due < today and storyboard.stage in SCHEDULED_STAGES else None


def dues_json(dues: Dict[str, date]) -> Dict[str, str]:
    return {stage: when.isoformat() for stage, when in dues.items()}


def change_schedule(storyboard: Storyboard, stages: Dict[str, int], publish_date=..., move_dues: bool = True,
                    dues: Optional[Dict[str, Optional[date]]] = None, embargo_until=..., embargo_note=...) -> None:
    """
    Move the publish date (its due dates move with it, or with
    `move_dues=False` they stay where they were), fix single stages' due
    dates (None goes back to the template), and set or clear the embargo.
    """
    if publish_date is not ...:
        if not move_dues and storyboard.target_publish_date:
            storyboard.stage_dues = dues_json(effective_dues(storyboard, stages))
        elif move_dues:
            storyboard.stage_dues = None
        storyboard.target_publish_date = publish_date
    if dues:
        fixed = dict(storyboard.stage_dues or {})
        for stage, when in dues.items():
            if when is None:
                fixed.pop(stage, None)
            else:
                fixed[stage] = when.isoformat()
        storyboard.stage_dues = fixed or None
    if embargo_until is not ...:
        storyboard.embargo_until = embargo_until
    if embargo_note is not ...:
        storyboard.embargo_note = (embargo_note or "").strip() or None


def schedule_dict(storyboard: Storyboard, stages: Dict[str, int], today: Optional[date] = None) -> dict:
    dues = effective_dues(storyboard, stages)
    return {
        "publish_date": storyboard.target_publish_date, "stage_dues": dues_json(dues),
        "fixed": sorted((storyboard.stage_dues or {}).keys()), "late_stage": late_stage(storyboard, dues, today),
        "embargo_until": storyboard.embargo_until, "embargo_note": storyboard.embargo_note,
    }


# ---- the calendar ----

def _projects(db: Session, user_id: int) -> List[Storyboard]:
    shared = db.query(StoryboardCollaborator.storyboard_id).filter(StoryboardCollaborator.user_id == user_id)
    return db.query(Storyboard).filter(or_(Storyboard.user_id == user_id, Storyboard.id.in_(shared)),
                                       Storyboard.archived_at.is_(None)).all()


def _editable(db: Session, user_id: int) -> set:
    """Projects shared with the user as an editor."""
    rows = db.query(StoryboardCollaborator.storyboard_id, StoryboardCollaborator.role) \
        .filter(StoryboardCollaborator.user_id == user_id).all()
    return {storyboard_id for storyboard_id, role in rows if str(getattr(role, "value", role)).lower() != "viewer"}


def _monday(day: date) -> date:
    return day - timedelta(days=day.weekday())


def calendar(db: Session, user_id: int, start: date, end: date, today: Optional[date] = None) -> dict:
    """Projects published (or embargoed) between start and end, pencilled ideas, and empty slots from today on."""
    today = today or date.today()
    template = template_of(db, user_id)
    cadence = template.cadence_days or DEFAULT_CADENCE
    projects, publish_days = [], []
    stages_by_owner: Dict[int, Dict[str, int]] = {user_id: stages_of(template)}
    editable = _editable(db, user_id)
    for storyboard in _projects(db, user_id):
        embargo_day = storyboard.embargo_until.date() if storyboard.embargo_until else None
        on = storyboard.target_publish_date
        if not ((on and start <= on <= end) or (embargo_day and start <= embargo_day <= end)):
            if on:
                publish_days.append(on)
            continue
        if storyboard.user_id not in stages_by_owner:
            stages_by_owner[storyboard.user_id] = stages_of(
                db.query(ScheduleTemplate).filter(ScheduleTemplate.user_id == storyboard.user_id).first())
        if on:
            publish_days.append(on)
        projects.append({"id": storyboard.id, "title": storyboard.title, "stage": storyboard.stage,
                         "series": storyboard.series, "owned": storyboard.user_id == user_id,
                         "can_edit": storyboard.user_id == user_id or storyboard.id in editable,
                         **schedule_dict(storyboard, stages_by_owner[storyboard.user_id], today)})
    ideas = db.query(Idea).filter(Idea.user_id == user_id, Idea.planned_date.isnot(None),
                                  Idea.planned_date >= start, Idea.planned_date <= end,
                                  Idea.storyboard_id.is_(None)).all()
    planned = [idea.planned_date for idea in ideas]
    slots = []
    first = _monday(max(start, today))
    while first <= end:
        last = first + timedelta(days=cadence - 1)
        taken = any(first <= day <= last for day in publish_days + planned)
        if not taken:
            slots.append({"start": first, "end": min(last, end)})
        first += timedelta(days=cadence)
    projects.sort(key=lambda p: (p["publish_date"] or (p["embargo_until"].date() if p["embargo_until"] else end)))
    return {
        "projects": projects,
        "ideas": [{"id": i.id, "title": i.title, "planned_date": i.planned_date, "rating": i.rating} for i in ideas],
        "empty_slots": slots, "cadence_days": cadence, "start": start, "end": end,
    }


# ---- the calendar feed ----

def feed_token(db: Session, user_id: int, reset: bool = False) -> str:
    template = template_of(db, user_id)
    if reset or not template.feed_token:
        template.feed_token = secrets.token_urlsafe(24)
    db.commit()
    return template.feed_token


def _ics_text(value: str) -> str:
    return (value or "").replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def _event(uid: str, day: date, summary: str, stamp: str, description: str = "") -> List[str]:
    lines = ["BEGIN:VEVENT", f"UID:{uid}@filmcolab", f"DTSTAMP:{stamp}",
             f"DTSTART;VALUE=DATE:{day.strftime('%Y%m%d')}",
             f"DTEND;VALUE=DATE:{(day + timedelta(days=1)).strftime('%Y%m%d')}",
             f"SUMMARY:{_ics_text(summary)}"]
    if description:
        lines.append(f"DESCRIPTION:{_ics_text(description)}")
    return lines + ["END:VEVENT"]


def ics_feed(db: Session, user_id: int, now: Optional[datetime] = None) -> str:
    """Publish dates, embargoes and stage due dates of the creator's own projects, and pencilled ideas."""
    stamp = (now or datetime.now(timezone.utc)).strftime("%Y%m%dT%H%M%SZ")
    stages = stages_of(template_of(db, user_id))
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//FilmColab//Calendar//EN", "CALSCALE:GREGORIAN",
             "X-WR-CALNAME:FilmColab"]
    for storyboard in db.query(Storyboard).filter(Storyboard.user_id == user_id, Storyboard.archived_at.is_(None)):
        if storyboard.target_publish_date:
            lines += _event(f"publish-{storyboard.id}", storyboard.target_publish_date,
                            f"Publish: {storyboard.title}", stamp)
            for stage, when in effective_dues(storyboard, stages).items():
                if stage != "publish":
                    lines += _event(f"due-{storyboard.id}-{stage}", when,
                                    f"{STAGE_NAMES[stage]} due: {storyboard.title}", stamp)
        if storyboard.embargo_until:
            lines += _event(f"embargo-{storyboard.id}", storyboard.embargo_until.date(),
                            f"Embargo lifts: {storyboard.title}", stamp, storyboard.embargo_note or "")
    for idea in db.query(Idea).filter(Idea.user_id == user_id, Idea.planned_date.isnot(None),
                                      Idea.storyboard_id.is_(None)):
        lines += _event(f"idea-{idea.id}", idea.planned_date, f"Idea: {idea.title}", stamp)
    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"
