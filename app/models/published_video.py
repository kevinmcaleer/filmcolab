"""
Published videos: the YouTube videos a project became (issue #201), so each
video can be traced back to the script and storyboard it was made from.
"""
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class PublishedVideo(Base):
    """One published video linked to a project; a project can have several, and one is its main video."""
    __tablename__ = "published_videos"
    __table_args__ = (UniqueConstraint("storyboard_id", "platform", "video_id", name="uq_published_video"),)

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    platform = Column(String(20), nullable=False, default="youtube")
    video_id = Column(String(32), nullable=False)
    kind = Column(String(10), nullable=False, default="main")  # main, short or live
    is_main = Column(Boolean, nullable=False, default=False)
    title = Column(String(255), nullable=True)
    thumbnail_url = Column(String(500), nullable=True)
    published_at = Column(DateTime(timezone=True), nullable=True)
    duration_seconds = Column(Integer, nullable=True)
    # A hash of the thumbnail image, so a new thumbnail is noticed (its URL stays the same)
    thumbnail_hash = Column(String(64), nullable=True)
    linked_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    storyboard = relationship("Storyboard", back_populates="published_videos")
    stats = relationship("VideoStat", back_populates="video", cascade="all, delete-orphan",
                         order_by="VideoStat.day")
    changes = relationship("VideoChange", back_populates="video", cascade="all, delete-orphan",
                           order_by="VideoChange.day")
