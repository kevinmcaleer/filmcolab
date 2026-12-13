"""
A cut's timed transcript (issue #440): every word with its start and end in
seconds, made in the background from the cut's audio.

``words`` is a list of ``{"word": str, "start": float, "end": float}``, the
shape the Final Cut panel's take matching (#391) reads too.
"""
from sqlalchemy import JSON, Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class CutTranscript(Base):
    __tablename__ = "cut_transcripts"

    id = Column(Integer, primary_key=True, index=True)
    cut_id = Column(Integer, ForeignKey("cuts.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    # queued, running, ready or failed
    status = Column(String(10), nullable=False, default="queued", server_default="queued")
    progress = Column(Integer, nullable=False, default=0, server_default="0")
    engine = Column(String(40), nullable=True)
    language = Column(String(10), nullable=True)
    words = Column(JSON, nullable=True)
    error = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    cut = relationship("Cut", back_populates="transcript")
