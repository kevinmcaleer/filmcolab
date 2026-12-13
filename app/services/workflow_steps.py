"""
Workflow steps (issue #198): the default template, copying a template into a
project, and the steps that complete themselves.

A template step is a dict: key (unique in the template), name, stage (one of
STAGES), kind ("human" or "agent"), and optionally auto (an AUTO_EVENTS
event that completes it) and page (the FilmColab page it happens on).
"""
import re
from datetime import datetime, timezone
from typing import List, Optional

from sqlalchemy.orm import Session

from app.models import (Card, CardType, Cut, CutStatus, ExportHistory, ProjectStep, PublishedVideo, ReviewLink,
                        Storyboard, User, VideoNote, WorkflowTemplate)
from app.services.shot_status import nothing_to_film
from app.services.youtube import watch_url

STEP_STATUSES = ("todo", "running", "waiting", "done", "skipped")
OPEN_STATUSES = ("todo", "running", "waiting")
FINISHED_STATUSES = ("done", "skipped")
STEP_KINDS = ("human", "agent")
AUTO_EVENTS = ("read_through", "all_shots_filmed", "fcpxml_exported", "video_linked",
               "cut_uploaded", "cut_shared", "cut_notes_done", "slides_exported")
STEP_PAGES = ("project", "slides", "teleprompter", "shoot", "companion", "edit", "videos", "build")
# Edit steps that a cut ticks (issue #437); the client ones join a project once it has a review link
CUT_EVENTS = ("cut_uploaded", "cut_shared", "cut_notes_done")
CLIENT_EVENTS = ("cut_shared", "cut_notes_done")
AUTO_DONE_BY = "FilmColab"
MAX_TEMPLATE_STEPS = 60


def _step(key, name, stage, kind="human", auto=None, page=None):
    return {"key": key, "name": name, "stage": stage, "kind": kind, "auto": auto, "page": page}


# The agent steps follow the dagney pipeline (research to newsletter); the
# human steps are what the presenter does between the script and the results.
DEFAULT_STEPS = [
    _step("research", "Research the topic", "develop", "agent"),
    _step("outline", "Outline the video", "develop", "agent"),
    _step("draft_script", "Draft the script", "script", "agent"),
    _step("finish_script", "Finish the script", "script", page="project"),
    _step("check_shots", "Check the shots and timing", "storyboard", page="project"),
    # The optional Build stage (issue #460): shown only on projects that have it
    _step("electronics", "Build the electronics", "build", page="build"),
    _step("print", "Design and 3D print the parts", "build", page="build"),
    _step("code", "Write the code", "build", page="build"),
    _step("wire_up", "Wire it up", "build", page="build"),
    _step("test", "Test it", "build", page="build"),
    _step("read_through", "Read through on the teleprompter", "rehearse", auto="read_through", page="teleprompter"),
    _step("film", "Film every shot", "shoot", auto="all_shots_filmed", page="shoot"),
    _step("export_fcpxml", "Send the timeline to Final Cut Pro", "edit", auto="fcpxml_exported", page="edit"),
    _step("edit", "Edit the video and upload a cut", "edit", auto="cut_uploaded", page="edit"),
    _step("share_cut", "Send the cut for review", "edit", auto="cut_shared", page="edit"),
    _step("review_notes", "Work through the review notes", "edit", auto="cut_notes_done", page="edit"),
    _step("titles", "Suggest titles", "publish", "agent"),
    _step("youtube_thumbnail", "Make the YouTube thumbnail", "publish", "agent"),
    _step("description", "Write the description", "publish", "agent"),
    _step("upload", "Upload to YouTube", "publish", auto="video_linked", page="videos"),
    _step("blog_post", "Write the blog post", "publish", "agent"),
    _step("social_posts", "Write the social posts", "publish", "agent"),
    _step("newsletter", "Write the newsletter", "publish", "agent"),
    _step("review_results", "Review how the video did", "learn", page="videos"),
]


def step_key(name: str, taken: set) -> str:
    """A key for a new step from its name: lower_snake, unique in the template."""
    base = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:32] or "step"
    key, n = base, 2
    while key in taken:
        key = f"{base}_{n}"
        n += 1
    return key


def template_steps(user_id: int, db: Session) -> List[dict]:
    """The user's own template, or the default when they have none."""
    template = db.query(WorkflowTemplate).filter(WorkflowTemplate.user_id == user_id).first()
    return [dict(step) for step in (template.steps if template else DEFAULT_STEPS)]


