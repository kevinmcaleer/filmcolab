"""
Workflow steps API (issue #198): the user's step template, and each
project's steps with their status. Anyone with access reads a project's
steps; editors and owners change them.
"""
import logging

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.api.storyboards import get_user_storyboard
from app.api.workflow_schemas import (
    EditChecklistResponse, StepListResponse, StepResponse, StepUpdate, TemplateResponse, TemplateUpdate,
)
from app.models import ProjectStep, ScheduleTemplate, User, WorkflowTemplate, get_db
from app.services import build_stage as build
from app.services import publish_pack
from app.services import quick_notes
from app.services import schedule
from app.services import script_checks as checks
from app.services import workflow_steps as wf
from app.services.edit_checklist import edit_checklist
from app.services.project_documents import PERSON, writer_of

logger = logging.getLogger(__name__)

router = APIRouter(tags=["workflow"])


@router.get("/workflow-template", response_model=TemplateResponse)
async def get_template(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The steps new projects start with: your own template, or the default."""
    template = db.query(WorkflowTemplate).filter(WorkflowTemplate.user_id == current_user.id).first()
    return {"steps": template.steps if template else wf.DEFAULT_STEPS, "is_default": template is None}


@router.put("/workflow-template", response_model=TemplateResponse)
async def save_template(update: TemplateUpdate, current_user: User = Depends(get_current_user),
                        db: Session = Depends(get_db)):
    """
    Save your template. Steps keep their key, and with it what completes them
    and the page they link to; new steps get a key from their name. Projects
    you already have keep their steps.
    """
    known = {step["key"]: step for step in wf.DEFAULT_STEPS + wf.template_steps(current_user.id, db)}
    taken, steps = set(), []
    for step in update.steps:
        if step.key and step.key in known and step.key not in taken:
            key, base = step.key, known[step.key]
        else:
            key, base = wf.step_key(step.name, taken | set(known)), {}
        taken.add(key)
        steps.append({"key": key, "name": step.name, "stage": step.stage, "kind": step.kind,
                      "auto": base.get("auto"), "page": base.get("page")})
    template = db.query(WorkflowTemplate).filter(WorkflowTemplate.user_id == current_user.id).first()
    if template:
        template.steps = steps
    else:
        db.add(WorkflowTemplate(user_id=current_user.id, steps=steps))
    db.commit()
    return {"steps": steps, "is_default": False}


@router.delete("/workflow-template", response_model=TemplateResponse)
async def reset_template(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Go back to the default steps."""
    db.query(WorkflowTemplate).filter(WorkflowTemplate.user_id == current_user.id).delete()
    db.commit()
    return {"steps": wf.DEFAULT_STEPS, "is_default": True}


def step_list(storyboard, db: Session, include_hidden: bool = False, user_id: int = None) -> dict:
    steps = wf.ensure_project_steps(storyboard, db)
    wf.check_auto_steps(storyboard, steps, db)
    db.commit()
    steps = build.ensure_build_steps(storyboard, steps, db)
    has_build = build.has_build_stage(storyboard)
    steps = build.without_build(steps, has_build)
    shown = steps if include_hidden else wf.visible_steps(steps)
    return {
        "steps": [StepResponse.model_validate(step) for step in shown],
        "done": sum(step.status in wf.FINISHED_STATUSES for step in shown),
        "total": len(shown),
        "agent_steps_hidden": len(steps) - len(shown),
        **wf.shot_counts(storyboard.id, db),
        "edit_left": len(edit_checklist(storyboard, user_id, db)),
        "findings_open": checks.open_count(db, storyboard.id),
        "publish_held": checks.publish_held(db, storyboard.id),
        "requirements_missing": publish_pack.requirements_missing(db, storyboard),
        "notes_open": quick_notes.open_script_notes(db, storyboard.id),
        "build_stage": has_build,
        "build_needed_left": build.needed_left(db, storyboard.id) if has_build else 0,
        **stage_schedule(storyboard, db),
    }


def stage_schedule(storyboard, db: Session) -> dict:
    """Each stage's due date and whether the project's stage is late (issue #459)."""
    stages = schedule.stages_of(db.query(ScheduleTemplate).filter(ScheduleTemplate.user_id == storyboard.user_id).first())
    dues = schedule.effective_dues(storyboard, stages)
    return {"stage_dues": schedule.dues_json(dues), "late_stage": schedule.late_stage(storyboard, dues)}


@router.get("/storyboards/{storyboard_id}/steps", response_model=StepListResponse)
async def list_steps(storyboard_id: int, include_hidden: bool = False,
                     current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    The project's workflow steps in order. Steps whose condition already holds
    are completed first. include_hidden adds the agent steps the map hides
    until an agent has run, so an agent can start the first one.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    return step_list(storyboard, db, include_hidden, current_user.id)


@router.get("/storyboards/{storyboard_id}/edit-checklist", response_model=EditChecklistResponse)
async def get_edit_checklist(storyboard_id: int, current_user: User = Depends(get_current_user),
                             db: Session = Depends(get_db)):
    """
    Everything left to do in the edit (issue #436): open notes on the cuts you
    can see, then shots that need a pickup. Each item links to its place.
    """
    storyboard = await get_user_storyboard(storyboard_id, current_user, db)
    items = edit_checklist(storyboard, current_user.id, db)
    return {"items": items, "count": len(items)}


@router.put("/storyboards/{storyboard_id}/steps/{step_id}", response_model=StepResponse)
async def update_step(storyboard_id: int, step_id: int, update: StepUpdate,
                      current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Tick, start, wait on, skip or reopen a step, or set its output link or note (editors and owners)."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    wf.ensure_project_steps(storyboard, db)
    step = db.query(ProjectStep).filter(ProjectStep.id == step_id, ProjectStep.storyboard_id == storyboard_id).first()
    if not step:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Step not found")
    fields = update.model_fields_set
    if update.status in ("running", "done") and step.stage == "publish" and step.kind == "agent" \
            and writer_of(current_user)[1] != PERSON and checks.publish_held(db, storyboard_id):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=checks.HOLD_MESSAGE)
    if update.status is not None:
        wf.set_step_status(step, update.status, wf.actor_name(current_user), current_user.id)
    if "output_url" in fields:
        step.output_url = update.output_url
    if "note" in fields:
        step.note = update.note
    db.commit()
    db.refresh(step)
    logger.info(f"Step {step.id} of storyboard {storyboard_id} is {step.status} (user {current_user.id})")
    return StepResponse.model_validate(step)


@router.post("/storyboards/{storyboard_id}/steps/read-through", status_code=status.HTTP_204_NO_CONTENT)
async def read_through(storyboard_id: int, current_user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    """The teleprompter reached the end of the script: complete the read-through step."""
    storyboard = await get_user_storyboard(storyboard_id, current_user, db, require_editor=True)
    wf.ensure_project_steps(storyboard, db)
    wf.complete_auto_steps(storyboard_id, "read_through", db, f"/storyboards/{storyboard_id}/teleprompter")
    db.commit()
