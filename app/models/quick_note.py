"""
Quick notes (issue #456): lines jotted while building or filming ("soldered
the wires for speed, explain in the video"), kept for the Build log or the
Script notes, then placed in the script as a to-do or as a note on a shot,
or ticked as dealt with.
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class QuickNote(Base):
    __tablename__ = "quick_notes"
    __table_args__ = (UniqueConstraint("storyboard_id", "client_key", name="uq_quick_notes_client_key"),)

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    text = Column(Text, nullable=False)
    target = Column(String(20), nullable=False, default="script_notes")  # build_log or script_notes
    status = Column(String(10), nullable=False, default="open", server_default="open")  # open, placed, done
    placed_as = Column(String(10), nullable=True)      # todo or shot
    placed_at = Column(String(300), nullable=True)     # the script line it went under
    # Made on the device, so a note sent twice after a lost connection is kept once
    client_key = Column(String(64), nullable=True)
    written_by = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    closed_by = Column(String(120), nullable=True)
    closed_at = Column(DateTime(timezone=True), nullable=True)

    storyboard = relationship("Storyboard", back_populates="quick_notes")