def _ordered_steps(storyboard_id: int, db: Session) -> List[ProjectStep]:
    return db.query(ProjectStep).filter(ProjectStep.storyboard_id == storyboard_id).order_by(ProjectStep.position).all()


def has_review_link(storyboard_id: int, db: Session) -> bool:
    """Whether any cut of the project has been shared with a client."""
    return db.query(ReviewLink.id).join(Cut).filter(Cut.storyboard_id == storyboard_id).first() is not None


def _new_step(storyboard_id: int, position: int, step: dict) -> ProjectStep:
    return ProjectStep(storyboard_id=storyboard_id, position=position, key=step["key"], name=step["name"],
                       stage=step["stage"], kind=step.get("kind") or "human", auto=step.get("auto"),
                       page=step.get("page"))


def missing_cut_steps(storyboard: Storyboard, steps: List[ProjectStep], db: Session) -> List[dict]:
    """The owner's cut steps (issue #437) the project lacks; client ones only once a cut has a review link."""
    have = {step.auto for step in steps} | {step.key for step in steps}
    wanted = [step for step in template_steps(storyboard.user_id, db)
              if step.get("auto") in CUT_EVENTS and step["auto"] not in have and step["key"] not in have]
    if any(step["auto"] in CLIENT_EVENTS for step in wanted) and not has_review_link(storyboard.id, db):
        wanted = [step for step in wanted if step["auto"] not in CLIENT_EVENTS]
    return wanted


def link_cut_events(storyboard: Storyboard, steps: List[ProjectStep], db: Session) -> None:
    """An older project's "Edit the video" step learns that an uploaded cut ticks it, keeping its status."""
    template = {step["key"]: step for step in template_steps(storyboard.user_id, db) if step.get("auto") in CUT_EVENTS}
    taken = {step.auto for step in steps}
    for step in steps:
        event = template.get(step.key, {}).get("auto")
        if step.auto is None and event and event not in taken:
            step.auto = event
            step.page = template[step.key].get("page") or step.page
            taken.add(event)


def add_cut_steps(storyboard: Storyboard, steps: List[ProjectStep], db: Session) -> List[ProjectStep]:
    """Put missing cut steps after the project's last Edit step, keeping every tick already made."""
    link_cut_events(storyboard, steps, db)
    wanted = missing_cut_steps(storyboard, steps, db)
    if not wanted:
        return steps
    edit_positions = [step.position for step in steps if step.stage == "edit"]
    after = max(edit_positions) if edit_positions else max((step.position for step in steps), default=-1)
    for step in steps:
        if step.position > after:
            step.position += len(wanted)
    for offset, step in enumerate(wanted, start=1):
        db.add(_new_step(storyboard.id, after + offset, step))
    db.flush()
    return _ordered_steps(storyboard.id, db)


def ensure_project_steps(storyboard: Storyboard, db: Session) -> List[ProjectStep]:
    """The project's steps, copied from the owner's template the first time, with any cut steps it lacks."""
    steps = _ordered_steps(storyboard.id, db)
    if not steps:
        position = 0
        for step in template_steps(storyboard.user_id, db):
            if step.get("auto") in CLIENT_EVENTS:
                continue  # add_cut_steps puts them in once the project has a review link
            db.add(_new_step(storyboard.id, position, step))
            position += 1
        db.flush()
        from app.services.slide_decks import add_slides_step, get_deck, uses_slides
        if uses_slides(storyboard) or get_deck(db, storyboard) is not None:
            add_slides_step(db, storyboard)
        steps = _ordered_steps(storyboard.id, db)
    return add_cut_steps(storyboard, steps, db)


def actor_name(user: User) -> str:
    """Who to credit on the map: an API token's name when the request used one, else the username."""
    return getattr(user, "api_token_name", None) or user.username


def set_step_status(step: ProjectStep, status: str, done_by: Optional[str] = None,
                    user_id: Optional[int] = None) -> None:
    """Change a step's status, keeping who and when in step with it."""
    now = datetime.now(timezone.utc)
    if status == step.status:
        return
    step.status = status
    if status == "running":
        step.started_at = step.started_at or now
    if status in FINISHED_STATUSES:
        step.completed_at = now
        step.done_by = done_by
        step.done_by_user_id = user_id
    else:
        step.completed_at = None
        step.done_by = None
        step.done_by_user_id = None
        if status == "todo":
            step.started_at = None


