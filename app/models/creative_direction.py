"""
Creative direction (issue #455): the locked creative decisions every agent
reads first on a project, its decision log, and the channel profile that
holds a creator's defaults.
"""
from sqlalchemy import JSON, Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class CreativeDirection(Base):
    """One project's creative direction; empty fields fall back to the channel profile."""
    __tablename__ = "creative_directions"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, unique=True)
    working_title = Column(String(200), nullable=True)
    ab_title = Column(String(200), nullable=True)
    title_shortlist = Column(JSON, nullable=True)   # list of titles
    pillar = Column(String(60), nullable=True)
    audience = Column(String(200), nullable=True)
    tone = Column(Text, nullable=True)
    mention_limits = Column(Text, nullable=True)     # caps and do-not-mention, markdown
    hook = Column(Text, nullable=True)
    thumbnail = Column(Text, nullable=True)
    notes = Column(Text, nullable=True)
    locked = Column(JSON, nullable=True)             # names of the fields only a person can change
    updated_by = Column(String(120), nullable=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    storyboard = relationship("Storyboard", back_populates="creative_direction")


class CreativeDecision(Base):
    """A row of a project's decision log: what was decided, by whom and why."""
    __tablename__ = "creative_decisions"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    decision = Column(Text, nullable=False)
    why = Column(Text, nullable=True)
    decided_by = Column(String(120), nullable=True)
    source = Column(String(10), nullable=True)       # person, assistant or agent
    decided_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    storyboard = relationship("Storyboard", back_populates="creative_decisions")


class ChannelProfile(Base):
    """A creator's defaults for every project: voice, usual pillars and audiences."""
    __tablename__ = "channel_profiles"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True)
    voice = Column(Text, nullable=True)
    pillars = Column(JSON, nullable=True)
    audiences = Column(JSON, nullable=True)
    notes = Column(Text, nullable=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
