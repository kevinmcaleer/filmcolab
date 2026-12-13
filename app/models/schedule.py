"""
Schedule template (issue #459): how many days before the publish date each
stage is due, the cadence the calendar looks for gaps in, and the secret
behind the creator's calendar feed.
"""
from sqlalchemy import JSON, Column, DateTime, ForeignKey, Integer, String
from sqlalchemy.sql import func

from app.models.database import Base


class ScheduleTemplate(Base):
    __tablename__ = "schedule_templates"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True)
    stages = Column(JSON, nullable=True)            # {"develop": 12, "script": 9, ...}: days before publishing
    cadence_days = Column(Integer, nullable=False, default=14, server_default="14")
    feed_token = Column(String(64), nullable=True, unique=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
