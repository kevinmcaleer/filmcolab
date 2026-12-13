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

from app.models import Card, CardType, ExportHistory, ProjectStep, PublishedVideo, Storyboard, User, WorkflowTemplate
from app.services.shot_status import nothing_to_film
from app.services.youtube import watch_url

STEP_STATUSES = ("todo", "running", "waiting", "done", "skipped")
OPEN_STATUSES = ("todo", "running", "waiting")
FINISHED_STATUSES = ("done", "skipped")
STEP_KINDS = ("human", "agent")
AUTO_EVENTS = ("read_through", "all_shots_filmed", "fcpxml_exported", "video_linked", "slides_exported")
STEP_PAGES = ("project", "slides", "teleprompter", "shoot", "companion", "videos")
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
    _step("read_through", "Read through on the teleprompter", "rehearse", auto="read_through", page="teleprompter"),
    _step("film", "Film every shot", "shoot", auto="all_shots_filmed", page="shoot"),
    _step("export_fcpxml", "Send the timeline to Final Cut Pro", "edit", auto="fcpxml_exported", page="project"),
    _step("edit", "Edit the video", "edit", page="companion"),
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


def ensure_project_steps(storyboard: Storyboard, db: Session) -> List[ProjectStep]:
    """The project's steps, copied from the owner's template the first time."""
    steps = db.query(ProjectStep).filter(ProjectStep.storyboard_id == storyboard.id).order_by(ProjectStep.position).all()
    if steps:
        return steps
    for position, step in enumerate(template_steps(storyboard.user_id, db)):
        db.add(ProjectStep(storyboard_id=storyboard.id, position=position, key=step["key"], name=step["name"],
                           stage=step["stage"], kind=step.get("kind") or "human", auto=step.get("auto"),
                           page=step.get("page")))
    db.flush()
    from app.services.slide_decks import add_slides_step, get_deck, uses_slides
    if uses_slides(storyboard) or get_deck(db, storyboard) is not None:
        add_slides_step(db, storyboard)
    return db.query(ProjectStep).filter(ProjectStep.storyboard_id == storyboard.id).order_by(ProjectStep.position).all()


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
    """Complete the open steps whose condition already holds: all shots filmed, a video linked, an FCPXML export."""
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
    if "fcpxml_exported" in waiting:
        if db.query(ExportHistory.id).filter(ExportHistory.storyboard_id == storyboard.id,
                                             ExportHistory.export_type == "fcpxml").first():
            complete_auto_steps(storyboard.id, "fcpxml_exported", db)
    if "slides_exported" in waiting:
        if db.query(ExportHistory.id).filter(ExportHistory.storyboard_id == storyboard.id,
                                             ExportHistory.export_type == "keynote").first():
            complete_auto_steps(storyboard.id, "slides_exported", db)


def shot_counts(storyboard_id: int, db: Session) -> dict:
    """How many shots the project has and how many of them are filmed (the stage bar's "Film 6 shots")."""
    statuses = [row[0] for row in db.query(Card.shot_status).filter(
        Card.storyboard_id == storyboard_id, Card.card_type == CardType.SHOT)]
    return {"shots_total": len(statuses), "shots_filmed": sum(nothing_to_film(s) for s in statuses)}


def visible_steps(steps: List[ProjectStep]) -> List[ProjectStep]:
    """Human steps always; agent steps once any agent step has started (no AI connected: none have)."""
    agents_used = any(step.kind == "agent" and step.status != "todo" for step in steps)
    return [step for step in steps if step.kind == "human" or agents_used]
