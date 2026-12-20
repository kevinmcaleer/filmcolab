"""
Schemas for workflow templates and project steps (issue #198).
"""
from datetime import datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field, field_validator

from app.services.workflow_steps import MAX_TEMPLATE_STEPS

StepStatus = Literal["todo", "running", "waiting", "done", "skipped"]
StepKind = Literal["human", "agent"]
# A step's stage: a project stage, or Slides, an optional stage of its own between
# Storyboard and Rehearse that only projects with slides show (issue #445)
StepStage = Literal["develop", "script", "storyboard", "slides", "rehearse", "shoot", "edit", "publish", "learn"]


def clean_name(value: str) -> str:
    value = " ".join(str(value).split())
    if not value:
        raise ValueError("Give the step a name")
    return value


class TemplateStep(BaseModel):
    """A step in a template. A step without a key is new; a key from the template keeps its auto and page."""
    key: Optional[str] = Field(None, max_length=40)
    name: str = Field(..., max_length=120)
    stage: StepStage
    kind: StepKind = "human"

    @field_validator("name")
    @classmethod
    def name_given(cls, value):
        return clean_name(value)


class TemplateUpdate(BaseModel):
    """The whole template, in order."""
    steps: List[TemplateStep] = Field(..., min_length=1, max_length=MAX_TEMPLATE_STEPS)


class TemplateStepResponse(BaseModel):
    key: str
    name: str
    stage: str
    kind: str
    auto: Optional[str] = None
    page: Optional[str] = None


class TemplateResponse(BaseModel):
    steps: List[TemplateStepResponse]
    is_default: bool


class StepUpdate(BaseModel):
    """Change a step's status, output link or note. A null link or note clears it."""
    status: Optional[StepStatus] = None
    output_url: Optional[str] = Field(None, max_length=500)
    note: Optional[str] = Field(None, max_length=2000)

    @field_validator("output_url", "note", mode="before")
    @classmethod
    def blank_is_none(cls, value):
        if isinstance(value, str):
            value = value.strip()
        return value or None

    @field_validator("output_url")
    @classmethod
    def link_kind(cls, value):
        if value and not (value.startswith("https://") or (value.startswith("/") and not value.startswith("//"))):
            raise ValueError("The link must start with https:// or be a FilmColab page such as /storyboards/1")
        return value


class StepResponse(BaseModel):
    id: int
    key: str
    name: str
    stage: str
    kind: str
    auto: Optional[str] = None
    page: Optional[str] = None
    status: str
    done_by: Optional[str] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    output_url: Optional[str] = None
    note: Optional[str] = None

    class Config:
        from_attributes = True


class StepListResponse(BaseModel):
    steps: List[StepResponse]
    done: int  # finished (done or skipped) among the steps shown
    total: int
    agent_steps_hidden: int  # agent steps left out because no agent has run yet
    shots_total: int = 0  # shot cards in the project, for "Film 6 shots" in the stage bar
    shots_filmed: int = 0  # of those, filmed or edited
    edit_left: int = 0  # items on the Edit checklist (#436), for the count beside Edit
    findings_open: int = 0  # review notes and fact checks still to deal with (issue #457)
    publish_held: bool = False  # the impact score says revise and nobody has let it through
    requirements_missing: int = 0  # required mentions missing from a written pack document (issue #458)
    build_stage: bool = False  # the project has the optional Build stage (issue #460)
    build_needed_left: int = 0  # things the video needs from the build, not done yet
    notes_open: int = 0  # quick notes for the script not yet placed or ticked (issue #456)
    stage_dues: Dict[str, str] = {}  # each stage's due date, ISO (issue #459)
    late_stage: Optional[str] = None  # the project's own stage, when its due date has passed


class EditChecklistItem(BaseModel):
    kind: Literal["note", "pickup", "footage"]
    id: int  # the note's or the shot card's id
    label: str
    detail: str
    url: str


class EditChecklistResponse(BaseModel):
    items: List[EditChecklistItem]
    count: int
