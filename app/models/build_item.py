"""
What a build needs (issue #460): each thing on the Build page is needed for
the video or nice to have, and ticked when done.
"""
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class BuildItem(Base):
    __tablename__ = "build_items"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    text = Column(String(300), nullable=False)
    needed = Column(Boolean, nullable=False, default=True)   # needed for the video, else nice to have
    done = Column(Boolean, nullable=False, default=False)
    position = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    storyboard = relationship("Storyboard", back_populates="build_items")
