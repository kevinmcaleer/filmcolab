"""
Ideas bank (issue #453): a person's video ideas that are not projects yet,
rated and ranked, each linked to the project it became.
"""
from sqlalchemy import JSON, Boolean, Column, Date, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class Idea(Base):
    """One idea, private to its owner until it becomes a project."""
    __tablename__ = "ideas"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    body = Column(Text, nullable=False, default="", server_default="")
    status = Column(String(12), nullable=False, default="draft", server_default="draft")
    rating = Column(Integer, nullable=True)          # 1 to 5
    priority = Column(String(10), nullable=True)     # high, medium or low
    rank = Column(Integer, nullable=True)            # the creator's own order; lower first
    starred = Column(Boolean, nullable=False, default=False, server_default="false")
    topics = Column(JSON, nullable=True)             # list of topic names
    pillar = Column(String(60), nullable=True)
    audience = Column(String(200), nullable=True)
    difficulty = Column(String(30), nullable=True)
    series = Column(String(100), nullable=True)
    idea_date = Column(Date, nullable=True)
    planned_date = Column(Date, nullable=True)       # pencilled into a calendar slot (issue #459)          # when the idea was had (the vault's `date`)
    # The project it became; NULL until started, and again if that project is deleted
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="SET NULL"), nullable=True, index=True)
    # Where an imported idea came from (issue #461), so a second import can update it
    source_key = Column(String(300), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)

    storyboard = relationship("Storyboard")
