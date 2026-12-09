"""
Workflow steps (issue #198): the steps that take a video from idea to
published, agent and human, per project, copied from the owner's template
when the project starts so later template edits leave it alone.
"""
from sqlalchemy import JSON, Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class WorkflowTemplate(Base):
    """A user's own list of workflow steps; users without one get the default."""
    __tablename__ = "workflow_templates"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True)
    # [{key, name, stage, kind, auto, page}], in order: see app/services/workflow_steps.py
    steps = Column(JSON, nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class ProjectStep(Base):
    """One step of one project's workflow, with its status and what it produced."""
    __tablename__ = "project_steps"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    position = Column(Integer, nullable=False)
    key = Column(String(40), nullable=False)
    name = Column(String(120), nullable=False)
    stage = Column(String(20), nullable=False)
    kind = Column(String(10), nullable=False, default="human", server_default="human")  # human or agent
    auto = Column(String(30), nullable=True)   # an event that completes the step by itself
    page = Column(String(20), nullable=True)   # the FilmColab page the step happens on
    status = Column(String(10), nullable=False, default="todo", server_default="todo")
    done_by = Column(String(120), nullable=True)  # a person's name, an API token's name or "FilmColab"
    done_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    started_at = Column(DateTime(timezone=True), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    output_url = Column(String(500), nullable=True)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    storyboard = relationship("Storyboard", back_populates="workflow_steps")
