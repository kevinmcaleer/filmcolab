"""
Project folders: each user organises the storyboards they own into a tree of
folders on the project chooser.
"""
from sqlalchemy import Column, Integer, String, DateTime, ForeignKey
from sqlalchemy.sql import func

from app.models.database import Base


class ProjectFolder(Base):
    """A folder of storyboards, owned by one user; folders can nest."""
    __tablename__ = "project_folders"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    parent_folder_id = Column(Integer, ForeignKey("project_folders.id", ondelete="CASCADE"), nullable=True)
    position = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