def complete_auto_steps(storyboard_id: int, event: str, db: Session, output_url: Optional[str] = None) -> int:
    """Mark the open steps that `event` completes as done by FilmColab. Returns how many changed."""
    steps = db.query(ProjectStep).filter(
        ProjectStep.storyboard_id == storyboard_id, ProjectStep.auto == event,
        ProjectStep.status.in_(OPEN_STATUSES),
    ).all()
    for step in steps:
        set_step_status(step, "done", AUTO_DONE_BY)
        if output_url and not step.output_url:
            step.output_url = output_url
    return len(steps)


def check_auto_steps(storyboard: Storyboard, steps: List[ProjectStep], db: Session) -> None:
    """Complete the open steps whose condition already holds: all shots filmed, a video linked, an FCPXML export, a cut."""
    waiting = {step.auto for step in steps if step.auto and step.status in OPEN_STATUSES}
    if not waiting:
        return
    if "all_shots_filmed" in waiting:
        statuses = [row[0] for row in db.query(Card.shot_status).filter(
            Card.storyboard_id == storyboard.id, Card.card_type == CardType.SHOT)]
        if statuses and all(nothing_to_film(s) for s in statuses):
            complete_auto_steps(storyboard.id, "all_shots_filmed", db, f"/storyboards/{storyboard.id}/shoot")
    if "video_linked" in waiting:
        video = db.query(PublishedVideo).filter(PublishedVideo.storyboard_id == storyboard.id).order_by(
            PublishedVideo.is_main.desc(), PublishedVideo.id).first()
        if video:
            complete_auto_steps(storyboard.id, "video_linked", db, watch_url(video.video_id, video.kind))
    check_cut_steps(storyboard.id, waiting, db)
    if "fcpxml_exported" in waiting:
        if db.query(ExportHistory.id).filter(ExportHistory.storyboard_id == storyboard.id,
                                             ExportHistory.export_type == "fcpxml").first():
            complete_auto_steps(storyboard.id, "fcpxml_exported", db)
    if "slides_exported" in waiting:
        if db.query(ExportHistory.id).filter(ExportHistory.storyboard_id == storyboard.id,
                                             ExportHistory.export_type == "keynote").first():
            complete_auto_steps(storyboard.id, "slides_exported", db)


def newest_ready_cut(storyboard_id: int, db: Session) -> Optional[Cut]:
    return db.query(Cut).filter(Cut.storyboard_id == storyboard_id, Cut.status == CutStatus.READY).order_by(
        Cut.created_at.desc(), Cut.id.desc()).first()


def notes_done(cut: Cut, db: Session) -> bool:
    """A cut has had notes and every thread on it is done or set aside."""
    threads = db.query(VideoNote.resolution).filter(VideoNote.cut_id == cut.id, VideoNote.parent_id.is_(None)).all()
    return bool(threads) and all(resolution is not None for (resolution,) in threads)


def check_cut_steps(storyboard_id: int, waiting: set, db: Session) -> None:
    """Tick the cut steps (issue #437): a playable cut, a review link, its notes all worked through."""
    if not waiting & set(CUT_EVENTS):
        return
    cut = newest_ready_cut(storyboard_id, db)
    if cut is None:
        return
    url = f"/cuts/{cut.id}"
    if "cut_uploaded" in waiting:
        complete_auto_steps(storyboard_id, "cut_uploaded", db, url)
    if "cut_shared" in waiting and has_review_link(storyboard_id, db):
        complete_auto_steps(storyboard_id, "cut_shared", db, url)
    if "cut_notes_done" in waiting and notes_done(cut, db):
        complete_auto_steps(storyboard_id, "cut_notes_done", db, url)


def shot_counts(storyboard_id: int, db: Session) -> dict:
    """How many shots the project has and how many of them are filmed (the stage bar's "Film 6 shots")."""
    statuses = [row[0] for row in db.query(Card.shot_status).filter(
        Card.storyboard_id == storyboard_id, Card.card_type == CardType.SHOT)]
    return {"shots_total": len(statuses), "shots_filmed": sum(nothing_to_film(s) for s in statuses)}


def visible_steps(steps: List[ProjectStep]) -> List[ProjectStep]:
    """Human steps always; agent steps once any agent step has started (no AI connected: none have)."""
    agents_used = any(step.kind == "agent" and step.status != "todo" for step in steps)
    return [step for step in steps if step.kind == "human" or agents_used]
