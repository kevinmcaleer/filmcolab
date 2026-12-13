"""
Project folders: each user organises the storyboards they own into a tree of
folders on the project chooser.
"""
from sqlalchemy import Column, Integer, String, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.models.database import Base


class ProjectFolder(Base):
    """A folder of storyboards, owned by one user; folders can nest.

    A top-level folder is a series unless its kind says it is a plain folder,
    and a folder inside a series is a season (issue #480).
    """
    __tablename__ = "project_folders"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    parent_folder_id = Column(Integer, ForeignKey("project_folders.id", ondelete="CASCADE"), nullable=True)
    position = Column(Integer, nullable=False, default=0)
    # "series" or "folder"; only read on a top-level folder
    kind = Column(String(10), nullable=False, default="series", server_default="folder")
    # One of the eight scene colours, tinting the covers of a series
    colour = Column(Integer, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    parent = relationship("ProjectFolder", remote_side=[id])

    @property
    def series_folder(self):
        """The series this folder is, or sits in; None in a plain folder."""
        top, seen = self, set()
        while top.parent_folder_id is not None and top.parent is not None and top.id not in seen:
            seen.add(top.id)
            top = top.parent
        return top if top.kind == "series" else None
