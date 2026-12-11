"""
Earlier versions of a project's script (issue #300), so any of them can be
looked at and put back.
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class ScriptVersion(Base):
    """The script as it was before a save changed it."""
    __tablename__ = "script_versions"

    id = Column(Integer, primary_key=True, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    markdown = Column(Text, nullable=False)
    # Who wrote this version: the person whose save came before the one that kept it
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    storyboard = relationship("Storyboard", back_populates="script_versions")
    user = relationship("User")
