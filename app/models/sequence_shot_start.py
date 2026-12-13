"""
Where a shot starts in a real Final Cut edit (issue #390).

The edit companion's Script tab times shots from the script. Once the editor
has a real cut, they scrub it and tap "Starts here" on a shot; the time is
kept per Final Cut project (by its name), so the Script tab and the panel can
follow the cut. Shots not pinned are placed after the shot before them, at
their planned length.
"""
from sqlalchemy import Column, DateTime, Float, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.sql import func

from app.models.database import Base


class SequenceShotStart(Base):
    """A shot's start, in seconds, in one Final Cut project of the storyboard."""
    __tablename__ = "sequence_shot_starts"
    __table_args__ = (UniqueConstraint("storyboard_id", "sequence_name", "card_id", name="uq_sequence_shot_start"),)

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    sequence_name = Column(String(255), nullable=False)
    card_id = Column(Integer, ForeignKey("cards.id", ondelete="CASCADE"), nullable=False, index=True)
    start_seconds = Column(Float, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)
