"""
What one person keeps about one project on their projects page (issue #478):
whether they pinned it and when they last opened it. Kept per person, so a
collaborator opening or pinning a project does not change anyone else's page.
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, UniqueConstraint
from sqlalchemy.orm import relationship

from app.models.database import Base


class ProjectUserState(Base):
    """One person's pin and last-opened time for one storyboard."""
    __tablename__ = "project_user_states"
    __table_args__ = (
        UniqueConstraint("user_id", "storyboard_id", name="uq_project_user_states_user_storyboard"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="CASCADE"), nullable=False, index=True)
    # Set when pinned, NULL when not; pins are listed newest first
    pinned_at = Column(DateTime(timezone=True), nullable=True)
    last_opened_at = Column(DateTime(timezone=True), nullable=True)

    storyboard = relationship("Storyboard", back_populates="user_states")
