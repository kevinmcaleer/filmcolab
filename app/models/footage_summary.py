"""
What the Final Cut panel's Footage tab found for a project (issue #615).

The panel reads the clips on the Mac and sends only numbers: for each shot
whether its lines were found, how many takes and how long the keepers run.
No media and no transcript text. One row per project, replaced on each send.
"""
from sqlalchemy import Column, DateTime, Float, ForeignKey, Integer, JSON, UniqueConstraint
from sqlalchemy.sql import func

from app.models.database import Base


class FootageSummary(Base):
    """A project's footage coverage, as the panel last sent it."""
    __tablename__ = "footage_summaries"
    __table_args__ = (UniqueConstraint("storyboard_id", name="uq_footage_summary_storyboard"),)

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False)
    clip_count = Column(Integer, nullable=False, default=0, server_default="0")
    unsorted_count = Column(Integer, nullable=False, default=0, server_default="0")
    filmed_seconds = Column(Float, nullable=False, default=0, server_default="0")
    keeper_seconds = Column(Float, nullable=False, default=0, server_default="0")
    # [{"card_id": 12, "coverage": "covered" | "partly" | "not_found", "takes": 3, "keeper_seconds": 8.2}]
    shots = Column(JSON, nullable=False, default=list)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)
