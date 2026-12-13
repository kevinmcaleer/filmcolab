"""
The optional Build stage (issue #460), between Storyboard and Rehearse, for
maker videos: electronics, design and 3D printing, code and wiring, with what
the video needs set against what would be nice to have.

A project has it when it says so (`storyboards.build_stage`), or, when it
has not said, when its format is a build video. Without it a project looks
as it always did: its Build steps are left out everywhere.
"""
from typing import List, Optional

from sqlalchemy.orm import Session

from app.models import BuildItem, ProjectStep, Storyboard

MAKER_FORMATS = ("build",)
STAGE = "build"


def has_build_stage(storyboard) -> bool:
    if storyboard.build_stage is not None:
        return bool(storyboard.build_stage)
    return storyboard.video_format in MAKER_FORMATS


def build_steps() -> List[dict]:
    """The Build steps of the default template."""
    from app.services.workflow_steps import DEFAULT_STEPS
    return [dict(step) for step in DEFAULT_STEPS if step["stage"] == STAGE]


def ensure_build_steps(storyboard: Storyboard, steps: List[ProjectStep], db: Session) -> List[ProjectStep]:
    """
    A project that has the stage but no Build steps (made before it existed,
    or from a template without them) gets the default ones, before Rehearse.
    Returns the steps in order.
    """
    if not has_build_stage(storyboard) or any(step.stage == STAGE for step in steps):
        return steps
    new = build_steps()
    at = next((i for i, step in enumerate(steps) if step.stage in ("rehearse", "shoot", "edit", "publish", "learn")),
              len(steps))
    taken = {step.key for step in steps}
    for step in steps[at:]:
        step.position += len(new)
    for offset, step in enumerate(new):
        key = step["key"] if step["key"] not in taken else f"{step['key']}_build"
        db.add(ProjectStep(storyboard_id=storyboard.id, position=(steps[at].position - len(new) if at < len(steps)
                                                                  else len(steps)) + offset,
                           key=key, name=step["name"], stage=STAGE, kind=step["kind"], page=step["page"]))
    db.flush()
    return db.query(ProjectStep).filter(ProjectStep.storyboard_id == storyboard.id).order_by(ProjectStep.position).all()


def without_build(steps: list, has_stage: bool) -> list:
    """The steps a project shows: its Build steps only when it has the stage."""
    return steps if has_stage else [step for step in steps if step.stage != STAGE]


# ---- needed against nice to have ----

def item_dict(item: BuildItem) -> dict:
    return {"id": item.id, "text": item.text, "needed": item.needed, "done": item.done}


def items_of(db: Session, storyboard_id: int) -> List[BuildItem]:
    return db.query(BuildItem).filter(BuildItem.storyboard_id == storyboard_id) \
        .order_by(BuildItem.needed.desc(), BuildItem.position, BuildItem.id).all()


def add_item(db: Session, storyboard: Storyboard, text: str, needed: bool) -> BuildItem:
    last = db.query(BuildItem.position).filter(BuildItem.storyboard_id == storyboard.id) \
        .order_by(BuildItem.position.desc()).first()
    item = BuildItem(storyboard_id=storyboard.id, text=" ".join(text.split())[:300], needed=needed, done=False,
                     position=(last.position + 1) if last else 0)
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


def needed_left(db: Session, storyboard_id: int) -> int:
    """Things the video needs that are not done yet: the Build stage's count."""
    return db.query(BuildItem).filter(BuildItem.storyboard_id == storyboard_id, BuildItem.needed.is_(True),
                                      BuildItem.done.is_(False)).count()


def change_item(item: BuildItem, text: Optional[str] = None, needed: Optional[bool] = None,
                done: Optional[bool] = None) -> None:
    if text is not None and text.strip():
        item.text = " ".join(text.split())[:300]
    if needed is not None:
        item.needed = needed
    if done is not None:
        item.done = done
