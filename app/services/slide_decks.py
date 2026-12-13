"""
A project's slides (epic #451, issue #445).

The deck is slide markdown in the format pykeynote reads: slides split by a
line of ---, a # title, a ## subtitle, bullets, images, presenter notes after
a line of ???, and settings in HTML comments. It is stored exactly as typed.
Saves keep versions the way the script does (#300): the deck as it was is
kept when the last version is more than VERSION_GAP old, newest VERSION_LIMIT.

A project gets a Slides step in its workflow when it first has slides, or
from the start when its format is one that uses slides.
"""
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy.orm import Session

from app.models import ProjectStep, SlideDeck, SlideDeckVersion, Storyboard
from app.services.script_versions import VERSION_GAP, VERSION_LIMIT, _aware

# Formats whose videos usually have slides (issue #196): the Slides step is on from the start
SLIDE_FORMATS = ("tutorial", "explainer")

# Done by itself when the slides are first downloaded for Keynote (issue #448)
SLIDES_STEP = {"key": "make_slides", "name": "Make the slides", "stage": "slides", "kind": "human",
               "auto": "slides_exported", "page": "slides"}

# The stages that come before Slides: the step goes after their steps
STAGES_BEFORE_SLIDES = ("develop", "script", "storyboard")


def get_deck(db: Session, storyboard: Storyboard) -> Optional[SlideDeck]:
    return db.query(SlideDeck).filter(SlideDeck.storyboard_id == storyboard.id).first()


def count_slides(markdown: str) -> int:
    """How many slides the markdown holds: blocks between --- lines with anything in them."""
    count, has_text, in_fence = 0, False, False
    for line in (markdown or "").splitlines() + ["---"]:
        stripped = line.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
        if stripped == "---" and not in_fence:
            count += has_text
            has_text = False
        elif stripped:
            has_text = True
    return count


def save_slides(db: Session, storyboard: Storyboard, markdown: str, user_id: Optional[int],
                now: Optional[datetime] = None, keep_version: bool = False) -> SlideDeck:
    """
    Store `markdown` as the project's slides, keeping the deck it replaces as a
    version (always with `keep_version`, as when a version is restored). The
    first save adds the Slides step to the workflow. Commits.
    """
    now = now or datetime.now(timezone.utc)
    deck = get_deck(db, storyboard)
    if deck is None:
        deck = SlideDeck(storyboard_id=storyboard.id, markdown=markdown, saved_by=user_id, saved_at=now)
        db.add(deck)
        db.flush()
        add_slides_step(db, storyboard)
        db.commit()
        return deck
    if deck.markdown != markdown and deck.markdown.strip():
        latest = db.query(SlideDeckVersion).filter(SlideDeckVersion.deck_id == deck.id) \
            .order_by(SlideDeckVersion.created_at.desc(), SlideDeckVersion.id.desc()).first()
        if keep_version or latest is None or now - _aware(latest.created_at) > VERSION_GAP:
            db.add(SlideDeckVersion(deck_id=deck.id, markdown=deck.markdown, user_id=deck.saved_by, created_at=now))
            db.flush()
            _drop_old_versions(db, deck.id)
    deck.markdown = markdown
    deck.saved_by = user_id
    deck.saved_at = now
    db.commit()
    return deck


def _drop_old_versions(db: Session, deck_id: int) -> None:
    old = db.query(SlideDeckVersion.id).filter(SlideDeckVersion.deck_id == deck_id) \
        .order_by(SlideDeckVersion.created_at.desc(), SlideDeckVersion.id.desc()).offset(VERSION_LIMIT).all()
    if old:
        db.query(SlideDeckVersion).filter(SlideDeckVersion.id.in_([row.id for row in old])) \
            .delete(synchronize_session=False)


def uses_slides(storyboard: Storyboard) -> bool:
    """Whether the project's Slides step is on from the start: its format usually has slides."""
    return storyboard.video_format in SLIDE_FORMATS


def add_slides_step(db: Session, storyboard: Storyboard) -> Optional[ProjectStep]:
    """
    Put the Slides step into a project's workflow, after its storyboard steps,
    unless it has one. Projects whose steps are not yet copied get it when they are.
    """
    steps = db.query(ProjectStep).filter(ProjectStep.storyboard_id == storyboard.id) \
        .order_by(ProjectStep.position).all()
    if not steps or any(step.stage == "slides" for step in steps):
        return None
    position = 0
    for step in steps:
        if step.stage in STAGES_BEFORE_SLIDES:
            position = step.position + 1
    for step in steps:
        if step.position >= position:
            step.position += 1
    step = ProjectStep(storyboard_id=storyboard.id, position=position, **SLIDES_STEP)
    db.add(step)
    db.flush()
    return step
