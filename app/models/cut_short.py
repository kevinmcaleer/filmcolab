"""
A Short on a cut (issue #442): a named range of the cut's frames, kept with
real timecodes so the creator can cut it out, list it, and send it to Final
Cut Pro as a marker.
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class CutShort(Base):
    __tablename__ = "cut_shorts"

    id = Column(Integer, primary_key=True, index=True)
    cut_id = Column(Integer, ForeignKey("cuts.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(120), nullable=False)
    start_frame = Column(Integer, nullable=False)
    end_frame = Column(Integer, nullable=False)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    cut = relationship("Cut", back_populates="shorts")
