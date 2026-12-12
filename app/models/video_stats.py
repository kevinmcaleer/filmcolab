"""
Daily stats for a published video (issue #203), kept over time so videos can
be compared at the same age. Every count is the video's total up to that day;
the averages and click-through rate are for the video's life up to that day.
"""
from sqlalchemy import Column, Date, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base

# Where a day's numbers came from
STAT_SOURCES = ("youtube", "manual", "csv")


class VideoStat(Base):
    """One video's numbers on one day; anything not known is null, never zero."""
    __tablename__ = "video_stats"
    __table_args__ = (UniqueConstraint("published_video_id", "day", name="uq_video_stat_day"),)

    id = Column(Integer, primary_key=True, index=True)
    published_video_id = Column(Integer, ForeignKey("published_videos.id", ondelete="CASCADE"),
                                nullable=False, index=True)
    day = Column(Date, nullable=False)
    views = Column(Integer, nullable=True)
    watch_minutes = Column(Integer, nullable=True)
    avg_view_seconds = Column(Integer, nullable=True)
    avg_view_percent = Column(Float, nullable=True)
    likes = Column(Integer, nullable=True)
    comments = Column(Integer, nullable=True)
    subscribers_gained = Column(Integer, nullable=True)
    impressions = Column(Integer, nullable=True)
    ctr_percent = Column(Float, nullable=True)
    source = Column(String(10), nullable=False, default="manual")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    video = relationship("PublishedVideo", back_populates="stats")


class JobRun(Base):
    """
    A scheduled job that has run for a day. Each worker tries to insert the
    row; only the one that succeeds runs the job, so it runs once across workers.
    """
    __tablename__ = "job_runs"
    __table_args__ = (UniqueConstraint("name", "day", name="uq_job_run_day"),)

    id = Column(Integer, primary_key=True)
    name = Column(String(50), nullable=False)
    day = Column(Date, nullable=False)
    started_at = Column(DateTime(timezone=True), server_default=func.now())
    finished_at = Column(DateTime(timezone=True), nullable=True)
    outcome = Column(String(255), nullable=True)


# What a logged change is to
CHANGE_FIELDS = ("title", "thumbnail")


class VideoChange(Base):
    """
    A change of a published video's title or thumbnail (issue #207), found at
    the daily sync or logged by hand, so its effect on views can be judged.
    """
    __tablename__ = "video_changes"

    id = Column(Integer, primary_key=True, index=True)
    published_video_id = Column(Integer, ForeignKey("published_videos.id", ondelete="CASCADE"),
                                nullable=False, index=True)
    day = Column(Date, nullable=False)
    field = Column(String(20), nullable=False)
    before = Column(Text, nullable=True)
    after = Column(Text, nullable=True)
    source = Column(String(10), nullable=False, default="manual")  # youtube or manual
    note = Column(String(500), nullable=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    video = relationship("PublishedVideo", back_populates="changes")


class ChannelLearnings(Base):
    """
    A user's own wording of what their channel has learned (issue #206). When
    set, agents get this instead of the summary built from the numbers.
    """
    __tablename__ = "channel_learnings"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True)
    text = Column(Text, nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
