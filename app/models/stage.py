"""
Project stage changes (issue #197): each move of a project from one workflow
stage to another, with who and when, so time spent in each stage can be shown.
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class ProjectStageChange(Base):
    """A project moved from one stage to another."""
    __tablename__ = "project_stage_changes"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    from_stage = Column(String(20), nullable=True)
    to_stage = Column(String(20), nullable=False)
    changed_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    changed_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    storyboard = relationship("Storyboard", back_populates="stage_changes")
